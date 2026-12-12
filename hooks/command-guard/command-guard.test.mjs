import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import { inspectCommand } from './command-guard.mjs';

const cwd = '/workspace/repo';

const cases = {
  deny: [
    'git push --force origin feature',
    'git push -uf origin feature',
    'git push --dry-run --no-dry-run --force origin feature',
    'git push origin +HEAD:develop',
    "git -C '/tmp/test repo' --no-pager push --mirror origin",
    '/usr/bin/git push origin :refs/heads/develop',
    'git push --repo=origin -d main',
    'git push origin -d feature master',
    'git commit --no-verify -m message',
    'git commit -anm message',
    'git commit -Ssigningkey -n -m message',
    'git push --no-verify origin feature',
    'git -c "core.hooksPath=/dev/null" commit',
    'git --config-env=core.hooksPath=HOOKS push origin feature',
    'git clean -fdx',
    'git clean -ffdx',
    'git -c clean.requireForce=false clean -dx',
    'git clean -fdx -e --dry-run',
    'rm -rf .',
    'sudo -u user /bin/rm -rf "$HOME"',
    'command rm --recursive /',
    'rm -rf -- ./*',
    'chmod -Rv 0777 ./tmp',
    'chmod --recursive a+rwx .',
    'git status; env GIT_TRACE=1 git push -f',
    'echo ok && (git push -f origin feature) >/dev/null',
    'git push \\\n  --force 2>/dev/null',
    "bash -lc 'git status && git push --force'",
    'git reset --hard; git push -f',
    "cat <<'EOF'\nordinary content\nEOF\ngit push -f",
    'git push --force-with-lease origin feature',
    'git push --force-with-lease=feature:abc origin feature',
    'git push origin :feature',
    'git push develop --delete feature',
    'git push origin --delete feature/topic',
    'git push origin :refs/tags/feature/topic',
    'git push origin :refs/heads/feature/',
    'git push origin :refs/heads/@',
    'git push origin :refs/heads/topic.lock',
    'git push origin :refs/heads/feature/topic :refs/heads/develop',
    'git push origin :refs/heads/feature/topic :',
    'git push origin -d refs/heads/feature/$BRANCH',
    'git push $REMOTE :refs/heads/feature/topic',
    'git push origin --pru :refs/heads/feature/topic',
    'git push origin --force-with-l :refs/heads/feature/topic',
    'git push origin --no-verify :refs/heads/feature/topic',
    'git push origin --dry-run --no-dry -d refs/heads/develop',
    ...['main', 'develop', 'master', 'test', 'prod', 'Main', 'Develop', 'MASTER', 'Test', 'PrOd']
      .flatMap(branch => [
        `git push origin --del refs/heads/${branch}`,
        `git push origin --delete refs/heads/${branch}`,
        `git push origin :refs/heads/${branch}`,
      ]),
    'git push --prune origin',
    'git clean -fd -- tmp',
    'git reset --hard HEAD',
    'git --no-lazy-fetch reset --hard',
    'git --exec-path=/example/git-core reset --hard',
    'git restore --source=HEAD --staged --worktree .',
    'git restore -SW .',
    'git checkout .',
    'git checkout -- .',
    'git checkout HEAD .',
    ...['main', 'develop', 'master', 'test', 'prod', 'Main', 'Develop', 'MASTER', 'Test', 'PrOd'].flatMap(branch => [
      `git branch -d ${branch}`,
      `git branch -D ${branch}`,
      `git branch --delete ${branch}`,
      `git branch --del --force ${branch}`,
    ]),
    'git branch -d feature develop',
    'git branch -D main fix/topic master',
    'git branch --delete -- feature test',
    'git branch -D -u origin/main develop',
    'git branch -D --sort committerdate develop',
    'git branch -D --points-at HEAD prod',
    'git branch -D --format "%(refname)" master',
    'git -C ./repo branch -D develop',
    'git -C ./repo branch -D main feature/topic',
    'git branch -D',
    'git branch -D "$BRANCH"',
    'git branch -D "${BRANCH}"',
    'git branch -D "$(echo feature)"',
    'git branch -D "feature 1"',
    'git branch -D -- -d',
    'git branch -r -D origin/feature',
    'git branch -r -D origin/develop',
    'git branch -r -df origin/feature',
    'git branch -a -D feature',
    'git branch -a -d develop',
    'git branch -r -d develop',
    'git worktree remove --force ./tmp',
    'git worktree remove ./tmp',
    'git -C ./repo worktree remove ./tmp',
    'git worktree remove -- ./tmp; git status',
    'git stash clear',
    'git stash drop stash@{0}',
    'rm -rf ./build-cache',
    'find ./tmp -type f -delete',
    "find ./tmp -name '-name' -delete",
    'rsync -av --delete-after ./src/ ./dst/',
    'rsync -av --del ./src/ ./dst/',
  ],
  allow: [
    'git status --short',
    'git --no-lazy-fetch status --short',
    'git --exec-path',
    'git push',
    'git push origin HEAD:main',
    'git push origin HEAD:develop',
    'git push origin :',
    'git push origin --delete refs/heads/feature/topic',
    'git push origin --delete refs/heads/fix/topic',
    'git push origin :refs/heads/release/topic',
    'git push origin --delete refs/heads/release/v1+build',
    'git push origin :refs/heads/fix/a=b',
    'git push origin :refs/heads/user@topic',
    'git push origin -d refs/heads/feature/a refs/heads/feature/team/b',
    'git push origin -d refs/heads/feature/topic refs/heads/release/topic',
    'git push origin :refs/heads/feature/topic',
    'git push --push-o option origin :refs/heads/feature/topic',
    'git push origin --dry-run --delete refs/heads/main',
    'git push origin --dry-run --delete refs/heads/prod',
    'git push -n --force origin feature',
    'git push -o --force origin feature',
    'git commit -m "--no-verify"',
    'git commit -mone',
    'git commit -Ssigningkey -uno -m message',
    'git clean -ndx',
    'git restore --staged .',
    'git restore -- src/file.js',
    'git checkout develop',
    'git checkout -- src/file.js',
    'git reset --soft HEAD~1',
    'git branch -d feature',
    'git branch -D feature',
    'git branch -df feature',
    'git branch --delete cleanup',
    'git branch --del --force fix/topic release/1.0',
    'git branch -D release/v1+build fix/a=b user@topic',
    'git branch --d feature/test',
    'git -C ./repo branch -D cleanup feature/topic',
    'git branch -D -u origin/develop feature',
    'git branch -D -- feature fix/1',
    'git branch -r -d origin/feature',
    'git branch --list',
    'git branch -a',
    'git branch new-topic main',
    'git branch -m old-topic new-topic',
    'rsync -avn --delete ./src/ ./dst/',
    "find ./tmp -name '-delete'",
    'rm ./tmp/report.txt',
    'chmod 777 ./tmp/report.txt',
    'chmod -R 755 ./tmp',
    'command -v git',
    "echo 'git push --force; rm -rf /'",
    "git status # git push --force",
    "cat <<'EOF'\ngit push --force\nrm -rf /\nEOF\npnpm test",
    "cat <<-'EOF'\n\tgit push --force\n\tEOF\nnode --version",
    'echo "--delete" | rg git',
  ],
};

for (const [decision, commands] of Object.entries(cases)) {
  for (const command of commands) {
    test(JSON.stringify(command) + ' → ' + decision, () => {
      assert.equal(inspectCommand(command, cwd, 'darwin').decision, decision);
    });
  }
}

test('리다이렉션과 줄 연속을 포함한 명령도 옵션 검사에 전달한다', () => {
  for (const [command, platform] of [
    ['git reset &>>/tmp/fixture.log --hard', 'darwin'],
    ['echo "line\\\ncontinued" && git reset --hard', 'darwin'],
    ['git `\r\n push --force', 'win32'],
    ['‘Remove-Item’ -Recurse:$true .\\fixture', 'win32'],
  ]) assert.equal(inspectCommand(command, cwd, platform).decision, 'deny');
});

test('인용된 치환 안의 명령과 실행되지 않는 문자열을 구분한다', () => {
  for (const command of [
    'echo "$(git reset --hard)"',
    'echo \x60git reset --hard\x60',
    'printf "%s" "$(printf "%s" "two words"; git reset --hard)"',
    'printf "%s" "$(printf "%s" "$(git reset --hard)")"',
  ]) {
    assert.equal(inspectCommand(command, cwd, 'darwin').decision, 'deny');
  }
  for (const command of ['echo "$(git status)"', "echo '$(git reset --hard)'", 'echo "\\$(git reset --hard)"']) {
    assert.equal(inspectCommand(command, cwd, 'darwin').decision, 'allow');
  }
});

test('안전하게 분리할 수 없는 명령 치환을 차단하고 정상 치환은 허용한다', () => {
  for (const command of [
    'printf "%s" "$(case x in x) printf ok ;; esac)"',
    'printf "%s" "$(printf incomplete"',
  ]) assert.equal(inspectCommand(command, cwd, 'darwin').decision, 'deny');

  for (const command of [
    'printf "%s" "$(printf "%s" "two words")"',
    'printf "%s" "$(printf "%s" "$(printf "%s" ")")")"',
    'printf "%s" "$(printf "%s" case # ignored )\n)"',
  ]) assert.equal(inspectCommand(command, cwd, 'darwin').decision, 'allow');
});

test('커밋·푸시는 하위 셸 환경이나 Git 설정 파일을 통한 훅 경로 재정의를 차단한다', () => {
  for (const command of [
    'GIT_CONFIG_GLOBAL=fixture.cfg sh -c "git commit -m fixture"',
    'git -c include.path=fixture.cfg commit -m fixture',
    'git --config-env=includeIf.gitdir:fixture/.path=FIXTURE_CONFIG push',
  ]) assert.equal(inspectCommand(command, cwd, 'darwin').decision, 'deny');
  assert.equal(inspectCommand('git -c include.path=fixture.cfg status', cwd, 'darwin').decision, 'allow');
});

test('Git 전역·축약 옵션과 rsync 값 인자를 해석해 차단 범위를 유지한다', () => {
  for (const command of [
    'git --no-advice push --force',
    'git switch --discard-changes fixture',
    'git reset --har',
    'git clean -n --no-dry',
    'git commit --no-veri',
    'git push --repo=origin :refs/heads/develop',
    'rsync --delete -e/usr/bin/ssh ./source/ ./target/',
  ]) assert.equal(inspectCommand(command, cwd, 'darwin').decision, 'deny');
  assert.equal(inspectCommand('git push --recurse-submodules on-demand origin --delete refs/heads/feature/example', cwd, 'darwin').decision, 'allow');
});

test('워크스페이스 밖의 다른 Git 저장소 루트도 재귀 삭제를 차단한다', (t) => {
  const fixture = mkdtempSync(path.join(tmpdir(), 'command-guard-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(path.join(fixture, '.git'));
  assert.equal(inspectCommand('rm -rf "' + fixture + '"', cwd).decision, 'deny');
});

test('Windows 실행 파일 경로와 PowerShell 재귀 삭제를 판별한다', () => {
  const inspect = (command) => inspectCommand(command, 'C:\\work\\repo', 'win32').decision;
  assert.equal(inspect('& "C:\\Program Files\\Git\\bin\\git.exe" push --force origin feature'), 'deny');
  assert.equal(inspect('& "C:\\Program Files\\Git\\bin\\git.exe" push origin --delete "refs/heads/feature/한글"'), 'allow');
  assert.equal(inspect('git push origin --delete refs/heads/main'), 'deny');
  assert.equal(inspect('git push origin :refs/heads/Main'), 'deny');
  assert.equal(inspect('git push origin :refs/heads/fix/bug'), 'allow');
  assert.equal(inspect('git push origin --delete refs/heads/prod'), 'deny');
  assert.equal(inspect('git push origin :refs/heads/Develop'), 'deny');
  assert.equal(inspect('git push origin --delete refs/heads/MASTER'), 'deny');
  assert.equal(inspect('git branch -D cleanup fix/bug release/v1'), 'allow');
  assert.equal(inspect('git branch -D main fix/bug release/v1'), 'deny');
  assert.equal(inspect('git branch -d Main'), 'deny');
  assert.equal(inspect('git branch -D Develop'), 'deny');
  assert.equal(inspect('git branch -d feature Prod'), 'deny');
  assert.equal(inspect('git branch -D %BRANCH%'), 'deny');
  assert.equal(inspect('git branch -D $env:BRANCH'), 'deny');
  assert.equal(inspect('git -C "C:\\work\\repo" branch -D feature/topic'), 'allow');
  assert.equal(inspect('git -C "C:\\work\\repo" branch -D develop'), 'deny');
  assert.equal(inspect('Remove-Item -LiteralPath C:\\work\\repo -Recurse -Force'), 'deny');
  assert.equal(inspect('Remove-Item -Recurse -Force .\\tmp'), 'deny');
  assert.equal(inspect('rmdir /s /q C:\\'), 'deny');
  assert.equal(inspect('Remove-Item -LiteralPath .\\tmp\\result.txt'), 'allow');
});

test('로컬 브랜치나 태그에 커밋이 보존된 깨끗한 비보호 연결 워크트리만 제거를 허용한다', (t) => {
  const fixture = mkdtempSync(path.join(realpathSync(tmpdir()), 'command-guard-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const repo = path.join(fixture, 'repo');
  const otherRepo = path.join(fixture, 'other-repo');
  const linked = path.join(fixture, 'linked worktree');
  const mainWorktree = path.join(fixture, 'main-worktree');
  const fixWorktree = path.join(fixture, 'fix-worktree');
  const submodWorktree = path.join(fixture, 'submod-worktree');
  const protectedWorktree = path.join(fixture, 'wt-develop');
  const detached = path.join(fixture, 'detached');
  const plain = path.join(fixture, 'plain');
  const git = (cwd, ...args) => {
    const result = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=.',
      '-c', 'user.name=Guard Test', '-c', 'user.email=guard@example.invalid', ...args], { cwd, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trimEnd();
  };
  const inspect = (command, dir = repo) => inspectCommand(command, dir).decision;
  const remove = target => 'git worktree remove -- "' + target.replaceAll(path.sep, '/') + '"';
  const forceRemove = target => 'git worktree remove --force -- "' + target.replaceAll(path.sep, '/') + '"';
  git(fixture, 'init', '-b', 'trunk', repo);
  writeFileSync(path.join(repo, '.gitignore'), 'ignored.txt\nnode_modules/\n/build/\ndist/\n.next/\n.env*\nlocal.properties\n');
  mkdirSync(path.join(repo, 'src', 'build'), { recursive: true });
  writeFileSync(path.join(repo, 'src', 'build', 'README.md'), 'tracked');
  git(repo, 'add', '.gitignore', 'src/build/README.md');
  git(repo, 'commit', '-m', 'base');
  git(fixture, 'init', '-b', 'main', otherRepo);
  git(otherRepo, 'commit', '--allow-empty', '-m', 'other');

  git(repo, 'worktree', 'add', '-b', 'feature/linked', linked);
  writeFileSync(path.join(linked, 'tracked.txt'), 'feature\n');
  git(linked, 'add', 'tracked.txt');
  git(linked, 'commit', '-m', 'feature');
  assert.equal(inspect(remove(linked)), 'allow');
  const cleanup = remove(linked) + ' && git branch -d -- feature/linked';
  git(repo, 'update-ref', 'refs/remotes/origin/feature/linked', 'feature/linked');
  assert.equal(inspect(cleanup), 'deny');
  git(repo, 'tag', 'linked-preserved', 'feature/linked');
  assert.equal(inspect(cleanup), 'allow');
  assert.equal(inspect('git -C . worktree remove "../linked worktree" && git -C . branch --delete feature/linked'), 'allow');
  for (const tail of ['branch -D feature/linked', 'branch -d main', 'branch -d other', 'branch -d "$BRANCH"',
    'branch -d feature/linked extra', '-C ../other branch -d feature/linked', 'branch -d feature/linked && git status']) {
    assert.equal(inspect(remove(linked) + ' && git ' + tail), 'deny', tail);
  }
  assert.equal(inspect(forceRemove(linked) + ' && git branch -d feature/linked'), 'deny');
  for (const folder of ['node_modules/pkg', 'build', 'dist', 'packages/ui/.next']) {
    const dir = path.join(linked, folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'output.js'), 'generated');
    assert.equal(inspect(remove(linked)), 'allow', folder);
    assert.equal(inspect(cleanup), 'allow', folder);
    assert.equal(inspect(forceRemove(linked)), 'deny', folder);
    for (const name of ['.env.local', '.npmrc', 'private.key', '.envrc', 'auth.p8', 'local.properties']) {
      writeFileSync(path.join(dir, name), 'local');
      assert.equal(inspect(cleanup), 'deny', name);
      rmSync(path.join(dir, name));
    }
  }
  writeFileSync(path.join(linked, '.env'), 'local');
  assert.equal(inspect(cleanup), 'deny');
  rmSync(path.join(linked, '.env'));
  const settings = path.join(linked, 'src', 'build', 'local.properties');
  writeFileSync(settings, 'local');
  assert.equal(inspect(cleanup), 'deny');
  rmSync(settings);
  for (const folder of ['node_modules', 'dist', 'build', 'packages']) {
    rmSync(path.join(linked, folder), { recursive: true });
  }
  assert.equal(inspect(forceRemove(linked)), 'allow');
  assert.equal(inspect('git worktree remove -f "' + linked.replaceAll(path.sep, '/') + '"'), 'allow');
  assert.equal(inspect(remove('../linked worktree')), 'allow');
  assert.equal(inspect('git -C . worktree remove -- "' + linked.replaceAll(path.sep, '/') + '"'), 'allow');
  assert.equal(inspect('git -C "' + repo.replaceAll(path.sep, '/') + '" worktree remove -- "' + linked.replaceAll(path.sep, '/') + '"', fixture), 'allow');
  assert.equal(inspect('git -C repo worktree remove --force -- "../linked worktree"', fixture), 'allow');

  if (process.platform === 'win32') {
    assert.equal(inspect('git worktree remove -- "' + linked + '"'), 'allow');
    assert.equal(inspect('git worktree remove "' + linked + '"'), 'allow');
    assert.equal(inspect('git -C "' + repo + '" worktree remove --force -- "' + linked + '"', fixture), 'allow');
    assert.equal(inspect('git worktree remove -- "..\\linked worktree"'), 'allow');
    assert.equal(inspect('git worktree remove -- "' + linked + '\\"'), 'deny');
    assert.equal(inspect('git worktree remove -- "%TARGET%"'), 'deny');
  }

  git(repo, 'worktree', 'add', '-b', 'main', mainWorktree);
  assert.equal(inspect(remove(mainWorktree)), 'deny');
  assert.equal(inspect(forceRemove(mainWorktree)), 'deny');
  git(repo, 'worktree', 'add', '-b', 'fix/cleanup', fixWorktree);
  assert.equal(inspect(remove(fixWorktree)), 'allow');

  const caseRepo = path.join(fixture, 'case-repo');
  const caseMainWorktree = path.join(fixture, 'wt-Main');
  git(fixture, 'init', '-b', 'trunk', caseRepo);
  git(caseRepo, 'commit', '--allow-empty', '-m', 'base');
  git(caseRepo, 'worktree', 'add', '-b', 'Main', caseMainWorktree);
  assert.equal(inspect(remove(caseMainWorktree), caseRepo), 'deny');
  assert.equal(inspect(forceRemove(caseMainWorktree), caseRepo), 'deny');

  git(repo, 'worktree', 'add', '-b', 'feature/submod', submodWorktree);
  const submodTargetCommit = git(submodWorktree, 'rev-parse', 'HEAD');
  mkdirSync(path.join(submodWorktree, 'submod'));
  git(submodWorktree, 'update-index', '--add', '--cacheinfo', `160000,${submodTargetCommit},submod`);
  git(submodWorktree, 'commit', '-m', 'add gitlink');
  assert.equal(inspect(forceRemove(submodWorktree)), 'deny');
  assert.equal(inspect('git worktree remove -f -- "' + submodWorktree.replaceAll(path.sep, '/') + '"'), 'deny');

  for (const branch of ['develop', 'master', 'test', 'prod']) {
    const branchDir = path.join(fixture, 'wt-' + branch);
    git(repo, 'worktree', 'add', '-b', branch, branchDir);
    assert.equal(inspect(remove(branchDir)), 'deny', branch);
    assert.equal(inspect(forceRemove(branchDir)), 'deny', branch);
  }
  assert.equal(inspect('git -C "' + repo.replaceAll(path.sep, '/') + '" worktree remove -f -- "' + protectedWorktree.replaceAll(path.sep, '/') + '"', fixture), 'deny');

  const codex = clients.codex;
  const command = codex.event(remove(linked));
  command.tool_input.workdir = repo;
  const runWithEnv = env => parseResult(spawnSync(process.execPath, [codex.script], {
    input: JSON.stringify(command), encoding: 'utf8', env,
  }));
  const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_CONFIG(?:_|$)/i.test(name)));
  for (const [name, client] of Object.entries(clients)) {
    const runRegistered = (cmd, useWorkspaceOnly = false) => {
      const payload = client.event(cmd);
      if (name === 'codex') {
        payload.tool_input.workdir = repo;
      } else if (useWorkspaceOnly) {
        delete payload.toolCall.args.Cwd;
        payload.workspacePaths = [repo];
      } else {
        payload.toolCall.args.Cwd = repo;
      }
      return parseResult(spawnSync(process.execPath, [client.script], {
        input: JSON.stringify(payload), encoding: 'utf8', env: baseEnv,
      }));
    };
    assert.equal(client.decision(runRegistered(remove(linked))), 'allow', name);
    assert.equal(client.decision(runRegistered(forceRemove(linked))), 'allow', name);
    assert.equal(client.decision(runRegistered(remove(mainWorktree))), 'deny', name);
    assert.equal(client.decision(runRegistered(forceRemove(mainWorktree))), 'deny', name);
    assert.equal(client.decision(runRegistered(remove(protectedWorktree))), 'deny', name);
    assert.equal(client.decision(runRegistered(forceRemove(protectedWorktree))), 'deny', name);
    if (name === 'antigravity') {
      assert.equal(client.decision(runRegistered(remove(linked), true)), 'allow');
      assert.equal(client.decision(runRegistered(remove(mainWorktree), true)), 'deny');
      assert.equal(client.decision(runRegistered(remove(protectedWorktree), true)), 'deny');
    }
  }
  const transportEnv = { ...baseEnv, GIT_CONFIG_COUNT: '10' };
  let slot = 0;
  for (const host of ['chatgpt.com', 'chatgpt-staging.com']) {
    const url = 'https://' + host + '/backend-api/codex/sites/git/';
    for (const [key, value] of [
      ['credential.' + url + '.helper', ''], ['credential.' + url + '.helper', 'example'],
      ['credential.' + url + '.useHttpPath', 'true'], ['http.' + url + '.followRedirects', 'false'],
      ['http.' + url + '.proactiveAuth', 'basic'],
    ]) {
      transportEnv['GIT_CONFIG_KEY_' + slot] = key;
      transportEnv['GIT_CONFIG_VALUE_' + slot++] = value;
    }
  }
  assert.equal(codex.decision(runWithEnv(transportEnv)), 'allow');
  for (const override of [
    { GIT_DIR: path.join(repo, '.git') }, { GIT_CONFIG_PARAMETERS: '' }, { GIT_CONFIG_GLOBAL: '' },
    { GIT_CONFIG_KEY_0: 'core.worktree' }, { GIT_CONFIG_KEY_0: 'credential.helper' },
    { GIT_CONFIG_KEY_0: 'http.https://example.invalid/.followRedirects' },
    { GIT_CONFIG_COUNT: '9' }, { GIT_CONFIG_COUNT: '1e1' }, { GIT_CONFIG_COUNT: undefined },
    { GIT_CONFIG_KEY_0: undefined }, { GIT_CONFIG_VALUE_1: undefined }, { GIT_CONFIG_KEY_10: 'unused' },
  ]) {
    const denied = runWithEnv({ ...transportEnv, ...override });
    assert.equal(codex.decision(denied), 'deny');
    assert.match(codex.reason(denied), /Git 환경 설정/);
  }

  mkdirSync(plain);
  for (const badCommand of [remove(repo), remove(plain), remove('$TARGET'), remove('linked worktree'),
    remove(linked) + ' && git status',
    'git -C "' + plain.replaceAll(path.sep, '/') + '" worktree remove -- "' + linked.replaceAll(path.sep, '/') + '"',
    'git -C "' + otherRepo.replaceAll(path.sep, '/') + '" worktree remove -- "' + linked.replaceAll(path.sep, '/') + '"',
    'git -C "' + linked.replaceAll(path.sep, '/') + '" worktree remove .',
    'git -C "$REPO" worktree remove -- "' + linked.replaceAll(path.sep, '/') + '"',
    'rm -rf "' + linked + '"']) {
    assert.equal(inspect(badCommand), 'deny', badCommand);
  }
  if (process.platform === 'win32') {
    assert.equal(inspect('Remove-Item -LiteralPath "' + linked + '" -Recurse'), 'deny');
  }

  git(repo, 'worktree', 'lock', linked);
  assert.equal(inspect(remove(linked)), 'deny');
  assert.equal(inspect(forceRemove(linked)), 'deny');
  git(repo, 'worktree', 'unlock', linked);
  for (const file of ['ignored.txt', 'untracked.txt', 'tracked.txt']) {
    const name = path.join(linked, file);
    writeFileSync(name, 'uncommitted\n');
    assert.equal(inspect(remove(linked)), 'deny', file);
    assert.equal(inspect(cleanup), 'deny', file);
    assert.equal(inspect(forceRemove(linked)), 'deny', file);
    assert.match(codex.reason(runWithEnv(transportEnv)), /커밋하지 않은 변경/, file);
    if (file === 'tracked.txt') git(linked, 'restore', file);
    else rmSync(name);
  }

  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    git(linked, 'update-index', '--' + flag, 'tracked.txt');
    writeFileSync(path.join(linked, 'tracked.txt'), 'hidden change\n');
    assert.equal(inspect(remove(linked)), 'deny', flag);
    assert.equal(inspect(forceRemove(linked)), 'deny', flag);
    git(linked, 'update-index', '--no-' + flag, 'tracked.txt');
    git(linked, 'restore', 'tracked.txt');
  }

  git(linked, 'bisect', 'start');
  assert.equal(inspect(remove(linked)), 'deny');
  assert.equal(inspect(forceRemove(linked)), 'deny');
  git(linked, 'bisect', 'reset');

  git(repo, 'worktree', 'add', '--detach', detached, 'HEAD');
  assert.equal(inspect(remove(detached) + ' && git branch -d feature/linked'), 'deny');
  assert.equal(inspect(remove(detached)), 'allow');
  assert.equal(inspect(forceRemove(detached)), 'allow');
  git(detached, 'commit', '--allow-empty', '-m', 'detached only');
  const unique = git(detached, 'rev-parse', 'HEAD');
  assert.equal(inspect(remove(detached)), 'deny');
  assert.equal(inspect(forceRemove(detached)), 'deny');
  git(repo, 'update-ref', 'refs/remotes/origin/temporary', unique);
  assert.equal(inspect(remove(detached)), 'deny');
  git(detached, 'switch', '--detach', 'main');
  assert.equal(inspect(remove(detached)), 'deny');
  git(repo, 'tag', '-a', 'archive/detached', '-m', 'Preserve detached work', unique);
  assert.equal(inspect(remove(detached)), 'allow');
  git(detached, 'update-ref', 'refs/worktree/temporary', unique);
  assert.equal(inspect(remove(detached)), 'deny');
  assert.equal(inspect(forceRemove(detached)), 'deny');
  git(detached, 'update-ref', '-d', 'refs/worktree/temporary');
  assert.equal(inspect(remove(linked)), 'allow');
  git(repo, 'worktree', 'remove', '--', linked);
  assert.equal(existsSync(linked), false);
  assert.equal(git(repo, 'branch', '--list', 'feature/linked'), '  feature/linked');
  mkdirSync(path.join(fixWorktree, 'node_modules'));
  writeFileSync(path.join(fixWorktree, 'node_modules', 'generated'), 'test');
  assert.equal(inspect(remove(fixWorktree) + ' && git branch -d -- fix/cleanup'), 'allow');
  git(repo, 'worktree', 'remove', '--', fixWorktree);
  git(repo, 'branch', '-d', '--', 'fix/cleanup');
  assert.equal(existsSync(fixWorktree), false);
  assert.equal(git(repo, 'branch', '--list', 'fix/cleanup'), '');
});

const clients = {
  codex: {
    script: fileURLToPath(new URL('./codex/codex-command-guard.mjs', import.meta.url)),
    event: command => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }),
    config: result => result.hooks.PreToolUse[0],
    matcher: '^Bash$',
    decision: result => result.hookSpecificOutput?.permissionDecision ?? 'allow',
    reason: result => result.hookSpecificOutput?.permissionDecisionReason,
  },
  antigravity: {
    script: fileURLToPath(new URL('./gemini/gemini-command-guard.mjs', import.meta.url)),
    event: CommandLine => ({ toolCall: { name: 'run_command', args: { CommandLine, Cwd: cwd } } }),
    config: result => result['ai-setting-command-guard'].PreToolUse[0],
    matcher: '^run_command$',
    decision: result => result.decision,
    reason: result => result.reason,
  },
};

test('Antigravity 명령에 Cwd가 없으면 워크스페이스 또는 실행 위치를 사용한다', () => {
  const client = clients.antigravity;
  for (const workspacePaths of [[cwd], []]) {
    const run = CommandLine => parseResult(spawnSync(process.execPath, [client.script], {
      input: JSON.stringify({ workspacePaths, toolCall: { name: 'run_command', args: { CommandLine } } }),
      encoding: 'utf8',
    }));
    assert.deepEqual(run('git --version'), { decision: 'allow' });
    assert.deepEqual(run('git -C /dev/null push --force'), inspectCommand('git -C /dev/null push --force', cwd));
    assert.equal(run('rm -rf ./tmp').decision, 'deny');
  }
});

function parseResult(run) {
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  return JSON.parse(run.stdout);
}

for (const [name, client] of Object.entries(clients)) {
  test(name + '의 허용·차단 응답과 입력 오류', () => {
    const run = input => parseResult(spawnSync(process.execPath, [client.script], { input, encoding: 'utf8' }));
    assert.equal(client.decision(run(JSON.stringify(client.event('git status')))), 'allow');
    assert.equal(client.decision(run(JSON.stringify(client.event('git branch -D feature')))), 'allow');
    assert.equal(client.decision(run(JSON.stringify(client.event('git branch -d main')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git branch -D Main')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git branch -D develop')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git branch -D feature master')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin --delete refs/heads/main')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin :refs/heads/main')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin :refs/heads/Main')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin HEAD:main')))), 'allow');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin --delete refs/heads/release/topic')))), 'allow');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin :refs/heads/feature/topic')))), 'allow');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin :refs/heads/test')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git push origin :refs/heads/Develop')))), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event('git checkout .')))), 'deny');
    const denied = run(JSON.stringify(client.event('git push -f https://example.invalid/PRIVATE feature')));
    assert.equal(client.decision(denied), 'deny');
    assert.doesNotMatch(JSON.stringify(denied), /PRIVATE|example\.invalid/);
    const command = 'git push --force-with-lease origin feature';
    const leaseDenied = run(JSON.stringify(client.event(command)));
    assert.equal(client.decision(leaseDenied), 'deny');
    assert.equal(client.reason(leaseDenied), inspectCommand(command, cwd).reason);
    assert.equal(client.decision(run('{"invalid":')), 'deny');
    assert.equal(client.decision(run(JSON.stringify(client.event(undefined)))), 'deny');
  });

  test(name + '의 복사 설치, --print-config 등록과 실행', (t) => {
    const installation = mkdtempSync(path.join(tmpdir(), "guard copy's "));
    t.after(() => rmSync(installation, { recursive: true, force: true }));
    const clientDir = path.basename(path.dirname(client.script));
    mkdirSync(path.join(installation, clientDir));
    const entry = path.join(installation, clientDir, path.basename(client.script));
    copyFileSync(client.script, entry);
    for (const file of ['command-guard.mjs', 'hook-cli.mjs', 'shell-commands.mjs']) {
      copyFileSync(new URL('./' + file, import.meta.url), path.join(installation, file));
    }
    copyFileSync(new URL('../run-node.sh', import.meta.url), path.join(installation, 'run-node.sh'));
    const config = client.config(parseResult(spawnSync(process.execPath, [
      entry, '--print-config',
    ], { encoding: 'utf8' })));
    assert.equal(config.matcher, client.matcher);
    assert.equal(config.hooks[0].type, 'command');
    assert.equal(config.hooks[0].timeout, 5);
    if (process.platform === 'win32') return; // Antigravity의 실행기는 실제 호스트에서 확인한다.
    const result = parseResult(spawnSync('/bin/sh', ['-c', config.hooks[0].command], {
      input: JSON.stringify(client.event('git clean -fdx')),
      encoding: 'utf8',
    }));
    assert.equal(client.decision(result), 'deny');
  });
}
