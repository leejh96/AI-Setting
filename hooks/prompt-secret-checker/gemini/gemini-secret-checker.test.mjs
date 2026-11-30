import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const parent = resolve(tmpdir());
const root = mkdtempSync(join(parent, 'prompt-secret-test-'));
const script = fileURLToPath(new URL('./gemini-secret-checker.mjs', import.meta.url));
after(() => {
  assert.ok(resolve(root).startsWith(parent + sep));
  rmSync(root, { recursive: true, force: true });
});
const preload = join(root, 'scanner.mjs');
writeFileSync(preload, `import cp from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
const open = fs.openSync, read = fs.readSync, readFile = fs.readFileSync, close = fs.closeSync;
let transcriptDescriptor;
fs.openSync = (path, ...args) => { const fd = open(path, ...args); if (path === process.env.TRANSCRIPT) transcriptDescriptor = fd; return fd; };
fs.readFileSync = (path, ...args) => { if (path === process.env.TRANSCRIPT) throw Error('Unexpected whole transcript read'); return readFile(path, ...args); };
fs.readSync = (fd, ...args) => { if (fd === transcriptDescriptor && process.env.TRANSCRIPT_SHORT_READ === '1') args[2] = Math.max(0, args[2] - 1); const size = read(fd, ...args); if (fd === transcriptDescriptor) fs.appendFileSync(process.env.SCAN_TRACE, JSON.stringify({ read: size }) + '\\n'); return size; };
fs.closeSync = fd => { const result = close(fd); if (fd === transcriptDescriptor) { transcriptDescriptor = undefined; fs.appendFileSync(process.env.SCAN_TRACE, JSON.stringify({ closed: true }) + '\\n'); } return result; };
const spawn = cp.spawnSync;
cp.spawnSync = (program, args, options) => {
  if (program !== 'fixture-scanner') return spawn(program, args, options);
  fs.appendFileSync(process.env.SCAN_TRACE, JSON.stringify({ hash: createHash('sha256').update(options.input).digest('hex') }) + '\\n');
  return { status: Number(process.env.SCAN_STATUS || (options.input.includes('fixture-secret') ? 42 : 0)) };
};
syncBuiltinESMExports();`);

function run(transcript, overrides = {}, event = {}) {
  const directory = mkdtempSync(join(root, 'fixture-'));
  const transcriptPath = join(directory, 'transcript.jsonl');
  const trace = join(directory, 'trace.log');
  if (transcript !== undefined) writeFileSync(transcriptPath, transcript);
  writeFileSync(trace, '');
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, script], {
    input: JSON.stringify({ invocationNum: 0, transcriptPath, ...event }), encoding: 'utf8', windowsHide: true, timeout: 5000,
    env: { ...process.env, AI_SETTING_GITLEAKS_BIN: 'fixture-scanner', TRANSCRIPT: transcriptPath,
      SCAN_TRACE: trace, ...overrides },
  });
  assert.equal(result.status, 0, result.stderr);
  return { output: JSON.parse(result.stdout), trace: readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) };
}
const user = (content) => JSON.stringify({ type: 'USER_INPUT', content });
const hash = (content) => createHash('sha256').update(content).digest('hex');

test('첫 호출은 이벤트 입력을 우선 검사하고 이후 호출에서는 검사하지 않는다', () => {
  const lastUserInput = 'same clean input';
  const first = run(undefined, {}, { invocationNum: 0, lastUserInput });
  assert.deepEqual(first.output, { injectSteps: [] });
  assert.deepEqual(first.trace, [{ hash: hash(lastUserInput) }]);
  for (const invocationNum of [1, 2]) {
    const later = run(user(lastUserInput), {}, { invocationNum, lastUserInput });
    assert.deepEqual(later.output, { injectSteps: [] });
    assert.deepEqual(later.trace, []);
  }
  const repeat = run(user('stale transcript input'), {}, { invocationNum: 0, lastUserInput });
  assert.deepEqual(repeat.trace, [{ hash: hash(lastUserInput) }]);
});

test('이벤트의 빈 입력도 기록 대신 사용하며 입력을 구할 수 없으면 경고한다', () => {
  const empty = run(user('fixture-secret stale'), {}, { lastUserInput: '' });
  assert.deepEqual(empty.output, { injectSteps: [] });
  assert.deepEqual(empty.trace, [{ hash: hash('') }]);
  const missing = run(undefined);
  assert.match(missing.output.injectSteps[0].systemMessage.systemMessage, /검사를 완료하지 못했습니다/);
  assert.deepEqual(missing.trace, []);
});

test('최신 입력 근처만 읽고 이전 입력을 다시 검사하지 않는다', () => {
  const prefix = JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'a'.repeat(2 * 1024 * 1024) });
  const result = run([user('fixture-secret old input'), prefix, user('clean latest'), '{}', ''].join('\n'));
  assert.deepEqual(result.output, { injectSteps: [] });
  assert.deepEqual(result.trace.filter((entry) => entry.hash), [{ hash: hash('clean latest') }]);
  assert.ok(result.trace.reduce((sum, entry) => sum + (entry.read || 0), 0) <= 64 * 1024);
  const longResponse = run([user('clean latest'), prefix].join('\n'));
  assert.deepEqual(longResponse.trace.filter((entry) => entry.hash), [{ hash: hash('clean latest') }]);
});

test('블록 경계를 넘는 UTF-8 입력과 CRLF·빈 줄·마지막 개행 유무를 보존한다', () => {
  const input = '한글😀'.repeat(20000);
  for (const transcript of [user(input), `${user('old')}\r\n \r\n${user(input)}\r\n{}\r\n\r\n`]) {
    const result = run(transcript);
    assert.deepEqual(result.output, { injectSteps: [] });
    assert.deepEqual(result.trace.filter((entry) => entry.hash), [{ hash: hash(input) }]);
  }
  assert.deepEqual(run(user('')).trace.filter((entry) => entry.hash), [{ hash: hash('') }]);
});

test('파일 처음의 UTF-8 사용자 입력도 읽기 크기 경계와 마지막 개행에 관계없이 검사한다', () => {
  const prefix = '처음 입력😀', overhead = Buffer.byteLength(user(prefix));
  for (const size of [1024, 64 * 1024, 64 * 1024 + 1]) {
    const input = prefix + 'a'.repeat(size - overhead);
    const record = user(input);
    assert.equal(Buffer.byteLength(record), size);
    for (const ending of ['', '\n', '\r\n']) {
      const result = run(record + ending);
      assert.deepEqual(result.output, { injectSteps: [] });
      assert.deepEqual(result.trace.filter(entry => entry.hash), [{ hash: hash(input) }]);
      assert.equal(result.trace.filter(entry => entry.closed).length, 1);
    }
  }
});

test('합성 시크릿·검사 오류는 원문 없이 경고하며 최신 입력 이전의 손상 기록은 읽지 않는다', () => {
  for (const overrides of [{}, { SCAN_STATUS: '1' }]) {
    const result = run(`malformed old history\n${user('fixture-secret latest')}`, overrides);
    assert.equal(result.output.injectSteps.length, 1);
    assert.match(result.output.injectSteps[0].systemMessage.systemMessage, /보안 경고/);
    assert.ok(!JSON.stringify(result.output).includes('fixture-secret'));
  }
});

test('완성된 짧은 줄과 여러 청크에 걸친 줄이 섞여도 최신 UTF-8 입력을 선택한다', () => {
  const input = '최근 입력😀';
  const longModel = JSON.stringify({ type: 'PLANNER_RESPONSE', content: '한글😀'.repeat(20000) });
  const shortModel = JSON.stringify({ type: 'PLANNER_RESPONSE', content: '짧은 응답😀' });
  for (const suffix of [shortModel, `${longModel}\r\n \r\n${shortModel}`]) {
    const result = run(`${user('fixture-secret old')}\n${user(input)}\r\n${suffix}\r\n`);
    assert.deepEqual(result.output, { injectSteps: [] });
    assert.deepEqual(result.trace.filter((entry) => entry.hash), [{ hash: hash(input) }]);
  }
});

test('사용자 입력 없음과 손상된 대화 기록은 검사 실패 경고를 반환한다', () => {
  for (const transcript of ['', '{}', 'malformed', 'null', '\n{}\n', '\n\n\n', '{}\n \n', `${user('fixture-secret')}\nmalformed`, `${user('fixture-secret')}\nnull`]) {
    const result = run(transcript);
    assert.match(result.output.injectSteps[0].systemMessage.systemMessage, /검사를 완료하지 못했습니다/);
    assert.equal(result.trace.filter((entry) => entry.hash).length, 0);
  }
});

for (const mode of ['many-short', 'mixed']) {
  test(`여러 읽기 버퍼의 줄 조각을 보존해 최신 입력과 손상 기록을 구분한다: ${mode}`, () => {
    const input = '최근 입력😀'.repeat(20000);
    const short = Array.from({ length: 6000 }, (_, index) => JSON.stringify({ type: 'PLANNER_RESPONSE', content: `${index} 답변😀` }));
    const long = JSON.stringify({ type: 'PLANNER_RESPONSE', content: '한글😀'.repeat(40000) });
    const suffix = (mode === 'mixed' ? [...short, long, ...short] : short).join('\r\n');
    const result = run(`${user('fixture-secret old')}\r\n${user(input)}\r\n${suffix}`);
    assert.deepEqual(result.output, { injectSteps: [] });
    assert.deepEqual(result.trace.filter(entry => entry.hash), [{ hash: hash(input) }]);
    assert.ok(result.trace.filter(entry => entry.read).length > 8);
    assert.equal(result.trace.filter(entry => entry.closed).length, 1);
    const malformed = run(`${user('fixture-secret current')}\r\nmalformed\r\n${suffix}`);
    assert.match(malformed.output.injectSteps[0].systemMessage.systemMessage, /검사를 완료하지 못했습니다/);
    assert.equal(malformed.trace.filter(entry => entry.hash).length, 0);
    assert.equal(malformed.trace.filter(entry => entry.closed).length, 1);
  });
}

test('짧게 읽힌 기록은 검사기에 보내지 않고 파일을 닫은 뒤 경고한다', () => {
  const result = run(user('fixture-secret current'), { TRANSCRIPT_SHORT_READ: '1' });
  assert.match(result.output.injectSteps[0].systemMessage.systemMessage, /검사를 완료하지 못했습니다/);
  assert.equal(result.trace.filter(entry => entry.hash).length, 0);
  assert.equal(result.trace.filter(entry => entry.closed).length, 1);
});
