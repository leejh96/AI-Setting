import console from 'node:console';
import { linkSync, lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { syncAntigravityFolderPermission } from './antigravity-permission.mjs';
import { syncCodexDirectoryPermission } from './codex-directory-permission.mjs';
import { ensureInstallDirectory, isMainModule, readInstallFile, replaceInstallFile, sameInstallPath } from './install-file.mjs';

const source = new URL('../skills/compare-before-after/SKILL.md', import.meta.url);

function hasArtifactLink(previous, current, entry) {
  const target = join(current, entry.name);
  if (entry.isSymbolicLink()) {
    return Boolean(lstatSync(target, { throwIfNoEntry: false })) && sameInstallPath(join(previous, entry.name), target);
  }
  if (!entry.isFile()) return false;
  const old = lstatSync(join(previous, entry.name), { bigint: true });
  const next = lstatSync(target, { bigint: true, throwIfNoEntry: false });
  return next?.isFile() && old.dev === next.dev && old.ino === next.ino;
}

function migrateArtifacts(previous, current) {
  const old = lstatSync(previous, { throwIfNoEntry: false });
  if (!old) {
    ensureInstallDirectory(current);
    return;
  }
  if (old.isDirectory() && lstatSync(current, { throwIfNoEntry: false })) {
    ensureInstallDirectory(current);
    if (readdirSync(previous, { withFileTypes: true }).every(entry => hasArtifactLink(previous, current, entry))) return;
    throw new Error(`비교 자료가 두 경로에 있습니다 (${previous}, ${current}).`);
  }

  // Keep the former writable root a physical directory for already-open Codex sessions.
  const linkedRoot = old.isSymbolicLink() && sameInstallPath(previous, current);
  if (!old.isDirectory() && !linkedRoot) throw new Error(`이전 비교 자료 경로를 확인하세요 (${previous}).`);
  const staging = mkdtempSync(previous + '.migrate-');
  const links = join(staging, 'links');
  const original = linkedRoot ? join(staging, 'old-link') : current;
  try {
    ensureInstallDirectory(links);
    for (const entry of readdirSync(previous, { withFileTypes: true })) {
      const source = join(previous, entry.name);
      const destination = join(links, entry.name);
      if (statSync(source).isDirectory()) {
        symlinkSync(join(current, entry.name), destination, process.platform === 'win32' ? 'junction' : 'dir');
      } else if (entry.isFile()) {
        linkSync(source, destination);
      } else {
        throw new Error(`이전 비교 자료 항목을 확인하세요 (${source}).`);
      }
    }
    renameSync(previous, original);
    try {
      renameSync(links, previous);
    } catch (error) {
      renameSync(original, previous);
      throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export async function* syncCompareBeforeAfter(tool, {
  home = homedir(),
  codex = process.env.CODEX_HOME || join(home, '.codex'),
  codexPermission = syncCodexDirectoryPermission,
} = {}) {
  const gemini = resolve(home, '.gemini');
  const base = tool === 'codex' ? resolve(codex) : join(gemini, 'config');
  const installation = join(base, 'skills', 'compare-before-after');
  const artifacts = join(installation, 'artifacts');
  const previous = join(base, 'skills', 'compare-changes', 'artifacts');
  ensureInstallDirectory(installation);
  migrateArtifacts(previous, artifacts);

  const path = join(installation, 'SKILL.md');
  const contents = readFileSync(source);
  const original = readInstallFile(path);
  const copied = !original?.equals(contents);
  const backup = copied ? replaceInstallFile(path, original, contents, 'compare-before-after', join(base, 'ai-setting-backups')) : undefined;
  yield { path, added: copied, backup };

  if (tool === 'codex') {
    yield await codexPermission(join(base, 'config.toml'), artifacts, 'compare-before-after-permission', undefined, { previousDirectory: previous });
  } else {
    yield* syncAntigravityFolderPermission(gemini, artifacts, 'write_file', 'compare-before-after-permission', { previousFolder: previous });
  }
}

async function main(args) {
  const tools = ['codex', 'antigravity'];
  if (args.length > 1 || (args.length === 1 && !tools.includes(args[0]))) {
    throw new Error('사용법: node scripts/sync-compare-before-after.mjs [codex|antigravity]');
  }
  for (const tool of args.length ? args : tools) {
    try {
      for await (const result of syncCompareBeforeAfter(tool)) {
        console.log(`${tool} ${result.added ? '갱신' : '기존 항목 확인'} (${result.path})`);
        if (result.backup) console.log(`변경 전 백업 (${result.backup})`);
      }
    } catch (error) {
      console.error(`${tool}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.main ?? isMainModule(new URL(import.meta.url))) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
