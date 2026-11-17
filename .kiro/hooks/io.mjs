// Shared I/O for hook scripts: read the event, run commands, keep a small state file.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STATE_FILE = path.join(ROOT, '.kiro/hooks/.state/state.json');

export async function readEvent() {
  let raw = '';
  if (process.stdin.isTTY) return {};
  for await (const chunk of process.stdin) raw += chunk;
  try { return raw.trim() ? JSON.parse(raw) : {}; } catch { return {}; }
}

/** Run a command; never throws. */
export function run(cmd, args, { input, timeout = 60000, cwd = ROOT } = {}) {
  const r = spawnSync(cmd, args, { cwd, input, timeout, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
  return { ok: r.status === 0, status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error };
}

export function git(...args) {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\s+$/, ''); } catch { return ''; }
}

export function dockerImage(image) {
  return run('docker', ['image', 'inspect', '--format', '{{.Id}}', image], { timeout: 8000 }).ok;
}

/** Hook state; failures for files that no longer exist are dropped. */
export function loadState() {
  let state;
  try { state = JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { state = { failures: {} }; }
  state.failures ??= {};
  for (const key of Object.keys(state.failures)) {
    if (key.startsWith('file:') && !existsSync(path.join(ROOT, key.slice(5)))) delete state.failures[key];
  }
  return state;
}

export function saveState(state) {
  mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

export function relPath(p) {
  if (!p) return null;
  const abs = path.resolve(ROOT, p);
  const rel = path.relative(ROOT, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

export function exists(rel) { return existsSync(path.join(ROOT, rel)); }
export function readText(rel) { try { return readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return ''; } }
