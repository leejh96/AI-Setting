import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { accessSync, constants, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { checkLintRuntime, checkStorageRuntime } from './check-install-runtime.mjs';
import { sameInstallPath } from './install-file.mjs';
const repo = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';
const codexOnly = new Set(['antigravity-worker']);
const retiredSkillPaths = [
  'antigravity-worker-acp',
  'agent-instructions-editor/scripts/compare_size.py',
  'agents-md-editor',
  'dev-checklist',
  'compare-changes/SKILL.md',
  'task-lessons/scripts/location.ps1',
  'concept-explainer',
  'feature-audit',
  'review-workflow',
];
const hooks = [
  { hook: 'prompt-secret-checker', entry: 'secret-checker', codexEvent: 'UserPromptSubmit', geminiEvent: 'PreInvocation',
    timeout: 600, statusMessage: '사용자 입력 시크릿 검사' },
  { hook: 'command-guard', entry: 'command-guard', codexEvent: 'PreToolUse', geminiEvent: 'PreToolUse',
    timeout: 5, statusMessage: '위험한 터미널 명령 검사' },
];
const commitHook = join('hooks', 'commit-secret-checker');
const commitFiles = new Set(['pre-commit', 'commit-secret-checker.mjs', 'gitleaks.toml']);
const testFile = name => name.endsWith('.test.mjs') || name === 'verify-lint.mjs';
const localData = new Set(['node_modules', '.DS_Store', 'Thumbs.db', 'Desktop.ini']);
const posixPathToken = /(?:'[^\r\n']*'|\\'|[a-zA-Z0-9_./:-])+/y;
const powershellPathToken = /'(?:[^'\u2018-\u201b\r\n]|''|‘‘|’’|‚‚|‛‛)*'|[a-zA-Z0-9_./:-]+/y;
let failed = false;

function report(label, problems = []) {
  console.log(`${problems.length ? '확인 필요' : '일치'}  ${label}`);
  for (const problem of problems) console.log(`  - ${problem}`);
  failed ||= problems.length > 0;
}

function differences(source, target, name, include, ownedDirectory) {
  const original = lstatSync(source);
  const installed = lstatSync(target, { throwIfNoEntry: false });
  if (!installed) return [`${name} 누락`];
  if (original.isDirectory() && installed.isDirectory()) {
    const expected = readdirSync(source, { withFileTypes: true }).filter(include);
    const problems = expected.flatMap(entry =>
      differences(join(source, entry.name), join(target, entry.name), name + '/' + entry.name, include, ownedDirectory));
    if (ownedDirectory) {
      const names = new Set(expected.map(entry => entry.name));
      for (const actual of readdirSync(target)) {
        if (names.has(actual) || localData.has(actual)
          || (name === 'compare-before-after' && actual === 'artifacts')
          || (name === 'task-lessons' && actual === 'lessons')) continue;
        if (ownedDirectory === 'hook' && actual === 'run-node.sh') continue;
        problems.push(name + '/' + actual + ' 잉여 파일');
      }
    }
    return problems;
  }
  if (!original.isFile() || !installed.isFile()) return [`${name} 파일 형식 확인 (실제 복사본 필요)`];
  return readFileSync(source).equals(readFileSync(target)) ? [] : [`${name} 내용 불일치`];
}

function checkCopy(label, source, target, include = () => true, ownedDirectory) {
  try {
    const problems = differences(join(repo, source), target, basename(source), include, ownedDirectory);
    report(label, problems);
    return problems.length === 0;
  } catch {
    report(label, ['원본 또는 설치본을 읽을 수 없음']);
    return false;
  }
}

function runnable(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, windows ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function executable(program) {
  if (isAbsolute(program)) return runnable(program);
  if (!(windows ? /^(?:node|gitleaks)(?:\.exe)?$/i : /^(?:node|gitleaks)$/).test(program)) return false;
  const file = windows && !/\.exe$/i.test(program) ? program + '.exe' : program;
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean).some(path => runnable(join(path, file)));
}

function readPathToken(text, index) {
  const pattern = windows ? powershellPathToken : posixPathToken;
  pattern.lastIndex = index;
  const raw = pattern.exec(text)?.[0];
  if (!raw) return undefined;
  const value = windows ? (raw.startsWith("'") ? raw.slice(1, -1).replace(/(['\u2018-\u201b])\1/g, '$1') : raw)
    : raw.replace(/'([^']*)'|\\'/g, (match, quoted) => quoted ?? "'");
  return { value, end: pattern.lastIndex, quoted: raw.startsWith("'") };
}

function scannerBinary() {
  return process.env.AI_SETTING_GITLEAKS_BIN || (process.platform === 'darwin'
    && ['/opt/homebrew/bin/gitleaks', '/usr/local/bin/gitleaks'].find(runnable)) || 'gitleaks';
}

function invocation(command) {
  if (typeof command !== 'string') return {};
  const encoded = windows && /^powershell\.exe -NoProfile -NonInteractive -EncodedCommand ([\w+/=]+)$/i.exec(command);
  let text = (encoded ? Buffer.from(encoded[1], 'base64').toString('utf16le') : command).trim();
  let gitleaks;
  const assignment = (windows ? /^\$env:AI_SETTING_GITLEAKS_BIN[ \t]*=[ \t]*/i : /^AI_SETTING_GITLEAKS_BIN=/).exec(text);
  if (assignment) {
    const token = readPathToken(text, assignment[0].length);
    if (!token || (windows && !token.quoted)) return {};
    const separator = (windows ? /^[ \t]*;[ \t]*/ : /^[ \t]+/).exec(text.slice(token.end));
    if (!separator) return {};
    gitleaks = token.value;
    text = text.slice(token.end + separator[0].length);
  }
  const callOperator = windows && /^&[ \t]+/.exec(text);
  if (callOperator) text = text.slice(callOperator[0].length);
  if (windows && assignment && !callOperator) return {};
  const words = [];
  for (let index = 0; index < text.length;) {
    const token = readPathToken(text, index);
    if (!token || (token.end < text.length && !/[ \t]/.test(text[token.end]))) return {};
    if (windows && !callOperator && token.quoted) return {};
    words.push(token.value);
    index = token.end;
    while (/[ \t]/.test(text[index] ?? '')) index++;
  }
  if (!windows && words[0] === '/bin/sh' && words.length === 3) {
    return { runner: words[1], script: words[2], gitleaks };
  }
  const [node, script, ...args] = words;
  if (script && /^node(?:\.exe)?$/i.test(basename(node))) return { node, script, args, gitleaks };
  return {};
}

function readRegistrations(home, codex) {
  const config = JSON.parse(readFileSync(join(home, 'hooks.json'), 'utf8').replace(/^\uFEFF/, ''));
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Invalid hook configuration');
  const sections = codex ? [['hooks', config.hooks]] : Object.entries(config);
  return sections.flatMap(([key, section]) => Object.entries(section ?? {}).flatMap(([event, groups]) => {
    if (!Array.isArray(groups)) return [];
    return groups.flatMap(group => (group?.hooks ?? [group]).map(handler => ({
      ...invocation(handler?.type === 'command' ? handler.command : undefined),
      event, key, matcher: group?.matcher, timeout: handler?.timeout, statusMessage: handler?.statusMessage,
      enabled: section.enabled !== false && group?.enabled !== false && handler?.enabled !== false,
    })));
  }));
}

function matchesTool(matcher, tool) {
  return matcher === '^' + tool + '$';
}

function checkRegistration(registrations, label, path, definition, codex) {
  const event = codex ? definition.codexEvent : definition.geminiEvent;
  const secret = definition.hook === 'prompt-secret-checker';
  const tool = secret ? undefined : (codex ? 'Bash' : 'run_command');
  const found = registrations.filter(entry => entry.event === event && entry.script && basename(entry.script) === basename(path));
  const problems = [];
  if (found.length !== 1) problems.push(found.length ? '같은 이벤트에 중복 등록됨' : '등록 누락');
  for (const entry of found) {
    if (!entry.enabled) problems.push('등록 비활성화됨');
    if (entry.timeout !== definition.timeout) problems.push(`timeout 불일치 (기대 ${definition.timeout}초)`);
    if (codex && entry.statusMessage !== definition.statusMessage) problems.push('statusMessage 불일치');
    if (!codex && entry.key !== 'ai-setting-' + definition.entry) problems.push('Antigravity 훅 그룹 키 불일치');
    if (!isAbsolute(entry.script) || !sameInstallPath(entry.script, path)) problems.push('등록이 예상 설치본을 가리키지 않음');
    if (entry.runner) {
      const runner = join(dirname(dirname(path)), 'run-node.sh');
      if (!isAbsolute(entry.runner) || !sameInstallPath(entry.runner, runner)) problems.push('Node 실행기가 예상 설치본을 가리키지 않음');
    } else {
      if (!executable(entry.node)) problems.push('등록된 Node 실행 파일을 찾을 수 없음');
      if (!windows) problems.push('macOS Node 실행기를 사용하도록 등록을 갱신해야 함');
    }
    if (entry.args?.length) problems.push('등록 실행 인자 불일치');
    if (tool && !matchesTool(entry.matcher, tool)) problems.push('터미널 도구 matcher 불일치');
    if (secret && !executable(entry.gitleaks || scannerBinary())) {
      problems.push('Gitleaks 실행 파일을 찾을 수 없음');
    }
  }
  report(`${label} · ${event}`, problems);
}

function nodeRunnerWorks(runner) {
  try {
    if (!lstatSync(runner).isFile()
      || !readFileSync(runner).equals(readFileSync(join(repo, 'hooks', 'run-node.sh')))) return false;
    const result = spawnSync('/bin/sh', [runner], {
      env: process.platform === 'darwin' ? { ...process.env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } : process.env,
      encoding: 'utf8', timeout: 4000,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

function checkDirectory(label, path) {
  try {
    const directory = lstatSync(path, { throwIfNoEntry: false });
    if (directory?.isDirectory()) return true;
    report(label, ['실제 설치 디렉터리 필요']);
  } catch {
    report(label, ['설치 디렉터리를 읽을 수 없음']);
  }
  return false;
}

function checkRetiredSkillPaths(home, codex) {
  const paths = codex ? retiredSkillPaths : [...retiredSkillPaths, ...codexOnly];
  const problems = [];
  for (const path of paths) {
    try {
      if (lstatSync(join(home, 'skills', path), { throwIfNoEntry: false })) problems.push(`skills/${path} 남아 있음`);
    } catch {
      problems.push(`skills/${path} 경로를 확인할 수 없음`);
    }
  }
  report(`${codex ? 'Codex' : 'Antigravity'} 폐기·제외 스킬 경로`, problems);
}

function checkRetiredReview(name, home, codex, registrations) {
  const legacyLint = codex ? join(home, 'lints') : join(home, '..', 'lints');
  const paths = [join(home, 'hooks', 'code-quality-review'), legacyLint];
  if (!codex) paths.push(join(home, 'rules', 'code-quality-review.md'));
  const problems = [];
  for (const path of paths) {
    try {
      if (lstatSync(path, { throwIfNoEntry: false })) problems.push(`퇴역한 설치 경로 남아 있음 (${path})`);
    } catch {
      problems.push(`설치 경로를 확인할 수 없음 (${path})`);
    }
  }
  if (registrations?.some(entry => entry.script && /^(?:codex|gemini)-code-quality-review\.mjs$/i.test(basename(entry.script)))) {
    problems.push('퇴역한 품질 검토 훅 등록 남아 있음');
  }
  if (problems.length) report(`${name} 이전 검토 훅·린트 정리`, problems);
}

function checkClient(codex, runtime) {
  const name = codex ? 'Codex' : 'Antigravity';
  const adapter = codex ? 'codex' : 'gemini';
  const home = codex ? resolve(process.env.CODEX_HOME || join(homedir(), '.codex')) : join(homedir(), '.gemini', 'config');
  const guide = codex ? join(home, 'AGENTS.md') : join(homedir(), '.gemini', 'GEMINI.md');
  const lint = join(home, 'skills', 'code-review-workflow', 'scripts', 'lint', 'lint.mjs');
  checkCopy(`${name} 전역 지침`, join('global', 'AGENTS.md'), guide);
  const skillsDirectory = checkDirectory(`${name} 스킬 위치`, join(home, 'skills'));
  const hooksDirectory = checkDirectory(`${name} 훅 위치`, join(home, 'hooks'));
  for (const skill of readdirSync(join(repo, 'skills'), { withFileTypes: true })) {
    if (skillsDirectory && skill.isDirectory() && (codex || !codexOnly.has(skill.name))) {
      const source = join('skills', skill.name);
      checkCopy(`${name} ${source}`, source, join(home, source),
        entry => !localData.has(entry.name) && !testFile(entry.name) && !['lessons', 'artifacts'].includes(entry.name), 'skill');
    }
  }
  checkRetiredSkillPaths(home, codex);
  let registrations;
  try { registrations = readRegistrations(home, codex); }
  catch (error) {
    report(`${name} hooks.json`, [error.code === 'ENOENT' ? '등록 파일 누락' : '등록 파일을 읽거나 해석할 수 없음']);
  }
  for (const definition of hooks) {
    if (!hooksDirectory) break;
    const { hook, entry } = definition;
    const source = join('hooks', hook);
    const installed = join(home, source);
    const label = `${name} ${hook}`;
    checkCopy(label, source, installed, file => file.isDirectory() ? file.name === adapter
      : !testFile(file.name) && !file.name.endsWith('.md'), 'hook');
    const runner = join(installed, 'run-node.sh');
    if (!windows && checkCopy(`${label} · Node 실행기`, join('hooks', 'run-node.sh'), runner)) {
      report(`${label} · GUI 환경 Node.js`, nodeRunnerWorks(runner) ? [] : ['Node.js 22 이상을 찾을 수 없음']);
    }
    if (!registrations) continue;
    const script = join(installed, adapter, `${adapter}-${entry}.mjs`);
    checkRegistration(registrations, label, script, definition, codex);
  }
  checkRetiredReview(name, home, codex, registrations);
  if (runtime && skillsDirectory) {
    report(`${name} 워크플로우 린트 실행 (정상 JS·규칙 위반 TS)`, checkLintRuntime(lint));
    const artifacts = join(home, 'skills', 'compare-before-after', 'artifacts');
    report(`${name} compare-before-after/artifacts 읽기·쓰기·삭제`, checkStorageRuntime(artifacts));
    const lessons = (codex && process.env.CODEX_LESSONS_DIR) || join(home, 'skills', 'task-lessons', 'lessons');
    report(`${name} task-lessons 교훈 폴더 읽기·쓰기·삭제`, checkStorageRuntime(lessons));
  }
  console.log(`${name} 훅 신뢰·새 세션에서의 실행 여부는 앱에서 확인`);
}

function gitHooksPath(scope) {
  const repositoryContext = /^GIT_(?:DIR|COMMON_DIR|WORK_TREE|IMPLICIT_WORK_TREE|INDEX_FILE|NAMESPACE|PREFIX|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|CONFIG)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !repositoryContext.test(key)));
  const result = spawnSync('git', ['config', ...scope, '--path', '--get', 'core.hooksPath'], {
    cwd: repo, env, encoding: 'utf8', timeout: 3000, windowsHide: true,
  });
  if (result.status === 1) return '';
  if (result.status !== 0) throw new Error('Cannot read Git configuration');
  return result.stdout.replace(/\r?\n$/, '');
}

function checkGit() {
  const label = 'Git 전역 pre-commit';
  try {
    const global = gitHooksPath(['--global']);
    const effective = gitHooksPath([]);
    if (!global || !isAbsolute(global)) {
      report(label, [global ? 'core.hooksPath가 절대 경로가 아님' : 'core.hooksPath 미등록']);
    } else {
      checkCopy(label, commitHook, global, entry => commitFiles.has(entry.name));
      report('Git 이 저장소의 pre-commit 경로', effective && sameInstallPath(effective, global) && runnable(join(global, 'pre-commit'))
        ? [] : ['전역 경로가 덮어써졌거나 pre-commit을 실행할 수 없음']);
      const runner = sameInstallPath(global, join(repo, commitHook))
        ? join(repo, 'hooks', 'run-node.sh') : join(global, 'run-node.sh');
      const runnerMatches = checkCopy('Git 커밋 훅 Node 실행기', join('hooks', 'run-node.sh'), runner);
      if (!windows && runnerMatches) report('Git GUI 환경 Node.js', nodeRunnerWorks(runner) ? [] : ['Node.js 22 이상을 찾을 수 없음']);
    }
  } catch {
    report(label, ['Git 설정을 읽을 수 없음']);
  }
  const scanner = scannerBinary();
  report('Git 커밋 훅 Gitleaks', executable(scanner) ? [] : ['Gitleaks 실행 파일을 찾을 수 없음']);
}

const args = process.argv.slice(2);
const runtime = args.includes('--runtime');
const [target, ...extraTargets] = args.filter(arg => arg !== '--runtime');
if (extraTargets.length || new Set(args).size !== args.length
    || (target !== undefined && !['codex', 'antigravity', 'git'].includes(target))) {
  console.error('사용법: node scripts/check-install.mjs [codex|antigravity|git] [--runtime]');
  process.exitCode = 2;
} else {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (target === 'git') report(`Node.js ${process.version}`, major >= 22 ? [] : ['Node.js 22 이상 필요']);
  else report(`Node.js ${process.version}`, major >= 24 || (major === 22 && minor >= 13)
    ? [] : ['전역 린트는 Node.js 22.13 이상인 22.x 또는 24 이상 필요']);
  if (runtime && target !== 'git') console.log('린트와 저장 폴더는 현재 점검 프로세스의 권한으로 실행');
  if (!target || target === 'codex') checkClient(true, runtime);
  if (!target || target === 'antigravity') checkClient(false, runtime);
  if (!target || target === 'git') checkGit();
  process.exitCode = failed ? 1 : 0;
}
