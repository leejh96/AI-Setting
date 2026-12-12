import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { accessSync, constants, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const HOOK_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const LEAK_EXIT_CODE = 42;
export const PROMPT_HOOK_TIMEOUT_SECONDS = 600;

function macGitleaks() {
  if (process.platform !== 'darwin') return undefined;
  return ['/opt/homebrew/bin/gitleaks', '/usr/local/bin/gitleaks'].find(path => {
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch {
      return false;
    }
  });
}

export function promptHookCommand(url, antigravity) {
  const script = fileURLToPath(url);
  const scanner = process.env.AI_SETTING_GITLEAKS_BIN;
  if (process.platform !== 'win32') {
    const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
    const runner = fileURLToPath(new URL('../run-node.sh', url));
    const invocation = ['/bin/sh', runner, script].map(quote).join(' ');
    return scanner ? `AI_SETTING_GITLEAKS_BIN=${quote(scanner)} ${invocation}` : invocation;
  }
  const quote = value => "'" + value.replaceAll('\\', '/').replace(/['\u2018-\u201b]/g, char => char + char) + "'";
  const paths = [process.execPath, script].map(value => value.replaceAll('\\', '/'));
  const invocation = `& ${paths.map(quote).join(' ')}`;
  const prefix = scanner ? `$env:AI_SETTING_GITLEAKS_BIN = ${quote(scanner)}; ` : '';
  if (!antigravity) return prefix + invocation;
  if (!scanner && paths.every(value => /^[a-z]:\/[\w./-]+$/i.test(value))) return paths.join(' ');
  const encoded = Buffer.from(prefix + invocation, 'utf16le').toString('base64');
  return `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${encoded}`;
}

export function getPromptScanWarning(prompt) {
  const started = performance.now();
  const result = spawnSync(process.env.AI_SETTING_GITLEAKS_BIN || macGitleaks() || 'gitleaks', [
    'stdin',
    '--config', join(HOOK_DIRECTORY, 'gitleaks.toml'),
    '--gitleaks-ignore-path', join(HOOK_DIRECTORY, '.disabled-gitleaksignore'),
    '--ignore-gitleaks-allow',
    '--exit-code', String(LEAK_EXIT_CODE),
    '--redact=100',
    '--no-banner',
    '--no-color',
  ], {
    cwd: HOOK_DIRECTORY,
    input: prompt,
    encoding: 'utf8',
    stdio: ['pipe', 'ignore', 'ignore'],
    windowsHide: true,
  });

  const elapsed = performance.now();
  if (elapsed >= 1000) {
    console.error(`prompt-secret-checker: beforeScanMs=${Math.round(started)} scanMs=${Math.round(elapsed - started)}`);
  }

  if (result.error || result.signal || result.status === null) {
    return '시크릿 검사를 실행할 수 없습니다. Gitleaks 설치와 실행 경로를 확인하세요.';
  }
  if (result.status === LEAK_EXIT_CODE) {
    return '시크릿 후보가 발견되었습니다. API 키·토큰·개인키 등을 제거한 뒤 다시 요청하세요.';
  }
  if (result.status !== 0) {
    return '시크릿 검사 중 오류가 발생했습니다. Gitleaks 버전과 설정을 확인하세요.';
  }
  return null;
}
