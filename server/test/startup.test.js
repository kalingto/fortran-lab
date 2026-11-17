// Server start-up with settings as docker compose passes them (no Docker needed).
import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';

const SERVER = new URL('../src/index.js', import.meta.url).pathname;

/** Start the server with extra env; resolves when it listens, exits, or times out. */
function start(env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SERVER], {
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(30000 + Math.floor(Math.random() * 20000)), DOCKER_HOST: 'unix:///nonexistent.sock', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const done = (result) => { clearTimeout(timer); child.kill('SIGKILL'); resolve({ ...result, out }); };
    const timer = setTimeout(() => done({ listening: false, exitCode: null }), 8000);
    child.stdout.on('data', (c) => { out += c; if (/listening on/.test(out)) done({ listening: true, exitCode: null }); });
    child.stderr.on('data', (c) => { out += c; });
    child.on('exit', (code) => done({ listening: false, exitCode: code }));
  });
}

describe('server start-up', () => {
  it('treats empty settings as unset (docker compose passes TRUST_PROXY="" etc.)', async () => {
    const r = await start({ TRUST_PROXY: '', RUNS_PER_MINUTE: '', AI_CONVERSIONS_PER_HOUR: '', OLLAMA_MODEL: '', BEDROCK_MODEL_ID: '', AWS_REGION: '', CONVERTER_PROVIDER: '' });
    expect(r.out).not.toMatch(/invalid IP address|TypeError|RangeError/);
    expect(r.listening).toBe(true);
  }, 15000);

  it('accepts a real TRUST_PROXY value', async () => {
    expect((await start({ TRUST_PROXY: '1' })).listening).toBe(true);
  }, 15000);

  it.each(['abc', '0', '-5'])('refuses RUNS_PER_MINUTE=%s with a clear message and exit code 2', async (value) => {
    const r = await start({ RUNS_PER_MINUTE: value });
    expect(r.exitCode).toBe(2);
    expect(r.out).toContain(`Invalid RUNS_PER_MINUTE="${value}": must be a positive number`);
  }, 15000);
});
