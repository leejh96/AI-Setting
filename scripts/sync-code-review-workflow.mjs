import console from 'node:console';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { ensureInstallDirectory, isMainModule, readInstallFile, replaceInstallFile } from './install-file.mjs';
import { syncAntigravityLintPermission } from './sync-antigravity-lint-permission.mjs';

const source = fileURLToPath(new URL('../skills/code-review-workflow/', import.meta.url));
const lint = join('scripts', 'lint');
const files = [
  ...['scope', 'behavior', 'code-quality', 'security', 'compatibility', 'verification', 'lint']
    .map(name => join('references', name + '.md')),
  ...['lint.mjs', 'eslint.config.mjs', 'package.json', 'package-lock.json'].map(name => join(lint, name)),
  'SKILL.md',
];

function syncWorkflow(tool) {
  const home = homedir();
  const base = tool === 'codex' ? resolve(process.env.CODEX_HOME || join(home, '.codex')) : join(home, '.gemini', 'config');
  const installation = join(base, 'skills', 'code-review-workflow');
  for (const directory of [installation, join(installation, 'references'), join(installation, 'scripts'), join(installation, lint)]) {
    ensureInstallDirectory(directory);
  }
  for (const file of files) {
    const target = join(installation, file);
    const installed = readInstallFile(target);
    const contents = readFileSync(join(source, file));
    if (installed?.equals(contents)) continue;
    const backup = replaceInstallFile(target, installed, contents, 'code-review-workflow', join(base, 'ai-setting-backups'));
    if (backup) console.log(`변경 전 스킬 파일 백업 (${backup})`);
  }
  if (tool === 'antigravity') {
    for (const { backup } of syncAntigravityLintPermission(home)) {
      if (backup) console.log(`변경 전 린트 권한 백업 (${backup})`);
    }
  }
  console.log(`${tool} 스킬 동기화 완료 (${installation})`);
  console.log(`린트 의존성 설치 폴더 (${join(installation, lint)})`);
}

if (import.meta.main ?? isMainModule(new URL(import.meta.url))) {
  const [target, ...extra] = process.argv.slice(2);
  if (extra.length || (target !== undefined && !['codex', 'antigravity'].includes(target))) {
    console.error('사용법: node scripts/sync-code-review-workflow.mjs [codex|antigravity]');
    process.exitCode = 2;
  } else {
    for (const tool of target ? [target] : ['codex', 'antigravity']) {
      try { syncWorkflow(tool); }
      catch (error) {
        console.error(`${tool}: ${error.message}`);
        process.exitCode = 1;
      }
    }
  }
}
