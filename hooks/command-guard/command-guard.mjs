import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { shellCommands } from './shell-commands.mjs';

const protectedBranches = new Set(['main', 'develop', 'master', 'test', 'prod']);
const literalBranchName = /^(?![-/.])(?!.*(?:\/\/|\.\.|@\{))[\p{L}\p{M}\p{N}._/@=+-]+(?<![/.])$/u;
const literalPushArgument = /^(?!@)[\p{L}\p{M}\p{N}._/:@=+-]+$/u;
const branchValueOptions = ['-u', '--set-upstream-to', '--points-at', '--sort', '--format'];
const branchLongOptions = [
  ...branchValueOptions.filter(option => option.startsWith('--')),
  '--delete', '--force', '--remotes', '--all', '--list', '--move', '--copy',
  '--track', '--no-track', '--unset-upstream', '--edit-description',
  '--contains', '--no-contains', '--merged', '--no-merged',
  '--color', '--no-color', '--column', '--no-column', '--abbrev', '--no-abbrev',
  '--create-reflog', '--ignore-case', '--omit-empty', '--quiet', '--verbose',
  '--show-current', '--recurse-submodules', '--no-recurse-submodules',
];
const pushValueOptions = ['--repo', '--receive-pack', '--exec', '--push-option', '--recurse-submodules', '-o'];
const pushLongOptions = [
  ...pushValueOptions.filter(option => option.startsWith('--')),
  '--delete', '--dry-run', '--no-dry-run', '--force', '--force-with-lease', '--force-if-includes',
  '--mirror', '--no-verify', '--no-verbose', '--prune', '--progress', '--porcelain',
];
const gitWorktreeOptions = ['--discard-changes', '--force', '--delete', '--hard', '--dry-run', '--no-dry-run',
  '--staged', '--worktree', '--source', '--exclude', '--pathspec-from-file'];
const commitValueOptions = [
  '-m', '-F', '-C', '-c', '-t', '--message', '--file', '--reuse-message', '--reedit-message',
  '--template', '--author', '--date', '--fixup', '--squash', '--trailer', '--pathspec-from-file',
];
const commitLongOptions = [...commitValueOptions.filter(option => option.startsWith('--')), '--no-verify'];
const rsyncValueOptions = ['-e', '-f', '-B', '-M', '-T', '-@', '--rsh', '--rsync-path', '--filter',
  '--include', '--exclude', '--include-from', '--exclude-from', '--files-from'];
const shellPrefixes = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);
const commandWrappers = new Set(['command', 'exec', 'env', 'sudo', 'nohup', 'time']);
const shellExecutables = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const assignment = /^[a-z_]\w*=/i;
const posixWorktreePath = /^(?![- ])[\p{L}\p{M}\p{N}_.@+ /-]+(?<! )$/u;
const windowsWorktreePath = /^(?![- ])[\p{L}\p{M}\p{N}_.@+ /:\\-]+(?<! )$/u;
const gitRepositoryOverride = /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|NAMESPACE|CONFIG(?:_.*)?|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|GRAFT_FILE|SHALLOW_FILE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)$/i;
const codexTransportKeys = new Set();
for (const host of ['chatgpt.com', 'chatgpt-staging.com']) {
  const url = 'https://' + host + '/backend-api/codex/sites/git/';
  for (const key of ['credential.' + url + '.helper', 'credential.' + url + '.useHttpPath',
    'http.' + url + '.followRedirects', 'http.' + url + '.proactiveAuth']) {
    codexTransportKeys.add(key);
  }
}

function executable(word) {
  return word.split(/[/\\]/).at(-1).replace(/\.exe$/i, '').toLowerCase();
}

function deny(reason) {
  return { decision: 'deny', reason };
}

function options(args, valueOptions = [], attachedValueOptions = [], longOptions = []) {
  const flags = new Set();
  const operands = [];
  let parsingOptions = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (parsingOptions && arg === '--') {
      parsingOptions = false;
    } else if (parsingOptions && arg.startsWith('--')) {
      const written = arg.split('=', 1)[0];
      const matches = longOptions.filter(option => option.startsWith(written));
      const option = matches.length === 1 ? matches[0] : written;
      flags.add(option);
      if (arg === written && valueOptions.includes(option)) i++;
    } else if (parsingOptions && /^-[^-]/.test(arg)) {
      for (const [offset, char] of [...arg.slice(1)].entries()) {
        const option = '-' + char;
        flags.add(option);
        if (valueOptions.includes(option)) {
          if (offset === arg.length - 2) i++;
          break;
        }
        if (attachedValueOptions.includes(option)) break;
      }
    } else {
      operands.push(arg);
    }
  }
  return { flags, operands };
}

function dryRun(flags) {
  return !flags.has('--no-dry-run') && (flags.has('-n') || flags.has('--dry-run'));
}

function worktreeProbeEnv() {
  const overrides = Object.keys(process.env).filter(key => gitRepositoryOverride.test(key));
  if (!overrides.length) return process.env;

  const env = { ...process.env };
  const count = Number(env.GIT_CONFIG_COUNT);
  if (!Number.isSafeInteger(count) || count < 1 || String(count) !== env.GIT_CONFIG_COUNT
    || overrides.length !== 1 + 2 * count) return;

  // Require exactly the numbered transport settings. Local probes never need their values.
  delete env.GIT_CONFIG_COUNT;
  for (let i = 0; i < count; i++) {
    const key = 'GIT_CONFIG_KEY_' + i;
    const value = 'GIT_CONFIG_VALUE_' + i;
    if (!codexTransportKeys.has(env[key]) || !Object.hasOwn(env, value)) return;
    delete env[key];
    delete env[value];
  }
  return env;
}

function isProtectedBranch(name) {
  return protectedBranches.has(name.toLowerCase());
}

function isValidBranchName(name) {
  return literalBranchName.test(name) && name !== '@' && !name.endsWith('.lock') && !name.includes('.lock/');
}

function isLiteralWorktreePath(target, windows) {
  if (!target || /[\r\n]/.test(target)) return false;
  if (!windows) return posixWorktreePath.test(target);
  return windowsWorktreePath.test(target)
    && !/^[a-z]:(?![/\\])/i.test(target)
    && !/^[/\\~]/.test(target)
    && !/\\\\/.test(target)
    && !/\\$/.test(target)
    && !target.replace(/^[a-z]:/i, '').includes(':');
}

function tokenizeDirectCommand(command) {
  if (/[\r\n]/.test(command)) return null;
  const tokens = [];
  const pattern = /[ \t]*(?:'([^'\r\n]+)'|"([^"\r\n]+)"|([^\s'"\r\n]+))(?=[ \t]|$)/gy;
  let index = 0;
  while (index < command.length) {
    if (/^[ \t]+$/.test(command.slice(index))) break;
    pattern.lastIndex = index;
    const match = pattern.exec(command);
    if (!match) return null;
    tokens.push(match[1] ?? match[2] ?? match[3]);
    index = pattern.lastIndex;
  }
  return tokens;
}

function parseDirectWorktreeRemove(command, windows) {
  const commands = command.split('&&');
  if (commands.length > 2) return null;
  const tokens = tokenizeDirectCommand(commands[0]);
  if (!tokens || tokens.length < 4 || !/^git(?:\.exe)?$/i.test(tokens[0])) return null;

  let index = 1;
  const repoPaths = [];
  while (index < tokens.length && tokens[index].startsWith('-')) {
    const flag = tokens[index++];
    if (flag === '-C') {
      if (index >= tokens.length) return null;
      repoPaths.push(tokens[index++]);
    } else if (flag.startsWith('-C') && flag.length > 2) {
      repoPaths.push(flag.slice(2));
    } else {
      return null;
    }
  }
  if (tokens[index] !== 'worktree' || tokens[index + 1] !== 'remove') return null;
  const prefixLength = index;
  index += 2;

  let parsingOptions = true;
  let forced = false;
  const operands = [];
  while (index < tokens.length) {
    const token = tokens[index++];
    if (parsingOptions && token === '--') {
      parsingOptions = false;
    } else if (parsingOptions && (token === '-f' || token === '--force')) {
      forced = true;
    } else if (parsingOptions && token.startsWith('-')) {
      return null;
    } else {
      operands.push(token);
    }
  }
  if (operands.length !== 1) return null;
  const target = operands[0];
  if (!isLiteralWorktreePath(target, windows) || repoPaths.some(repoPath => !isLiteralWorktreePath(repoPath, windows))) {
    return null;
  }
  let deleteBranch;
  if (commands.length === 2) {
    const next = tokenizeDirectCommand(commands[1]);
    const prefix = tokens.slice(0, prefixLength);
    if (forced || !next || !prefix.every((word, i) => next[i] === word)) return null;
    const [operation, flag, ...args] = next.slice(prefix.length);
    if (operation !== 'branch' || !['-d', '--delete'].includes(flag)) return null;
    if (args[0] === '--') args.shift();
    if (args.length !== 1 || !isValidBranchName(args[0])) return null;
    deleteBranch = args[0];
  }
  return { repoPaths, target, forced, deleteBranch };
}

const generatedDirectories = new Set(['node_modules', 'dist', 'build', '.next']);
const localFile = /^(?:\.git|\.env(?:rc)?(?:\..*)?|\.npmrc|\.yarnrc(?:\.yml)?|local\.properties|.*\.(?:pem|key|p8|p12|pfx|jks|keystore))$/i;

// Git reports an ignored directory as one entry. Check its contents without following links.
function onlyGeneratedFiles(status, root, deadline) {
  const directories = [];
  for (const record of status.split('\0')) {
    if (!record) continue;
    if (!record.startsWith('!! ')) return false;
    const name = record.slice(3);
    if (!name.endsWith('/') || !generatedDirectories.has(name.split('/').at(-2))) return false;
    directories.push(path.join(root, name));
  }
  while (directories.length) {
    if (Date.now() >= deadline) return false;
    const directory = directories.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (localFile.test(entry.name)) return false;
      if (entry.isDirectory()) directories.push(path.join(directory, entry.name));
    }
  }
  return true;
}

function resolveLiteralDirectory(baseDir, inputPath, windows) {
  const samePath = (left, right) => path.relative(left, right) === '';
  let resolved = path.resolve(baseDir, inputPath);
  const literalPath = path.isAbsolute(inputPath) ? inputPath : baseDir + path.sep + inputPath;
  const canonicalPath = realpathSync.native(literalPath);
  if (!samePath(resolved, canonicalPath)) {
    if (!windows || !samePath(realpathSync.native(resolved), canonicalPath)) return null;
    // Windows short names can resolve to the registered long path. Reject links along the path.
    for (let ancestor = resolved; ancestor !== path.dirname(ancestor); ancestor = path.dirname(ancestor)) {
      if (!lstatSync(ancestor).isDirectory()) return null;
    }
    resolved = canonicalPath;
  }
  return resolved;
}

function worktreeRemove(command, cwd, windows) {
  const parsed = parseDirectWorktreeRemove(command, windows);
  if (!parsed) {
    return deny('워크트리 경로 하나를 직접 지정하세요. 이어서 실행할 수 있는 명령은 같은 브랜치의 일반 삭제(&& git branch -d)뿐입니다.');
  }

  const unverifiable = 'Git에 등록된 연결 워크트리와 작업 상태를 확인하지 못했습니다.';
  if (windows !== (process.platform === 'win32') || !path.isAbsolute(cwd)) return deny(unverifiable);
  const env = worktreeProbeEnv();
  if (!env) return deny('워크트리 검사에 허용되지 않거나 불완전한 Git 환경 설정이 있습니다.');

  const deadline = Date.now() + 3500;
  function git(directory, args, input) {
    return spawnSync('git', [
      '--no-optional-locks', '--no-replace-objects', '--no-lazy-fetch',
      '-c', 'core.fsmonitor=false', '-C', directory, ...args,
    ], {
      encoding: 'utf8', env, input, timeout: Math.max(1, deadline - Date.now()), windowsHide: true,
    });
  }

  const samePath = (left, right) => path.relative(left, right) === '';
  let repoDir = cwd;
  let targetPath;
  try {
    for (const repoPath of parsed.repoPaths) {
      repoDir = resolveLiteralDirectory(repoDir, repoPath, windows);
      if (!repoDir) return deny(unverifiable);
    }
    targetPath = resolveLiteralDirectory(repoDir, parsed.target, windows);
    if (!targetPath || !lstatSync(path.join(targetPath, '.git')).isFile()) return deny(unverifiable);
    const relativeRepo = path.relative(targetPath, repoDir);
    if (!relativeRepo || (!/^\.\.(?:[/\\]|$)/.test(relativeRepo) && !path.isAbsolute(relativeRepo))) {
      return deny(unverifiable);
    }
  } catch {
    return deny(unverifiable);
  }

  const listing = git(repoDir, ['worktree', 'list', '--porcelain', '-z']);
  if (listing.status !== 0) return deny(unverifiable);
  const worktrees = listing.stdout.split('\0\0').map(entry => entry.split('\0'));
  // Git lists the main worktree or bare repository first.
  const fields = worktrees.slice(1).find(([entry]) => entry.startsWith('worktree ')
    && samePath(entry.slice('worktree '.length), targetPath));
  if (!fields || fields.some(field => /^(?:locked|prunable|bare)(?: |$)/.test(field))) return deny(unverifiable);
  const head = fields.find(field => /^HEAD (?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(field))?.slice('HEAD '.length);
  if (!head) return deny(unverifiable);

  const branchField = fields.find(field => field.startsWith('branch '));
  const detached = fields.includes('detached');
  if (!branchField && !detached) return deny(unverifiable);
  if (parsed.deleteBranch && branchField !== 'branch refs/heads/' + parsed.deleteBranch) {
    return deny('워크트리와 함께 삭제할 브랜치가 체크아웃된 브랜치와 다릅니다.');
  }
  if (branchField) {
    if (!branchField.startsWith('branch refs/heads/')) return deny(unverifiable);
    if (isProtectedBranch(branchField.slice('branch refs/heads/'.length))) {
      return deny('보호 대상 브랜치가 체크아웃된 워크트리는 제거할 수 없습니다.');
    }
  }

  const common = git(repoDir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const checkout = git(targetPath, [
    'rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel', '--absolute-git-dir',
    'HEAD', '--symbolic-full-name', 'HEAD',
  ]);
  if (common.status !== 0 || checkout.status !== 0) return deny(unverifiable);
  const checkoutLines = checkout.stdout.trimEnd().split(/\r?\n/);
  if (checkoutLines.length !== 5) return deny(unverifiable);
  const [targetCommon, topLevel, gitDir, targetHead, targetRef] = checkoutLines;
  const expectedRef = branchField ? branchField.slice('branch '.length) : 'HEAD';
  if (!targetCommon || !topLevel || !path.isAbsolute(gitDir ?? '') || targetHead !== head || targetRef !== expectedRef
    || !samePath(common.stdout.trimEnd(), targetCommon) || !samePath(targetPath, topLevel)) {
    return deny(unverifiable);
  }

  try {
    for (const state of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer', 'BISECT_START']) {
      if (lstatSync(path.join(gitDir, state), { throwIfNoEntry: false })) {
        return deny('워크트리에 진행 중인 Git 작업이 있습니다.');
      }
    }
    if (lstatSync(path.join(targetCommon, 'info', 'grafts'), { throwIfNoEntry: false })) return deny(unverifiable);
  } catch {
    return deny(unverifiable);
  }
  const index = git(targetPath, ['ls-files', '--stage', '-v', '-z']);
  if (index.status !== 0) return deny(unverifiable);
  if (/(?:^|\0)[Sa-z] /.test(index.stdout)) return deny('워크트리에 변경 검사가 생략된 Git 인덱스 항목이 있습니다.');
  if (parsed.forced && /(?:^|\0)[^\0\t ] 160000 [a-f0-9]+ \d\t/.test(index.stdout)) {
    return deny('서브모듈(gitlink)이 포함된 워크트리는 강제 제거할 수 없습니다.');
  }
  const status = git(targetPath, ['status', '--porcelain=v1', '-z', '--untracked-files=all',
    '--ignored=matching', '--ignore-submodules=none']);
  if (status.status !== 0) return deny(unverifiable);
  try {
    if (status.stdout && (parsed.forced || !onlyGeneratedFiles(status.stdout, targetPath, deadline))) {
      return deny('워크트리에 커밋하지 않은 변경, 미추적 파일 또는 보존해야 하는 무시 파일이 있습니다.');
    }
  } catch {
    return deny(unverifiable);
  }

  const reflog = git(targetPath, ['reflog', 'show', '--format=%H', 'HEAD']);
  if (reflog.status !== 0) return deny(unverifiable);
  const localRefs = git(targetPath, ['for-each-ref', '--format=%(refname)', 'refs/bisect', 'refs/worktree', 'refs/rewritten']);
  if (localRefs.status !== 0) return deny(unverifiable);
  if (localRefs.stdout) return deny('워크트리에 제거 시 사라지는 Git 참조가 있습니다.');
  // Only local branches and tags survive removal independently of the worktree.
  const exclude = parsed.deleteBranch ? ['--exclude=' + parsed.deleteBranch] : [];
  const unpreserved = git(repoDir, ['rev-list', '--max-count=1', '--not', ...exclude, '--branches', '--tags', '--stdin'],
    head + '\n' + reflog.stdout);
  if (unpreserved.status !== 0) return deny(unverifiable);
  if (unpreserved.stdout) return deny('워크트리에 로컬 브랜치나 태그에 보존되지 않은 커밋이 있습니다.');
}

function gitCommand(args, context) {
  let hookOverride = context.gitConfigOverride;
  let index = 0;
  while (args[index]?.startsWith('-')) {
    const arg = args[index++];
    if (arg === '-c' || arg.startsWith('-c') || arg === '--config-env' || arg.startsWith('--config-env=')) {
      const value = arg === '-c' || arg === '--config-env' ? args[index++]
        : arg.startsWith('-c') ? arg.slice(2) : arg.slice('--config-env='.length);
      hookOverride ||= /^(?:core\.hookspath|include\.path|includeif\..+\.path)(?:=|$)/i.test(value ?? '');
    } else if (['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix'].includes(arg)) {
      index++;
    } else if (/^(?:--help|-h|--version|-v|--exec-path|--html-path|--man-path|--info-path|--list-cmds=.+)$/.test(arg)) {
      return;
    } else if (!/^(?:-C.+|--(?:git-dir|work-tree|namespace|super-prefix|exec-path|attr-source)=.*|--bare|--no-pager|-P|--paginate|-p|--(?:literal|glob|noglob|icase)-pathspecs|--no-(?:advice|optional-locks|replace-objects|lazy-fetch))$/.test(arg)) {
      return deny('Git 전역 옵션을 확인할 수 없어 명령을 차단했습니다.');
    }
  }
  const operation = args[index++];
  const argumentsAfterOperation = args.slice(index);
  if (operation === 'push') {
    const { flags, operands } = options(argumentsAfterOperation, pushValueOptions, [], pushLongOptions);
    if (dryRun(flags)) return;
    if (hookOverride || flags.has('--no-verify')) return deny('Git push의 로컬 검사를 우회하는 옵션입니다.');
    if (flags.has('-f') || flags.has('--force') || flags.has('--mirror') || operands.some(arg => arg.startsWith('+'))) {
      return deny('원격 Git 이력을 강제로 덮어쓰거나 삭제할 수 있습니다.');
    }
    const deleteFlag = flags.has('-d') || flags.has('--delete');
    const refspecs = flags.has('--repo') ? operands : operands.slice(1);
    const deletions = deleteFlag ? refspecs : refspecs.filter(ref => ref.startsWith(':') && ref !== ':')
      .map(ref => ref.slice(1));
    if (deletions.some(ref => isProtectedBranch(ref.replace(/^refs\/heads\//i, '')))) {
      return deny('보호 대상 원격 브랜치를 삭제하는 명령입니다.');
    }
    if (flags.has('--force-with-lease')) return deny('원격 Git 이력을 다시 쓰는 명령입니다.');
    if (flags.has('--prune')) return deny('원격 Git ref가 삭제될 수 있습니다.');
    if ((deleteFlag || deletions.length) && (deletions.length === 0 || deletions.length !== refspecs.length
      || !deletions.every(ref => ref.startsWith('refs/heads/') && isValidBranchName(ref.slice('refs/heads/'.length)))
      || !argumentsAfterOperation.every(arg => literalPushArgument.test(arg)))) {
      return deny('원격 삭제는 refs/heads/ 아래 비보호 브랜치를 명시한 경우에만 허용됩니다.');
    }
    return;
  }

  if (operation === 'commit') {
    const { flags } = options(argumentsAfterOperation, commitValueOptions, ['-S', '-u'], commitLongOptions);
    if (hookOverride || flags.has('-n') || flags.has('--no-verify')) {
      return deny('Gitleaks 등 Git 커밋 훅을 우회하는 옵션입니다.');
    }
    return;
  }

  if (operation === 'branch') {
    const { flags, operands } = options(argumentsAfterOperation, branchValueOptions, [], branchLongOptions);
    const deleting = flags.has('-D') || flags.has('-d') || flags.has('--delete');
    if (!deleting) return;

    const forced = flags.has('-f') || flags.has('--force');
    const remoteTracking = flags.has('-r') || flags.has('--remotes');
    const allBranches = flags.has('-a') || flags.has('--all');
    if ((remoteTracking || allBranches) && (flags.has('-D') || forced)) {
      return deny('원격 추적 또는 전체 브랜치 범위의 강제 삭제는 차단됩니다.');
    }
    if (!operands.length) {
      return deny('삭제할 브랜치를 명시해야 합니다.');
    }
    for (const target of operands) {
      if (!isValidBranchName(target)) {
        return deny('명시적인 로컬 브랜치 이름만 삭제할 수 있습니다.');
      }
      if (isProtectedBranch(target.replace(/^refs\/heads\//i, ''))) {
        return deny('보호 대상 브랜치는 삭제할 수 없습니다.');
      }
    }
    return;
  }

  const { flags, operands } = options(argumentsAfterOperation, [
    '-s', '--source', '-b', '-B', '--pathspec-from-file', '-e', '--exclude',
  ], [], gitWorktreeOptions);
  const forced = flags.has('-f') || flags.has('--force');
  if (operation === 'worktree' && operands[0] === 'remove') {
    return worktreeRemove(context.command, context.cwd, context.windows);
  }
  if (operation === 'clean' && !dryRun(flags)) {
    if (flags.has('-x') || flags.has('-X')) return deny('Git이 무시하는 파일까지 강제로 삭제할 수 있습니다.');
    return deny('Git에서 추적하지 않는 파일을 삭제할 수 있습니다.');
  }
  const entireTree = operands.some(arg => ['.', './', '.\\', ':/', ':/.'].includes(arg));
  const stagedOnly = (flags.has('--staged') || flags.has('-S'))
    && !flags.has('--worktree') && !flags.has('-W');
  if ((operation === 'reset' && flags.has('--hard'))
    || (operation === 'restore' && entireTree && !stagedOnly)
    || (operation === 'checkout' && (forced || entireTree))
    || (operation === 'switch' && (forced || flags.has('--discard-changes')))) {
    return deny('작업 공간의 미커밋 변경이 사라질 수 있습니다.');
  }
  if (operation === 'stash' && ['clear', 'drop'].includes(operands[0])) {
    return deny('stash의 작업이 사라질 수 있습니다.');
  }
}

function broadRemoval(target, context) {
  const { cwd, windows } = context;
  const paths = windows ? path.win32 : path.posix;
  if (/^(?:~|[$]HOME|\$\{HOME\}|%USERPROFILE%|\$env:USERPROFILE)(?:[/\\](?:\*|\.?)?)?$/i.test(target)
    || /^(?:\.[/\\])?\*$/.test(target)) return true;

  const resolved = paths.resolve(cwd, target);
  const key = (name) => windows ? name.toLowerCase() : name;
  if (key(resolved) === key(paths.parse(resolved).root) || key(resolved) === key(homedir())) return true;
  const relative = paths.relative(resolved, cwd);
  if (!relative || (!/^\.\.(?:[/\\]|$)/.test(relative) && !paths.isAbsolute(relative))) return true;
  return existsSync(paths.join(resolved, '.git'));
}

function findDeletes(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-delete') return true;
    if (/^-(?:i?(?:name|path|wholename|regex|lname)|type|newer|user|group)$/.test(arg)) i++;
  }
  return false;
}

function fileCommand(program, args, context) {
  const { flags, operands } = options(args, program === 'rsync' ? rsyncValueOptions : []);
  let recursiveTargets;
  if (program === 'rm' && (flags.has('-r') || flags.has('-R') || flags.has('--recursive'))) {
    recursiveTargets = operands;
  } else if (context.windows && ['remove-item', 'ri', 'rm', 'rmdir', 'rd', 'del', 'erase'].includes(program)
    && args.some(arg => {
      if (/^\/(?:q\/?s|s(?:\/?q)?)$/i.test(arg)) return true;
      const parameter = /^(-[a-z]+)(?::(?:\$true|1))?$/i.exec(arg);
      return parameter && '-recurse'.startsWith(parameter[1].toLowerCase());
    })) {
    recursiveTargets = args.filter(arg => !arg.startsWith('-') && !/^\/(?:[sq]|q\/?s|s\/?q)$/i.test(arg));
  }
  if (recursiveTargets) {
    return deny(recursiveTargets.some(target => broadRemoval(target, context))
      ? '홈, 작업 공간 또는 저장소 전체를 삭제할 수 있습니다.'
      : '지정 경로 아래의 파일과 디렉터리를 재귀적으로 삭제합니다.');
  }
  if (program === 'find' && findDeletes(args)) return deny('검색 결과에 해당하는 파일을 삭제할 수 있습니다.');
  if (program === 'rsync' && !dryRun(flags)
    && [...flags].some(flag => /^--(?:del|delete(?:-(?:before|during|delay|after|excluded|missing-args))?)$/.test(flag))) {
    return deny('동기화 대상의 파일을 삭제할 수 있습니다.');
  }
  if (program === 'chmod' && (flags.has('-R') || flags.has('--recursive')) && /^(?:0?777|a[+=]rwx)$/.test(operands[0] ?? '')) {
    return deny('여러 파일에 모든 사용자의 읽기·쓰기·실행 권한을 부여합니다.');
  }
}

function classifyWords(words, context, depth) {
  let index = 0;
  let gitConfigOverride = context.gitConfigOverride;
  while (index < words.length) {
    const word = words[index];
    if (shellPrefixes.has(word) || assignment.test(word)) {
      gitConfigOverride ||= /^GIT_CONFIG(?:_\w+)?=/i.test(word);
      index++;
    } else if (commandWrappers.has(executable(word))) {
      const wrapper = executable(word);
      index++;
      if (wrapper === 'command' && ['-v', '-V'].includes(words[index])) return;
      while (words[index]?.startsWith('-')) {
        const flag = words[index++];
        if (flag === '--') break;
        if (wrapper === 'sudo' && ['-u', '-g', '-h', '-p', '-C', '--user', '--group'].includes(flag)) index++;
        if (wrapper === 'env' && ['-u', '--unset', '-C', '--chdir'].includes(flag)) index++;
      }
    } else {
      break;
    }
  }
  if (index >= words.length) return;
  const program = executable(words[index]);
  const args = words.slice(index + 1);
  if (program === 'git') return gitCommand(args, { ...context, gitConfigOverride });
  if (shellExecutables.has(program)) {
    const commandFlag = args.findIndex(arg => /^-[a-z]*c[a-z]*$/.test(arg));
    if (commandFlag !== -1 && args[commandFlag + 1]) {
      if (depth >= 4) return deny('셸 명령의 중첩을 확인할 수 없습니다.');
      return classify(args[commandFlag + 1], { ...context, gitConfigOverride }, depth + 1);
    }
  }
  return fileCommand(program, args, context);
}

function classify(command, context, depth) {
  const substitutions = [];
  for (const words of shellCommands(command, context.windows, inner => substitutions.push(inner))) {
    const result = classifyWords(words, context, depth);
    if (result?.decision === 'deny') return result;
  }
  for (const inner of substitutions) {
    if (depth >= 4) return deny('셸 명령 치환의 중첩을 확인할 수 없습니다.');
    const result = classify(inner, { ...context, command }, depth + 1);
    if (result.decision === 'deny') return result;
  }
  return { decision: 'allow' };
}

export function inspectCommand(command, cwd, platform = process.platform) {
  try {
    return classify(command, { command, cwd, windows: platform === 'win32', gitConfigOverride: false }, 0);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return deny('셸 명령의 구문을 확인할 수 없어 차단했습니다.');
  }
}
