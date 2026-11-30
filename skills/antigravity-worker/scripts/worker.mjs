import { execFile, spawnSync } from 'node:child_process';
import console from 'node:console';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { lockWorkspace, managedWorkspace, removeFileWorkspace } from './workspace.mjs';
import { AcpResponseError, configureSession, connect, defaultEffort, defaultModel, openSession } from './acp.mjs';
import { grantSwarmFiles, lastSwarmSequence, readSwarmRequest, SwarmPermissionCleanupError, swarmBoard, waitForSwarm } from './swarm.mjs';
import {
  finalizeResult, prepareResult, readCleanupReceipt, recoverCleanupReceipt, removeFinishedJob, removeGitWorkspace,
  reviewResult, verifyNoRecovery, writeCleanupReceipt,
} from './results.mjs';

const jobPrefix = 'codex-agy-acp-';
const stoppedStates = ['prepared', 'cancelled', 'failed', 'permission-denied'];
const jobsRoot = () => join(resolve(process.env.CODEX_HOME || join(homedir(), '.codex')), 'antigravity-worker', 'worktrees');
const emit = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));

function agyExecutable() {
  const installed = join(homedir(), '.local', 'bin', 'agy');
  return process.platform !== 'win32' && existsSync(installed) ? installed : 'agy';
}

function connectWorker(cwd, profile, logs, onUpdate = () => {}) {
  return connect(agyExecutable(), cwd, profile, join(logs, 'agy.log'), join(logs, 'stderr.log'), onUpdate);
}

function updateCli() {
  const executable = agyExecutable();
  const result = spawnSync(executable, ['update'], {
    cwd: tmpdir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 120_000,
  });
  const report = stripVTControlCharacters([result.stdout, result.stderr].filter(Boolean).join('\n')).trim();
  if (result.error) throw new Error(`Antigravity update could not run (${result.error.code}).`);
  if (result.status !== 0) throw new Error(report || `Antigravity update failed (${result.signal ?? result.status}).`);
  const version = spawnSync(executable, ['--version'], {
    cwd: tmpdir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 10_000,
  });
  if (version.error || version.status !== 0 || !version.stdout?.trim()) {
    throw new Error('Could not verify the installed Antigravity version after update.');
  }
  emit('cli-updated', { version: version.stdout.trim(), report });
}

async function readQuota() {
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'codex-agy-acp-quota-'));
  try {
    const stdout = await new Promise((resolve, reject) => {
      const child = execFile(agyExecutable(), ['-p', '/usage', '--print-timeout', '15s'], {
        cwd, encoding: 'utf8', windowsHide: true, timeout: 25_000,
      }, (error, output) => {
        if (error) {
          reject(new Error(`Antigravity quota lookup failed (${error.signal ?? error.code}).`, { cause: error }));
        } else resolve(output);
      });
      child.stdin.end();
    });
    const report = stripVTControlCharacters(stdout).trim();
    if (!report) throw new Error('Antigravity returned no quota report.');
    return { report, checkedAt: new Date().toISOString() };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

async function turnQuota(turn, phase) {
  let result;
  try {
    result = await readQuota();
  } catch (error) {
    result = { error: error.message };
  }
  if (phase) result.phase = phase;
  emit('turn-quota', { turn, ...result });
  return result;
}

async function capabilities(path = process.cwd()) {
  if (!isAbsolute(path) || !lstatSync(realpathSync(path)).isDirectory()) throw new Error('Pass an absolute workspace directory.');
  const cwd = realpathSync(path);
  const temporary = mkdtempSync(join(realpathSync(tmpdir()), 'codex-agy-acp-capabilities-'));
  const profile = join(temporary, 'gemini');
  let client;
  let result;
  let failure;
  try {
    mkdirSync(profile, { mode: 0o700 });
    client = connectWorker(cwd, profile, temporary);
    const session = await openSession(client, cwd);
    const commands = await client.listCommands(session.sessionId);
    if (session.canClose) await client.request('session/close', { sessionId: session.sessionId }, 5_000);
    result = { cwd, agent: session.agent, options: session.options, models: session.availableModels, commands };
  } catch (error) {
    failure = { error };
  }
  const exit = await client?.shutdown();
  if (exit && exit.code === null && exit.signal === null) {
    throw new Error('ACP process shutdown could not be confirmed. Inspect ' + temporary, { cause: failure?.error });
  }
  rmSync(temporary, { recursive: true, force: true });
  if (failure) throw failure.error;
  if (exit?.code !== 0 && !exit?.terminatedForShutdown) throw new Error(`ACP process exited (${exit?.signal ?? exit?.code}).`);
  emit('capabilities', result);
}

function save(job, status) {
  const temporary = join(job, `status.${process.pid}.tmp`);
  writeFileSync(temporary, JSON.stringify(status) + '\n', { mode: 0o600 });
  renameSync(temporary, join(job, 'status.json'));
}

function jobPath(path) {
  if (!isAbsolute(path ?? '')) throw new Error('Pass the absolute ACP job path.');
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw new Error('Pass the absolute ACP job path.');
  const job = info ? realpathSync(path) : join(realpathSync(dirname(path)), basename(path));
  const parent = dirname(job);
  const root = jobsRoot();
  if (!/^codex-agy-acp-[a-z0-9]{6}$/i.test(basename(job)) || (parent !== realpathSync(tmpdir())
      && (!existsSync(root) || parent !== realpathSync(root)))) throw new Error('Expected an ACP job from prepare.');
  return job;
}

function readJob(path) {
  const job = jobPath(path);
  if (!lstatSync(job, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Pass the absolute ACP job path.');
  return { job, state: JSON.parse(readFileSync(join(job, 'status.json'), 'utf8')) };
}

function prepare(target, copy) {
  const root = jobsRoot();
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const job = mkdtempSync(join(realpathSync(root), jobPrefix));
  let workspace;
  try {
    workspace = prepareResult(job, target, copy);
  } catch (error) {
    if (!existsSync(join(job, 'workspaces'))) rmSync(job, { recursive: true, force: true });
    else throw new Error(`${error.message} Check the temporary job at ${job}.`, { cause: error });
    throw error;
  }
  const state = { ...workspace, status: 'prepared' };
  save(job, state);
  emit('prepared', { job, ...state });
}

function workspaceFor(job, state) {
  const workspace = managedWorkspace(state.cwd, job);
  if (!workspace) throw new Error('The job workspace is missing or its identity changed.');
  if (existsSync(join(state.cwd, '.agents', '.codex-antigravity-worker.lock'))) {
    throw new Error('The terminal worker holds a lock in this workspace.');
  }
  return workspace;
}

async function promptWorker(job, previous, action, promptPath, { edit, model, effort, swarm }) {
  if (!isAbsolute(promptPath ?? '')) throw new Error('Pass an absolute UTF-8 prompt file path.');
  const prompt = readFileSync(promptPath, 'utf8').trim();
  if (!prompt) throw new Error('The prompt file is empty.');
  if (swarm && !edit) throw new Error('--swarm requires --edit for the listed files.');
  const swarmRequest = swarm && readSwarmRequest(swarm, previous.cwd);
  const unlock = lockWorkspace(workspaceFor(job, previous));
  const state = { ...previous, status: 'starting', stopReason: null, error: null, denied: 0, quota: null, runnerPid: process.pid, workerPid: null };
  let client;
  let session;
  let responseReceived = false;
  let sent = false;
  let cancelTimer;
  let cancelPoll;
  let cancelSent = false;
  let swarmCancelled = false;
  let restoreSwarmPermissions;
  let denied = 0;
  const { promise: cancelDeadline, reject: cancelExpired } = Promise.withResolvers();

  function cancel() {
    swarmCancelled = true;
    if (!sent || responseReceived || cancelSent) return;
    cancelSent = true;
    try {
      client.cancel(session.sessionId);
      emit('cancel-requested', { sessionId: session.sessionId });
      cancelTimer = setTimeout(() => cancelExpired(new Error('ACP did not acknowledge cancellation.')), 15_000);
    } catch (error) {
      cancelExpired(error);
    }
  }

  try {
    // A separate invocation may have finished a turn after we first read status.
    const current = readJob(job).state;
    if (current.turn !== previous.turn || current.status !== previous.status) {
      throw new Error('Job status changed. Inspect status and retry.');
    }
    if (action === 'follow-up' ? !current.sessionId : Boolean(current.sessionId)) {
      throw new Error('Use start for a new session and follow-up for an existing session.');
    }
    if (['cleanup-needed', 'starting', 'running'].includes(current.status)) {
      throw new Error(`Job requires inspection: ${current.status}.`);
    }
    if (existsSync(join(job, 'finalized.json'))) throw new Error('Retry finish to complete the approved cleanup.');
  } catch (error) {
    unlock();
    throw error;
  }

  try {
    const turn = mkdtempSync(join(job, 'turn-'));
    const profile = join(job, 'gemini');
    mkdirSync(profile, { mode: 0o700, recursive: true });
    const transcript = join(turn, 'response.txt');
    const events = join(turn, 'events.jsonl');
    writeFileSync(transcript, '', { mode: 0o600 });
    writeFileSync(events, '', { mode: 0o600 });
    state.turn = turn;
    delete state.swarmOutcome;
    save(job, state);
    emit('starting', { job, cwd: state.cwd, turn });

    if (swarmRequest) restoreSwarmPermissions = grantSwarmFiles(profile, turn, swarmRequest.rules);
    client = connectWorker(state.cwd, profile, turn, (id, update) => {
      if (!session || id !== session.sessionId) return;
      const kind = update.sessionUpdate;
      if (kind === 'available_commands_update' && Array.isArray(update.availableCommands)) {
        if (!sent) return; // The connection caches setup notifications until the turn starts.
        state.commands = update.availableCommands;
        if (!responseReceived) save(job, state);
        emit('available-commands', { commands: state.commands });
        return;
      }
      if (!sent) return;
      if (kind === 'permission_denied') {
        if (responseReceived && !swarmRequest) return;
        denied++;
      } else if (responseReceived) return;
      if (kind === 'agent_message_chunk' && update.content?.type === 'text') {
        appendFileSync(transcript, update.content.text);
      } else if (['tool_call', 'tool_call_update', 'permission_denied'].includes(kind)) {
        const data = { event: kind, title: update.title, status: update.status, toolCallId: update.toolCallId };
        appendFileSync(events, JSON.stringify(data) + '\n');
        emit(kind, data);
      }
    });
    state.workerPid = client.pid ?? null;
    save(job, state);
    session = await openSession(client, state.cwd, previous.sessionId);
    const previousModel = previous.settings?.model ?? defaultModel;
    const selectedModel = model ?? previousModel;
    const selectedEffort = effort ?? (selectedModel === previousModel
      ? (previous.settings ? previous.settings.thought_level : defaultEffort)
      : undefined);
    const mode = edit ? 'accept-edits' : 'default';
    await configureSession(client, session, {
      model: selectedModel, ...(selectedEffort === undefined ? {} : { thought_level: selectedEffort }), mode,
    });
    const activeEffort = session.options.find(option => option.id === 'thought_level')?.currentValue;
    state.sessionId = session.sessionId;
    state.status = 'running';
    state.settings = { model: selectedModel, ...(activeEffort === undefined ? {} : { thought_level: activeEffort }), mode };
    state.agent = session.agent;
    state.commands = client.commandsFor(session.sessionId);
    save(job, state);
    emit('running', { sessionId: state.sessionId, settings: state.settings, agent: state.agent });
    if (state.commands) emit('available-commands', { commands: state.commands });

    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
    const board = swarmRequest && swarmBoard(profile, session.sessionId);
    const boardCursor = board ? lastSwarmSequence(board) : 0;
    const cancelFile = join(turn, 'cancel');
    cancelPoll = setInterval(() => {
      if (existsSync(cancelFile)) cancel();
    }, 250);
    sent = true;
    const result = await Promise.race([
      client.request('session/prompt', { sessionId: session.sessionId, prompt: [{ type: 'text', text: prompt }] }, 0),
      cancelDeadline,
    ]);
    responseReceived = true;
    state.stopReason = result?.stopReason ?? null;
    if (state.stopReason === 'cancelled') state.status = 'cancelled';
    else if (state.stopReason !== 'end_turn') throw new Error(`ACP ended the turn with ${state.stopReason ?? 'no stop reason'}.`);
    else if (!board) state.status = denied ? 'permission-denied' : 'review-ready';
    else {
      state.quota = await turnQuota(turn, 'coordinator');
      save(job, state);
      emit('swarm-waiting', { turn, sessionId: session.sessionId, verifier: swarmRequest.verifier });
      state.swarmOutcome = await waitForSwarm(board, swarmRequest.verifier, boardCursor,
        () => {
          if (client.failure) return 'disconnected';
          if (swarmCancelled || existsSync(cancelFile)) return 'cancelled';
          if (denied) return 'permission-denied';
          return null;
        }, post => {
          appendFileSync(events, JSON.stringify({ event: 'swarm-post', ...post }) + '\n');
          emit('swarm-post', post);
        });
      if (state.swarmOutcome === 'done') state.status = 'review-ready';
      else if (['cancelled', 'permission-denied'].includes(state.swarmOutcome)) state.status = state.swarmOutcome;
      else {
        state.status = 'failed';
        state.error = {
          disconnected: `ACP disconnected while waiting for Swarm. ${client.failure?.message ?? ''}`.trimEnd(),
          timeout: 'Swarm completion timed out.',
          blocked: 'A Swarm member reported a blocker.',
        }[state.swarmOutcome];
      }
    }
  } catch (error) {
    if (sent && error instanceof AcpResponseError) responseReceived = true;
    state.status = (sent && !responseReceived) || error instanceof SwarmPermissionCleanupError ? 'cleanup-needed' : 'failed';
    state.error = error.message;
  } finally {
    clearInterval(cancelPoll);
    clearTimeout(cancelTimer);
    let workerStopped = !client;
    if (client) {
      if (session?.canClose && (!sent || responseReceived) && state.swarmOutcome !== 'disconnected') {
        try {
          await client.request('session/close', { sessionId: session.sessionId }, 5_000);
        } catch (error) {
          state.status = 'cleanup-needed';
          state.error ??= error.message;
        }
      }
      const exit = await client.shutdown();
      workerStopped = exit.code !== null || exit.signal !== null;
      const expectedTermination = exit.terminatedForShutdown && (!sent || responseReceived);
      if (!workerStopped || (!expectedTermination && (exit.signal !== null || (exit.code !== 0 && sent)))) {
        state.status = 'cleanup-needed';
        state.error ??= !workerStopped
          ? 'ACP process shutdown could not be confirmed.'
          : `ACP process exited (${exit.signal ?? exit.code}).`;
      }
    }
    if (workerStopped && restoreSwarmPermissions) {
      try { restoreSwarmPermissions(); }
      catch (error) {
        state.status = 'cleanup-needed';
        state.error = [state.error, error.message].filter(Boolean).join(' ');
      }
    }
    state.denied = denied;
    if (state.status === 'review-ready' && denied) state.status = 'permission-denied';
    if (state.status !== 'cleanup-needed') {
      state.workerPid = null;
      state.runnerPid = null;
    }
    try {
      if (sent && (!swarmRequest || workerStopped)) {
        state.quota = await turnQuota(state.turn, swarmRequest ? 'final' : undefined);
      }
      save(job, state);
      if (state.status !== 'cleanup-needed') unlock();
    } finally {
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
    }
    emit(state.status, state);
    if (state.status !== 'review-ready') process.exitCode = 1;
  }
}

function processExists(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw new Error(`Could not verify process ${pid}: ${error.message}`, { cause: error });
  }
}

function completeCleanup(job, receipt) {
  removeFinishedJob(job, receipt);
  emit(receipt.decision === '--clean' ? 'cleaned' : 'applied', { original: receipt.original });
}

function interruptedFinishLock(job) {
  const path = join(job, 'operation.lock');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  let pid;
  try { ({ pid } = JSON.parse(readFileSync(path, 'utf8'))); }
  catch { return false; }
  return Number.isSafeInteger(pid) && pid > 0 && !processExists(pid);
}

function discardJob(job, state, confirmedStopped) {
  if (existsSync(join(job, 'finalized.json'))) throw new Error('Retry finish to complete the approved cleanup.');
  verifyNoRecovery(job);
  const uncertain = ['cleanup-needed', 'starting', 'running'].includes(state.status);
  if (uncertain && (!confirmedStopped || (state.status !== 'cleanup-needed' && !state.runnerPid))) {
    throw new Error('Worker termination is unconfirmed. Inspect the job processes before cleanup.');
  }
  if (!uncertain && state.status !== 'review-ready' && !stoppedStates.includes(state.status)) {
    throw new Error(`Cannot discard in state ${state.status}.`);
  }
  for (const pid of [state.runnerPid, state.workerPid]) {
    if (processExists(pid)) throw new Error(`Process ${pid} is still running. Job was preserved.`);
  }

  let unlockWorkspace;
  try {
    if (lstatSync(state.cwd, { throwIfNoEntry: false })) {
      const workspace = workspaceFor(job, state);
      // An interrupted turn keeps its own lock until the job is removed.
      if (!uncertain || !existsSync(join(workspace.directory, 'operation.lock'))) {
        unlockWorkspace = lockWorkspace(workspace);
      }
    }
    const current = readJob(job).state;
    if (current.turn !== state.turn || current.status !== state.status) throw new Error('Job status changed. Inspect status and retry.');
    if (state.kind === 'git') removeGitWorkspace(job, state);
    else if (lstatSync(state.cwd, { throwIfNoEntry: false })) removeFileWorkspace(state.cwd);
    rmSync(job, { recursive: true, force: true });
    return emit('discarded', { job, original: state.original });
  } finally {
    if (unlockWorkspace && existsSync(join(state.cwd, '..', 'operation.lock'))) unlockWorkspace();
  }
}

async function main([action, ...args]) {
  if (action === 'update') {
    if (args.length) throw new Error('Usage: update');
    return updateCli();
  }
  if (action === 'prepare') {
    const copy = args[0] === '--copy';
    const targets = copy ? args.slice(1) : args;
    if (targets.length > 1 || (copy && !targets.length)) throw new Error('Usage: prepare [--copy] [original-worktree]');
    return prepare(targets[0], copy);
  }
  if (action === 'capabilities') {
    if (args.length > 1) throw new Error('Usage: capabilities [absolute-workspace]');
    return capabilities(args[0]);
  }
  if (action === 'quota') {
    if (args.length) throw new Error('Usage: quota');
    return emit('quota', await readQuota());
  }
  if (!['start', 'follow-up', 'status', 'cancel', 'review', 'finish', 'discard'].includes(action)) {
    throw new Error('Usage: update | capabilities | quota | prepare | start | follow-up | status | cancel | review | finish | discard');
  }
  if (action === 'finish') {
    if (args.length !== 3 || !['--apply', '--keep', '--clean'].includes(args[2])) {
      throw new Error('Usage: finish job review-id (--apply | --keep | --clean)');
    }
  } else if (action === 'discard') {
    if (args.length > 2 || (args.length === 2 && args[1] !== '--confirmed-stopped')) {
      throw new Error('Usage: discard job [--confirmed-stopped]');
    }
  } else if (!['start', 'follow-up'].includes(action) && args.length !== 1) throw new Error(`Usage: ${action} job`);
  const job = jobPath(args[0]);
  const receipt = readCleanupReceipt(job);
  if (receipt) {
    if (action === 'status') return emit('cleanup-pending', { job, cwd: receipt.cwd });
    if (action !== 'finish') throw new Error('Retry finish to complete the approved cleanup.');
    if (receipt.id !== args[1] || receipt.decision !== args[2]) {
      throw new Error('Retry finish with the original review and decision.');
    }
    if (processExists(receipt.pid)) throw new Error('Worker final cleanup is still active: ' + job);
    try { return completeCleanup(job, receipt); }
    catch (error) {
      emit('cleanup-pending', { job, cwd: receipt.cwd });
      throw error;
    }
  }
  const { state } = readJob(job);
  if (action === 'start' || action === 'follow-up') {
    const { values } = parseArgs({
      args: args.slice(2), options: { edit: { type: 'boolean' }, model: { type: 'string' }, effort: { type: 'string' }, swarm: { type: 'string' } },
    });
    return promptWorker(job, state, action, args[1], values);
  }
  if (action === 'status') return emit(state.status, state);
  if (action === 'cancel') {
    if (state.status !== 'running') throw new Error(`Cannot cancel in state ${state.status}.`);
    writeFileSync(join(state.turn, 'cancel'), '', { mode: 0o600 });
    return emit('cancellation-queued', { job, turn: state.turn });
  }

  if (action === 'finish' && !state.workerPid && !state.runnerPid && interruptedFinishLock(job)) {
    const recovered = recoverCleanupReceipt(job, state, args[1], args[2]);
    if (recovered) {
      try { return completeCleanup(job, recovered); }
      catch (error) {
        emit('cleanup-pending', { job, cwd: state.cwd });
        throw error;
      }
    }
  }

  const unlock = lockWorkspace({ directory: job });
  let unlockWorkspace;
  let cleanupRecorded = false;
  try {
    const current = readJob(job).state;
    if (current.turn !== state.turn || current.status !== state.status) throw new Error('Job status changed. Inspect status and retry.');
    if (action === 'discard') return discardJob(job, current, args[1] === '--confirmed-stopped');
    const decision = args[2];
    const ready = current.status === 'review-ready';
    if ((!ready && !stoppedStates.includes(current.status)) || current.workerPid || current.runnerPid) {
      throw new Error('Confirm the worker has stopped before reviewing or finishing.');
    }
    if (!ready && decision === '--apply') throw new Error('Only a completed worker turn can be applied.');
    const finalized = existsSync(join(job, 'finalized.json'));
    const missing = !existsSync(state.cwd);
    const workspace = action === 'finish' && finalized && missing
      ? { cwd: state.cwd, original: state.original }
      : workspaceFor(job, state);
    if (!missing) {
      unlockWorkspace = lockWorkspace(workspace);
      const lockedState = readJob(job).state;
      if (lockedState.turn !== current.turn || lockedState.status !== current.status
        || lockedState.workerPid !== current.workerPid || lockedState.runnerPid !== current.runnerPid) {
        throw new Error('Job status changed. Inspect status and retry.');
      }
    }
    if (action === 'review') {
      if (finalized) throw new Error('Retry finish to complete the approved cleanup.');
      return emit('review', reviewResult(job, workspace, current));
    }
    const outcome = finalizeResult(job, workspace, current, args[1], decision);
    if (outcome.kept) return emit('kept', { job, cwd: outcome.kept, original: outcome.original });
    const cleanup = writeCleanupReceipt(job, workspace, outcome.original, args[1], decision);
    cleanupRecorded = true;
    completeCleanup(job, cleanup);
    unlockWorkspace = null;
  } catch (error) {
    if (action === 'finish' && (cleanupRecorded || existsSync(join(job, 'finalized.json')))) {
      emit('cleanup-pending', { job, cwd: state.cwd });
    }
    throw error;
  } finally {
    if (unlockWorkspace && existsSync(join(state.cwd, '..', 'operation.lock'))) unlockWorkspace();
    if (existsSync(join(job, 'operation.lock'))) unlock();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  emit('error', { message: error.message });
  process.exitCode = 1;
}
