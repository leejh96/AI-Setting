import { Buffer } from 'node:buffer';
import { readFileSync, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { getPromptScanWarning } from '../secret-checker.mjs';

function respondPreInvocation(injectSteps = []) {
  process.stdout.write(`${JSON.stringify({ injectSteps })}\n`);
}

function printConfig() {
  const quote = process.platform === 'win32'
    ? (value) => `'${value.replaceAll('\\', '/').replace(/['\u2018-\u201b]/g, (char) => char + char)}'`
    : (value) => `'${value.replaceAll("'", "'\\''")}'`;
  const scriptPath = fileURLToPath(import.meta.url);
  const invocation = `${quote(process.execPath)} ${quote(scriptPath)}`;
  let command;
  if (process.platform === 'win32') {
    const gitleaksBin = process.env.AI_SETTING_GITLEAKS_BIN;
    const paths = [process.execPath, scriptPath].map(value => value.replaceAll('\\', '/'));
    const direct = !gitleaksBin && paths.every(value => /^[a-z]:\//i.test(value) && !/[^\w:./-]/.test(value));
    const prefix = gitleaksBin ? `$env:AI_SETTING_GITLEAKS_BIN = ${quote(gitleaksBin)}; ` : '';
    command = direct ? paths.join(' ')
      : `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(`${prefix}& ${invocation}`, 'utf16le').toString('base64')}`;
  } else {
    const gitleaksBin = process.env.AI_SETTING_GITLEAKS_BIN || '/opt/homebrew/bin/gitleaks';
    command = `AI_SETTING_GITLEAKS_BIN=${quote(gitleaksBin)} ${invocation}`;
  }

  process.stdout.write(`${JSON.stringify({
    'ai-setting-secret-checker': {
      enabled: true,
      PreInvocation: [
        {
          type: 'command',
          command,
          timeout: 45,
        },
      ],
    },
  }, null, 2)}\n`);
}

function latestUserInput(path) {
  const descriptor = openSync(path, 'r');
  try {
    let position = fstatSync(descriptor).size;
    let pending = [];
    let reusable;
    while (position > 0) {
      const length = Math.min(position, 64 * 1024);
      position -= length;
      const chunk = reusable?.length === length ? reusable : Buffer.allocUnsafe(length);
      if (readSync(descriptor, chunk, 0, length, position) !== length) throw new Error('Transcript changed');
      let end = chunk.length;
      for (let index = chunk.lastIndexOf(10); index >= 0; index = index === 0 ? -1 : chunk.lastIndexOf(10, index - 1)) {
        const segment = chunk.subarray(index + 1, end);
        const line = (pending.length ? Buffer.concat([segment, ...pending.reverse()]) : segment).toString('utf8').trim();
        pending = [];
        end = index;
        if (!line) continue;
        const entry = JSON.parse(line);
        if (entry.type === 'USER_INPUT' && typeof entry.content === 'string') return entry.content;
      }
      if (position > 0 && end < chunk.length) {
        pending.push(Buffer.from(chunk.subarray(0, end)));
        reusable = chunk;
      } else {
        pending.push(chunk.subarray(0, end));
        reusable = undefined;
      }
    }
    const line = Buffer.concat(pending.reverse()).toString('utf8').trim();
    if (line) {
      const entry = JSON.parse(line);
      if (entry.type === 'USER_INPUT' && typeof entry.content === 'string') return entry.content;
    }
    return null;
  } finally {
    closeSync(descriptor);
  }
}

function runHook() {
  let event;
  try {
    event = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    respondPreInvocation([]);
    return;
  }

  const { invocationNum, lastUserInput, transcriptPath } = event ?? {};
  if (typeof invocationNum !== 'number' && typeof lastUserInput !== 'string' && !transcriptPath) {
    process.stdout.write('{}\n');
    return;
  }
  // Antigravity restarts the invocation sequence at zero for each submitted input.
  if (invocationNum > 0) {
    respondPreInvocation();
    return;
  }

  let input = typeof lastUserInput === 'string' ? lastUserInput : null;
  if (input === null && transcriptPath) {
    try {
      input = latestUserInput(transcriptPath);
    } catch {
      // Without a readable prompt, report a scan failure rather than a clean result.
    }
  }

  const warning = input === null
    ? '사용자 입력을 읽을 수 없어 시크릿 검사를 완료하지 못했습니다.'
    : getPromptScanWarning(input);
  respondPreInvocation(warning ? [{
    ephemeralMessage: `[보안 경고] ${warning} 입력에 포함될 수 있는 비밀값을 코드, 도구 호출 인자, 터미널 명령, 파일 저장 등에 절대 사용하거나 출력하지 마시고, 사용자에게 위 사유를 알리고 작업을 즉시 중단하세요. 이 경고는 모델 전송을 차단하지 않습니다.`,
  }] : []);
}

try {
  if (process.argv.length === 3 && process.argv[2] === '--print-config') {
    printConfig();
  } else if (process.argv.length === 2) {
    runHook();
  } else {
    respondPreInvocation([]);
  }
} catch {
  respondPreInvocation([]);
}
