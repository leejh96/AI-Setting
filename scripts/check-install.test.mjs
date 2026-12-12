import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { checkLintRuntime } from './check-install-runtime.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const checker = join(repo, 'scripts', 'check-install.mjs');
const workflow = join('skills', 'code-review-workflow');
const lint = join(workflow, 'scripts', 'lint');
const syncWorkflow = join(repo, 'scripts', 'sync-code-review-workflow.mjs');
const lintFiles = ['eslint.config.mjs', 'lint.mjs', 'package.json', 'package-lock.json'];

test('macOS Node 실행기는 Homebrew nvm을 찾고 훅 표준 입력을 보존한다', {
  skip: process.platform !== 'darwin',
}, t => {
  const home = mkdtempSync(join(tmpdir(), 'ai-setting-brew-nvm-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const brew = join(home, 'brew prefix');
  const library = join(brew, 'opt', 'nvm', 'nvm.sh');
  mkdirSync(dirname(library), { recursive: true });
  writeFileSync(library, [
    'if IFS= read -r line; then exit 42; fi',
    'nvm() { [ "$*" = "which default" ] && printf "%s\\n" "$FIXTURE_NODE"; }',
  ].join('\n'));
  const script = 'process.stdout.write(process.execPath + "\\n"); process.stdin.pipe(process.stdout);';
  const result = spawnSync('/bin/sh', [join(repo, 'hooks', 'run-node.sh'), '-e', script], {
    input: 'hook input\n', encoding: 'utf8',
    env: {
      ...process.env, HOME: home, NVM_DIR: join(home, '.nvm'), AI_SETTING_NODE_BIN: '',
      HOMEBREW_PREFIX: brew, FIXTURE_NODE: process.execPath, PATH: '/usr/bin:/bin',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, process.execPath + '\nhook input\n');

  const nvm = join(home, '.nvm');
  const alias = join(nvm, 'alias', 'default');
  const exact = join(nvm, 'versions', 'node', process.version, 'bin', 'node');
  mkdirSync(dirname(alias), { recursive: true });
  mkdirSync(dirname(exact), { recursive: true });
  symlinkSync(process.execPath, exact);
  for (const version of [process.version, process.versions.node, 'lts/*', '999.0.1', process.version + '\nother']) {
    writeFileSync(alias, version + '\n');
    const lookup = spawnSync('/bin/sh', [join(repo, 'hooks', 'run-node.sh')], {
      encoding: 'utf8', env: { ...process.env, HOME: home, NVM_DIR: nvm, AI_SETTING_NODE_BIN: '',
        HOMEBREW_PREFIX: brew, FIXTURE_NODE: process.execPath, PATH: '/usr/bin:/bin' },
    });
    assert.equal(lookup.status, 0, lookup.stderr);
    assert.equal(lookup.stdout.trim(), [process.version, process.versions.node].includes(version) ? exact : process.execPath);
  }
});

for (const hook of ['command-guard', 'prompt-secret-checker']) {
  test(`${hook} 설치 안내는 복사 실패 뒤 다음 단계로 넘어가지 않는다`, () => {
    const windows = process.platform === 'win32';
    const file = windows ? 'README.windows.md' : 'README.macos.md';
    const guide = readFileSync(join(repo, 'hooks', hook, file), 'utf8');
    const copy = windows ? /\bCopy-Item\b/u : /^\s*cp\s/mu;
    const blocks = guide.split('```').filter((block, index) => index % 2 === 1 && copy.test(block));
    assert.equal(blocks.length, hook === 'command-guard' ? 2 : 1);
    const setup = windows ? `
      function New-Item {}
      function Copy-Item {
        [CmdletBinding()] param([string[]] $LiteralPath, [string] $Destination)
        if ($LiteralPath -like 'hooks/${hook}/*') { Write-Error 'fixture-copy-failed' }
      }
      function npm { $global:LASTEXITCODE = 0 }
      function node { 'unexpected-rule-generation'; $global:LASTEXITCODE = 0 }
    ` : `
      mkdir() { return 0; }
      cp() { case "$1" in hooks/${hook}/*) echo fixture-copy-failed >&2; return 1;; esac; return 0; }
      npm() { return 0; }
      node() { echo unexpected-rule-generation; return 0; }
    `;
    const shell = windows ? 'powershell.exe' : '/bin/sh';
    const options = windows ? ['-NoProfile', '-NonInteractive', '-Command'] : ['-c'];
    for (const block of blocks) {
      const commands = block.slice(block.indexOf('\n'));
      const result = spawnSync(shell, [...options, setup + commands + '\nnode fixture-next-step\n'], {
        encoding: 'utf8', timeout: 10_000, windowsHide: true,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /fixture-copy-failed/u);
      assert.doesNotMatch(result.stdout, /unexpected-rule-generation/u);
    }
  });
}

test('Git 설치 점검은 다른 작업 트리의 설정을 배제하고 현재 저장소의 로컬 설정을 확인한다', t => {
  const fixture = mkdtempSync(join(tmpdir(), 'ai-setting-check-git-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const current = join(fixture, 'current');
  const other = join(fixture, 'other');
  const install = join(fixture, 'installed-hook');
  const scanner = join(fixture, process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks');
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  const env = {
    ...cleanEnv, GIT_CONFIG_GLOBAL: join(fixture, 'gitconfig'), AI_SETTING_GITLEAKS_BIN: scanner,
    AI_SETTING_NODE_BIN: process.execPath,
  };
  const run = (command, args, vars = env) => spawnSync(command, args, { env: vars, encoding: 'utf8', timeout: 10_000, windowsHide: true });
  const git = (...args) => {
    const result = run('git', args);
    assert.equal(result.status, 0, result.stderr);
  };
  for (const dir of [current, other]) {
    mkdirSync(dir);
    git('-C', dir, 'init', '--quiet');
  }
  for (const path of ['scripts/check-install.mjs', 'scripts/check-install-runtime.mjs', 'scripts/install-file.mjs',
    'hooks/run-node.sh', 'hooks/commit-secret-checker']) {
    const destination = join(current, path);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(repo, path), destination, { recursive: true });
  }
  cpSync(join(repo, 'hooks', 'commit-secret-checker'), install, { recursive: true });
  cpSync(join(repo, 'hooks', 'run-node.sh'), join(install, 'run-node.sh'));
  writeFileSync(scanner, '', { mode: 0o700 });
  git('config', '--global', 'core.hooksPath', install);
  git('-C', other, 'config', '--local', 'core.hooksPath', join(other, 'other-hooks'));
  const polluted = { ...env, GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other };
  const check = () => run(process.execPath, [join(current, 'scripts/check-install.mjs'), 'git'], polluted);
  assert.equal(check().status, 0);
  git('-C', current, 'config', '--local', 'core.hooksPath', join(current, 'local-hooks'));
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /확인 필요 {2}Git 이 저장소의 pre-commit 경로/);
});

test('심볼릭 링크로 실행한 동기화 도구도 인자를 검사하고 도움말은 설정을 쓰지 않는다', {
  skip: process.platform === 'win32',
}, t => {
  const home = mkdtempSync(join(tmpdir(), 'ai-setting-sync-cli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const name of ['compare-before-after', 'task-lessons', 'code-review-workflow', 'antigravity-lint-permission']) {
    const launcher = join(home, name + '.mjs');
    symlinkSync(join(repo, 'scripts', 'sync-' + name + '.mjs'), launcher);
    const run = arg => spawnSync(process.execPath, [launcher, arg], {
      env: { ...process.env, HOME: home, CODEX_HOME: join(home, '.codex'), USERPROFILE: home }, encoding: 'utf8',
    });
    const invalid = run('--invalid');
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stdout + invalid.stderr, /사용법/u);
    if (name === 'antigravity-lint-permission') {
      const help = run('--help');
      assert.equal(help.status, 0);
      assert.match(help.stdout, /사용법/u);
    }
  }
  assert.equal(existsSync(join(home, '.gemini')), false);
  assert.equal(existsSync(join(home, '.codex')), false);
});

test('설치 점검은 생성된 등록을 읽고 복사본 차이와 설정 오류를 구분한다', t => {
  const home = mkdtempSync(join(tmpdir(), "ai-setting 설치 O’Connor's "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const codex = join(home, 'codex home');
  const gemini = join(home, '.gemini', 'config');
  const codexLint = join(codex, lint);
  const antigravityLint = join(gemini, lint);
  const commit = join(home, 'commit hook');
  const scanner = join(home, process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks');
  writeFileSync(scanner, '', { mode: 0o700 });
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: codex, AI_SETTING_GITLEAKS_BIN: scanner,
    AI_SETTING_NODE_BIN: process.execPath,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: commit,
  };
  const run = (file, args) => spawnSync(file, args, { env, encoding: 'utf8', timeout: 10000, windowsHide: true });
  const scan = (...args) => run(process.execPath, [checker, ...args]);
  const git = run('git', ['config', '--global', 'core.hooksPath', commit]);
  assert.equal(git.status, 0, git.stderr);
  cpSync(join(repo, 'hooks', 'commit-secret-checker'), commit, { recursive: true });
  cpSync(join(repo, 'hooks', 'run-node.sh'), join(commit, 'run-node.sh'));
  for (const [base, adapter, guide] of [[codex, 'codex', join(codex, 'AGENTS.md')],
    [gemini, 'gemini', join(home, '.gemini', 'GEMINI.md')]]) {
    mkdirSync(base, { recursive: true });
    cpSync(join(repo, 'global', 'AGENTS.md'), guide);
    cpSync(join(repo, 'skills'), join(base, 'skills'), {
      recursive: true,
      filter: path => path !== join(repo, workflow)
        && !path.endsWith('.test.mjs')
        && (adapter === 'codex' || path !== join(repo, 'skills', 'antigravity-worker')),
    });
    const config = adapter === 'codex' ? { hooks: {} } : {};
    for (const [folder, entry] of [['prompt-secret-checker', 'secret-checker'], ['command-guard', 'command-guard']]) {
      const destination = join(base, 'hooks', folder);
      const source = join(repo, 'hooks', folder);
      cpSync(source, destination, { recursive: true, filter: path =>
        path !== join(source, adapter === 'codex' ? 'gemini' : 'codex') && !/\.(?:md|test\.mjs)$/u.test(path),
      });
      if (process.platform !== 'win32') cpSync(join(repo, 'hooks', 'run-node.sh'), join(destination, 'run-node.sh'));
      const result = run(process.execPath, [join(destination, adapter, `${adapter}-${entry}.mjs`), '--print-config']);
      assert.equal(result.status, 0, result.stderr);
      const generated = JSON.parse(result.stdout);
      if (adapter === 'codex') {
        for (const [event, groups] of Object.entries(generated.hooks)) (config.hooks[event] ??= []).push(...groups);
      } else Object.assign(config, generated);
    }
    writeFileSync(join(base, 'hooks.json'), JSON.stringify(config));
  }

  const synced = run(process.execPath, [syncWorkflow]);
  assert.equal(synced.status, 0, synced.stdout + synced.stderr);
  const healthy = scan();
  assert.equal(healthy.status, 0, healthy.stdout + healthy.stderr);
  if (process.platform !== 'win32') {
    const runner = join(codex, 'hooks', 'command-guard', 'run-node.sh');
    const originalRunner = readFileSync(runner);
    for (const damage of ['missing', 'modified']) {
      if (damage === 'missing') rmSync(runner);
      else writeFileSync(runner, '# fixture divergence\n');
      const result = scan('codex');
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stdout, /Codex command-guard · Node 실행기\r?\n {2}- run-node\.sh (누락|내용 불일치)/);
      assert.doesNotMatch(result.stdout, /Codex command-guard · GUI 환경 Node\.js/);
    }
    writeFileSync(runner, originalRunner);
    env.AI_SETTING_NODE_BIN = join(home, 'missing node');
    const unresolved = scan('codex');
    assert.equal(unresolved.status, 1, unresolved.stdout);
    assert.match(unresolved.stdout, /일치 {2}Codex command-guard · Node 실행기/);
    assert.match(unresolved.stdout, /확인 필요 {2}Codex command-guard · GUI 환경 Node\.js/);
    env.AI_SETTING_NODE_BIN = process.execPath;
  }
  const reviewStages = ['scope', 'behavior', 'code-quality', 'security', 'compatibility', 'verification'];
  for (const base of [codex, gemini]) {
    for (const stage of reviewStages) {
      const path = join(workflow, 'references', stage + '.md');
      assert.deepEqual(readFileSync(join(base, path)), readFileSync(join(repo, path)));
    }
    for (const file of lintFiles) assert.deepEqual(readFileSync(join(base, lint, file)), readFileSync(join(repo, lint, file)));
    assert.equal(existsSync(join(base, lint, 'verify-lint.mjs')), false);
  }
  assert.ok(healthy.stdout.includes(`일치  Codex ${workflow}`));
  assert.ok(healthy.stdout.includes(`일치  Antigravity ${workflow}`));
  assert.match(healthy.stdout, /Antigravity 훅 신뢰/);
  assert.ok(healthy.stdout.includes(`일치  Antigravity ${join('skills', 'task-lessons')}`));
  assert.doesNotMatch(healthy.stdout, /이전 검토 훅·린트 정리/);
  assert.match(healthy.stdout, /Git 전역 pre-commit/);
  assert.doesNotMatch(healthy.stdout, /규칙 위반 TS|읽기·쓰기·삭제/);

  const unrelated = join(codex, 'skills', 'personal-skill');
  mkdirSync(unrelated);
  writeFileSync(join(unrelated, 'SKILL.md'), 'user skill');
  assert.equal(scan().status, 0);
  const surplus = join(codex, 'skills', 'task-lessons', 'scripts', 'location.ps1.bak');
  writeFileSync(surplus, 'backup');
  assert.match(scan('codex').stdout, /location\.ps1\.bak 잉여 파일/);
  rmSync(surplus);

  const retired = [
    [codex, 'task-lessons/scripts/location.ps1'],
    [codex, 'agent-instructions-editor/scripts/compare_size.py'],
    [codex, 'agents-md-editor', 'SKILL.md'],
    [codex, 'dev-checklist', 'SKILL.md'],
    [codex, 'compare-changes/SKILL.md'],
    [codex, 'antigravity-worker-acp'],
    [codex, 'concept-explainer', 'SKILL.md'],
    [codex, 'feature-audit', 'SKILL.md'],
    [gemini, 'antigravity-worker'],
    [gemini, 'antigravity-worker-acp'],
    [gemini, 'concept-explainer', 'SKILL.md'],
    [gemini, 'feature-audit', 'SKILL.md'],
    [gemini, 'agents-md-editor', 'SKILL.md'],
    [gemini, 'dev-checklist', 'SKILL.md'],
    [gemini, 'compare-changes/SKILL.md'],
  ];
  for (const [base, path, child] of retired) {
    const target = join(base, 'skills', path);
    if (child) {
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, child), 'legacy');
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, 'legacy');
    }
  }
  const obsolete = scan();
  const obsoleteCodex = scan('codex');
  const obsoleteAntigravity = scan('antigravity');
  assert.equal(obsolete.status, 1, obsolete.stdout);
  assert.equal(obsoleteCodex.status, 1, obsoleteCodex.stdout);
  assert.equal(obsoleteAntigravity.status, 1, obsoleteAntigravity.stdout);
  assert.match(obsoleteCodex.stdout, /확인 필요 {2}Codex 폐기·제외 스킬 경로/);
  assert.match(obsoleteAntigravity.stdout, /확인 필요 {2}Antigravity 폐기·제외 스킬 경로/);
  for (const [base, path] of retired) {
    const output = (base === codex ? obsoleteCodex : obsoleteAntigravity).stdout;
    assert.ok(output.includes('skills/' + path + ' 남아 있음'), output);
    rmSync(join(base, 'skills', path), { recursive: true });
  }
  assert.doesNotMatch(obsolete.stdout, /location\.ps1\.bak|personal-skill/);

  const artifacts = join(codex, 'skills', 'compare-before-after', 'artifacts');
  const lessons = join(home, 'custom-lessons');
  env.CODEX_LESSONS_DIR = lessons;
  for (const directory of [artifacts, lessons]) {
    mkdirSync(directory);
    writeFileSync(join(directory, 'keep.md'), 'previous contents');
  }
  // The fixture intentionally has no lint dependencies.
  const runtime = scan('--runtime', 'codex');
  assert.equal(runtime.status, 1, runtime.stdout);
  assert.match(runtime.stdout, /확인 필요 {2}Codex 워크플로우 린트 실행/);
  assert.match(runtime.stdout, /일치 {2}Codex compare-before-after\/artifacts 읽기·쓰기·삭제/);
  assert.match(runtime.stdout, /일치 {2}Codex task-lessons 교훈 폴더 읽기·쓰기·삭제/);
  assert.doesNotMatch(runtime.stdout, /Antigravity|Git 전역/);
  for (const directory of [artifacts, lessons]) {
    assert.deepEqual(readdirSync(directory), ['keep.md']);
    assert.equal(readFileSync(join(directory, 'keep.md'), 'utf8'), 'previous contents');
  }
  env.CODEX_LESSONS_DIR = 'relative-storage';
  const missing = scan('--runtime');
  assert.equal(missing.status, 1, missing.stdout);
  assert.match(missing.stdout, /저장 폴더에 절대 경로가 필요함/);
  assert.match(missing.stdout, /확인 필요 {2}Antigravity compare-before-after\/artifacts 읽기·쓰기·삭제\r?\n {2}- 파일 생성 실패 \(ENOENT\)/);
  assert.equal(existsSync(join(gemini, 'skills', 'compare-before-after', 'artifacts')), false);
  const antigravityLessons = join(gemini, 'skills', 'task-lessons', 'lessons');
  assert.match(missing.stdout, /확인 필요 {2}Antigravity task-lessons 교훈 폴더 읽기·쓰기·삭제\r?\n {2}- 파일 생성 실패 \(ENOENT\)/);
  assert.equal(existsSync(antigravityLessons), false);
  mkdirSync(antigravityLessons);
  const antigravityRuntime = scan('antigravity', '--runtime');
  assert.match(antigravityRuntime.stdout, /일치 {2}Antigravity task-lessons 교훈 폴더 읽기·쓰기·삭제/);
  assert.doesNotMatch(antigravityRuntime.stdout, /Codex|절대 경로가 필요함/);
  assert.deepEqual(readdirSync(antigravityLessons), []);
  assert.equal(scan('git', '--runtime').status, 0);
  assert.equal(scan('--runtime', '--runtime').status, 2);

  writeFileSync(join(codexLint, 'eslint.config.mjs'), 'different config');
  rmSync(join(antigravityLint, 'lint.mjs'));
  const lintDrift = scan();
  assert.equal(lintDrift.status, 1, lintDrift.stdout);
  assert.match(lintDrift.stdout, /확인 필요 {2}Codex skills[/\\]code-review-workflow\r?\n {2}- code-review-workflow\/scripts\/lint\/eslint\.config\.mjs 내용 불일치/);
  assert.match(lintDrift.stdout, /확인 필요 {2}Antigravity skills[/\\]code-review-workflow\r?\n {2}- code-review-workflow\/scripts\/lint\/lint\.mjs 누락/);
  cpSync(join(repo, lint, 'eslint.config.mjs'), join(codexLint, 'eslint.config.mjs'));
  cpSync(join(repo, lint, 'lint.mjs'), join(antigravityLint, 'lint.mjs'));

  const codexConfig = join(codex, 'hooks.json');
  const config = JSON.parse(readFileSync(codexConfig, 'utf8'));
  const geminiConfig = join(gemini, 'hooks.json');
  const geminiBefore = JSON.parse(readFileSync(geminiConfig, 'utf8'));
  const codexDrift = globalThis.structuredClone(config);
  codexDrift.hooks.UserPromptSubmit[0].hooks[0].timeout = 1;
  delete codexDrift.hooks.PreToolUse[0].hooks[0].statusMessage;
  const geminiDrift = globalThis.structuredClone(geminiBefore);
  delete geminiDrift['ai-setting-command-guard'].PreToolUse[0].hooks[0].timeout;
  geminiDrift.renamed = geminiDrift['ai-setting-secret-checker'];
  delete geminiDrift['ai-setting-secret-checker'];
  writeFileSync(codexConfig, JSON.stringify(codexDrift));
  writeFileSync(geminiConfig, JSON.stringify(geminiDrift));
  const metadata = scan();
  assert.equal(metadata.status, 1);
  assert.match(metadata.stdout, /UserPromptSubmit\r?\n {2}- timeout 불일치 \(기대 600초\)/);
  assert.match(metadata.stdout, /PreToolUse\r?\n {2}- statusMessage 불일치/);
  assert.match(metadata.stdout, /PreToolUse\r?\n {2}- timeout 불일치 \(기대 5초\)/);
  assert.match(metadata.stdout, /PreInvocation\r?\n {2}- Antigravity 훅 그룹 키 불일치/);
  writeFileSync(codexConfig, JSON.stringify(config));
  writeFileSync(geminiConfig, JSON.stringify(geminiBefore));
  for (const [adapter, base, file, original] of [
    ['codex', codex, codexConfig, config], ['gemini', gemini, geminiConfig, geminiBefore],
  ]) {
    const handler = { type: 'command', command: `node ${adapter}-code-quality-review.mjs` };
    const updated = adapter === 'codex' ? { hooks: { ...original.hooks, Stop: [{ hooks: [handler] }] } }
      : { ...original, 'ai-setting-code-quality-review': { Stop: [handler] } };
    writeFileSync(file, JSON.stringify(updated));
    const dir = join(base, 'hooks', 'code-quality-review');
    mkdirSync(dir, { recursive: true });
    const legacyCheck = scan(adapter === 'codex' ? 'codex' : 'antigravity');
    assert.equal(legacyCheck.status, 1, legacyCheck.stdout);
    assert.match(legacyCheck.stdout, /퇴역한 품질 검토 훅 등록 남아 있음/);
    assert.match(legacyCheck.stdout, /퇴역한 설치 경로 남아 있음/);
    writeFileSync(file, JSON.stringify(original));
    rmdirSync(dir);
  }

  const guard = config.hooks.PreToolUse[0];
  const registered = guard.hooks[0].command;
  for (const command of [registered + '; echo later', registered + ' > ignored', 'true || ' + registered, registered + " '"]) {
    guard.hooks[0].command = command;
    writeFileSync(codexConfig, JSON.stringify(config));
    assert.match(scan('codex').stdout, /PreToolUse\r?\n {2}- 등록 누락/);
  }
  guard.hooks[0].command = registered;
  for (const matcher of [undefined, '.*']) {
    guard.matcher = matcher;
    writeFileSync(codexConfig, JSON.stringify(config));
    assert.match(scan('codex').stdout, /matcher 불일치/);
  }
  guard.matcher = '^OtherTool$';
  guard.hooks[0].enabled = false;
  config.hooks.PreToolUse.push(guard);
  delete config.hooks.UserPromptSubmit;
  writeFileSync(codexConfig, JSON.stringify(config));
  writeFileSync(join(codex, 'hooks', 'command-guard', 'command-guard.mjs'), 'fixture difference');
  const drift = scan('codex');
  assert.equal(drift.status, 1, drift.stdout);
  assert.match(drift.stdout, /내용 불일치/);
  assert.match(drift.stdout, /중복 등록/);
  assert.match(drift.stdout, /비활성화/);
  assert.match(drift.stdout, /matcher 불일치/);
  assert.match(drift.stdout, /등록 누락/);
  assert.doesNotMatch(drift.stdout, /Antigravity|Git 전역/);

  writeFileSync(codexConfig, '{ invalid fixture private value');
  const invalid = scan('codex');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /등록 파일을 읽거나 해석할 수 없음/);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, /private value/);
  assert.equal(scan('unknown').status, 2);
});

test('런타임 린트 점검은 두 예제의 종료 코드와 실제 규칙 진단을 대조하고 임시 폴더를 정리한다', t => {
  const home = mkdtempSync(join(tmpdir(), 'check-install-runtime-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const runner = join(home, 'lint.mjs');
  const trace = join(home, 'fixture-project');
  const runWith = behavior => {
    writeFileSync(runner, `
      import { readFileSync, writeFileSync } from 'node:fs';
      import { join } from 'node:path';
      const [mode, project, file] = process.argv.slice(2);
      if (mode !== '--review') process.exit(2);
      writeFileSync(${JSON.stringify(trace)}, project);
      const config = JSON.parse(readFileSync(join(project, 'tsconfig.json'), 'utf8'));
      const source = readFileSync(join(project, file), 'utf8');
      if (!config.files.includes('floating.ts') || !source.includes('Promise.resolve')) process.exit(2);
      ${behavior}
    `);
    const problems = checkLintRuntime(runner);
    assert.equal(existsSync(readFileSync(trace, 'utf8')), false);
    return problems;
  };
  assert.deepEqual(runWith(`if (file.endsWith('.ts')) {
    console.log('1:1  error  Promise must be handled  @typescript-eslint/no-floating-promises');
    process.exitCode = 1;
  }`), []);
  assert.match(runWith('').join('\n'), /TypeScript 위반 예제 종료 코드 0/);
  const errors = runWith("console.log('fixture-private-error'); process.exitCode = 1;").join('\n');
  assert.match(errors, /JavaScript 정상 예제 종료 코드 1/);
  assert.match(errors, /no-floating-promises 진단 누락/);
  assert.doesNotMatch(errors, /fixture-private-error/);
});
