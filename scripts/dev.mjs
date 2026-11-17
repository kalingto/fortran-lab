// Starts the API server (auto-restarts on change) and the Vite dev server together.
//   npm run dev   ->  open http://127.0.0.1:5173
import { spawn } from 'node:child_process';

const procs = [
  { name: 'api ', color: 32, cmd: process.execPath, args: ['--env-file-if-exists=.env', '--watch', 'server/src/index.js'] },
  { name: 'web ', color: 36, cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', '-s', '-w', 'client', 'dev'] },
];

const children = procs.map(({ name, color, cmd, args }) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) out.write(prefix + line + '\n');
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code, signal) => {
    process.stdout.write(`${prefix}exited (${signal ?? code})\n`);
    shutdown(code ?? 1);
  });
  return child;
});

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500).unref();
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
