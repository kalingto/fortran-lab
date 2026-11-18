// Runs Python in the fortran-lab-python container (no network, read-only, limits),
// so converted code never executes on the host.
import { spawn } from 'node:child_process';

const FLAGS = ['run', '--rm', '-i', '--pull', 'never', '--network', 'none', '--read-only',
  '--tmpfs', '/work:rw,size=16m,uid=1000,gid=1000', '--memory', '256m', '--memory-swap', '256m',
  '--cpus', '1', '--pids-limit', '64', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '1000:1000'];

/**
 * @param {{ image?: string, timeoutMs?: number, maxOutputBytes?: number, dockerPath?: string }} [opts]
 * @returns {(code: string) => Promise<{ status: 'ok'|'error'|'timeout'|'output_truncated'|'unavailable', exitCode: number|null, stdout: string, stderr: string, elapsedMs: number }>}
 */
export function createPythonSandbox({ image = 'fortran-lab-python:latest', timeoutMs = 30000, maxOutputBytes = 5 * 1024 * 1024, dockerPath = 'docker' } = {}) {
  return (code) => new Promise((resolve) => {
    const started = Date.now();
    const name = `flab-py-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
    const child = spawn(dockerPath, [...FLAGS, '--name', name, '--label', 'fortran-lab.sandbox=1', image], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    let outBytes = 0;
    let err = '';
    let status = null;
    const stop = (why) => { status ??= why; spawn(dockerPath, ['kill', name], { stdio: 'ignore' }).on('error', () => {}); child.kill('SIGKILL'); };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    child.stdout.on('data', (c) => {
      if (outBytes + c.length > maxOutputBytes) { out.push(c.subarray(0, maxOutputBytes - outBytes)); outBytes = maxOutputBytes; stop('output_truncated'); return; }
      out.push(c); outBytes += c.length;
    });
    child.stderr.on('data', (c) => { if (err.length < 20000) err += c; });
    child.stdin.on('error', () => {});
    child.on('error', () => { clearTimeout(timer); resolve({ status: 'unavailable', exitCode: null, stdout: '', stderr: 'Docker CLI not found', elapsedMs: 0 }); });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      if (!status && /No such image|Unable to find image|Cannot connect to the Docker daemon/.test(err)) status = 'unavailable';
      resolve({ status: status ?? (exitCode === 0 ? 'ok' : 'error'), exitCode, stdout: Buffer.concat(out).toString('utf8'), stderr: err, elapsedMs: Date.now() - started });
    });
    child.stdin.end(code);
  });
}
