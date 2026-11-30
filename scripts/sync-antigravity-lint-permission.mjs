import console from 'node:console';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { syncAntigravityFolderPermission } from './antigravity-permission.mjs';
import { isMainModule } from './install-file.mjs';

export function syncAntigravityLintPermission(home = homedir()) {
  const gemini = resolve(home, '.gemini');
  const folder = join(gemini, 'config', 'skills', 'code-review-workflow', 'scripts', 'lint');
  return syncAntigravityFolderPermission(gemini, folder, 'read_file', 'lint-permission', {
    previousFolder: join(gemini, 'lints'),
  });
}

if (import.meta.main ?? isMainModule(new URL(import.meta.url))) {
  const args = process.argv.slice(2);
  try {
    if (args.length) {
      console.log('사용법: node scripts/sync-antigravity-lint-permission.mjs');
      if (args.length !== 1 || args[0] !== '--help') process.exitCode = 2;
    } else {
      for (const result of syncAntigravityLintPermission()) {
        const status = result.added ? '읽기 권한 갱신' : '기존 읽기 권한 확인';
        console.log(`${status} (${result.path})`);
        if (result.backup) console.log(`변경 전 설정 백업 (${result.backup})`);
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
