// Runs Fortran source in a short-lived gfortran Docker container (requirements R2, R8).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { parseTrace } from '@fortran-lab/shared';

export const RUN_MARKER = '__FLAB_RUN__';
export const SANDBOX_LABEL = 'fortran-lab.sandbox';

export const DEFAULTS = Object.freeze({
  image: 'fortran-lab-sandbox:latest',
  dockerPath: 'docker',
  timeoutMs: 10_000,
  maxSourceBytes: 64 * 1024,
  maxStdoutBytes: 5 * 1024 * 1024,
  maxStderrBytes: 64 * 1024,
  memory: '128m',
  cpus: '1',
  pidsLimit: 64,
  maxConcurrent: 4,
  maxQueue: 16,
});

const FORMS = new Set(['free', 'fixed']);

export class RunnerError extends Error {
  /**
   * @param {string} code stable error code, e.g. COMPILE_ERROR, TIMEOUT
   * @param {string} message
   * @param {object} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'RunnerError';
    this.code = code;
    Object.assign(this, details);
  }
}

/** Build the `docker run` argument list. No user input appears in it. */
export function buildDockerArgs({ name, form, image, memory, cpus, pidsLimit }) {
  if (!FORMS.has(form)) throw new RunnerError('BAD_REQUEST', `form must be "free" or "fixed"`);
  return [
    'run', '--rm', '-i',
    '--name', name,
    '--label', `${SANDBOX_LABEL}=1`,
    '--pull', 'never',
    '--network', 'none',
    '--read-only',
    '--tmpfs', '/work:rw,exec,size=16m,uid=1000,gid=1000',
    '--memory', memory, '--memory-swap', memory,
    '--cpus', String(cpus),
    '--pids-limit', String(pidsLimit),
    '--ulimit', 'nofile=64:64',
    '--ulimit', 'core=0',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--user', '1000:1000',
    image, form,
  ];
}

const GFORTRAN_LOCATION = /^\/work\/main\.f(?:90)?:(\d+):(\d+):\s*$/;
const GFORTRAN_SEVERITY = /^(Error|Warning|Fatal Error):\s*(.*)$/;

/**
 * Turn gfortran stderr into structured messages.
 * @returns {{line:number, column:number, severity:string, text:string}[]}
 */
export function parseCompilerMessages(stderr) {
  const lines = String(stderr).split(/\r?\n/);
  const messages = [];
  let loc = null;
  for (const line of lines) {
    const m = GFORTRAN_LOCATION.exec(line);
    if (m) { loc = { line: Number(m[1]), column: Number(m[2]) }; continue; }
    const s = GFORTRAN_SEVERITY.exec(line);
    if (s) {
      messages.push({
        line: loc?.line ?? null,
        column: loc?.column ?? null,
        severity: s[1] === 'Warning' ? 'warning' : 'error',
        text: s[2],
      });
      loc = null;
    }
  }
  return messages;
}

/** Counting semaphore with a bounded wait queue. */
export class Limiter {
  constructor(max, maxQueue) {
    this.max = max;
    this.maxQueue = maxQueue;
    this.active = 0;
    this.queue = [];
  }

  async run(fn) {
    if (this.active >= this.max) {
      if (this.queue.length >= this.maxQueue) {
        throw new RunnerError('BUSY', 'Too many runs in progress; try again shortly');
      }
      await new Promise((resolve) => this.queue.push(resolve));
    } else {
      this.active += 1;
    }
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next(); // hand the slot over directly
      else this.active -= 1;
    }
  }
}

class CappedBuffer {
  constructor(limit) { this.limit = limit; this.chunks = []; this.size = 0; this.truncated = false; }

  /** @returns {boolean} true if the limit has been reached */
  push(chunk) {
    if (this.truncated) return true;
    const room = this.limit - this.size;
    if (chunk.length > room) {
      this.chunks.push(chunk.subarray(0, room));
      this.size = this.limit;
      this.truncated = true;
      return true;
    }
    this.chunks.push(chunk);
    this.size += chunk.length;
    return false;
  }

  toString() { return Buffer.concat(this.chunks).toString('utf8'); }
}

const DAEMON_DOWN = /Cannot connect to the Docker daemon|error during connect|Is the docker daemon running/i;
const IMAGE_MISSING = /No such image|Unable to find image|pull access denied/i;

export function createRunner(options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const limiter = new Limiter(cfg.maxConcurrent, cfg.maxQueue);

  function killContainer(name) {
    return new Promise((resolve) => {
      const p = spawn(cfg.dockerPath, ['kill', name], { stdio: 'ignore' });
      p.on('error', resolve);
      p.on('close', resolve);
    });
  }

  function execute(source, form) {
    const name = `flab-${randomUUID()}`;
    const args = buildDockerArgs({ name, form, ...cfg });
    const stdout = new CappedBuffer(cfg.maxStdoutBytes);
    const stderr = new CappedBuffer(cfg.maxStderrBytes);
    const started = Date.now();

    return new Promise((resolve, reject) => {
      let timedOut = false;
      let outputCapped = false;
      let settled = false;
      const child = spawn(cfg.dockerPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });

      const stop = () => { killContainer(name); child.kill('SIGKILL'); };
      const timer = setTimeout(() => { timedOut = true; stop(); }, cfg.timeoutMs);

      child.stdout.on('data', (c) => {
        if (stdout.push(c) && !outputCapped) { outputCapped = true; stop(); }
      });
      child.stderr.on('data', (c) => { stderr.push(c); });
      child.stdin.on('error', () => {}); // container may exit before reading all input

      child.on('error', (err) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(err.code === 'ENOENT'
          ? new RunnerError('DOCKER_UNAVAILABLE', 'Docker CLI not found')
          : new RunnerError('SANDBOX_ERROR', err.message));
      });

      child.on('close', (exitCode) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ exitCode, timedOut, outputCapped, stdout: stdout.toString(), stderr: stderr.toString(), elapsedMs: Date.now() - started });
      });

      child.stdin.end(source);
    });
  }

  function interpret(raw) {
    const markerAt = raw.stderr.indexOf(`${RUN_MARKER}\n`);
    const compiled = markerAt !== -1;
    const compilerOutput = compiled ? raw.stderr.slice(0, markerAt) : raw.stderr;
    const programStderr = compiled ? raw.stderr.slice(markerAt + RUN_MARKER.length + 1) : '';

    if (raw.timedOut) {
      throw new RunnerError('TIMEOUT', `Run exceeded ${cfg.timeoutMs} ms and was stopped`, {
        stage: compiled ? 'run' : 'compile', elapsedMs: raw.elapsedMs,
      });
    }
    if (!compiled) {
      if (DAEMON_DOWN.test(raw.stderr)) throw new RunnerError('DOCKER_UNAVAILABLE', 'Docker engine is not reachable');
      if (IMAGE_MISSING.test(raw.stderr)) {
        throw new RunnerError('SANDBOX_IMAGE_MISSING', `Sandbox image ${cfg.image} not found; run "npm run build:sandbox"`);
      }
      if (raw.exitCode === 1) {
        throw new RunnerError('COMPILE_ERROR', 'Compilation failed', {
          messages: parseCompilerMessages(compilerOutput), compilerOutput,
        });
      }
      throw new RunnerError('SANDBOX_ERROR', `Sandbox exited with code ${raw.exitCode} before compiling`, {
        stderr: raw.stderr.slice(0, 2000),
      });
    }

    const trace = parseTrace(raw.stdout);
    let status = 'ok';
    if (raw.outputCapped) status = 'output_truncated';
    else if (raw.exitCode === 137) status = 'killed';
    else if (raw.exitCode !== 0) status = 'runtime_error';

    return {
      status,
      exitCode: raw.exitCode,
      trace,
      truncated: raw.outputCapped,
      stdout: raw.stdout,
      stderr: programStderr,
      compilerMessages: parseCompilerMessages(compilerOutput),
      elapsedMs: raw.elapsedMs,
    };
  }

  /**
   * Compile and run Fortran source.
   * @param {{ source: string, form?: 'free'|'fixed' }} input
   */
  async function run({ source, form = 'free' } = {}) {
    if (typeof source !== 'string' || source.trim() === '') {
      throw new RunnerError('BAD_REQUEST', 'source must be a non-empty string');
    }
    if (!FORMS.has(form)) throw new RunnerError('BAD_REQUEST', 'form must be "free" or "fixed"');
    if (Buffer.byteLength(source, 'utf8') > cfg.maxSourceBytes) {
      throw new RunnerError('SOURCE_TOO_LARGE', `source exceeds ${cfg.maxSourceBytes} bytes`);
    }
    return limiter.run(async () => interpret(await execute(source, form)));
  }

  /**
   * Check that the Docker engine is reachable and the sandbox image exists.
   * Results are cached briefly so /api/health cannot be used to spawn many processes.
   * @returns {Promise<{ docker: boolean, image: boolean, message?: string }>}
   */
  let healthCache = null;
  function checkHealth({ cacheMs = 5000 } = {}) {
    if (healthCache && Date.now() - healthCache.at < cacheMs) return healthCache.promise;
    const promise = new Promise((resolve) => {
      let stderr = '';
      const p = spawn(cfg.dockerPath, ['image', 'inspect', '--format', '{{.Id}}', cfg.image], { stdio: ['ignore', 'ignore', 'pipe'] });
      const timer = setTimeout(() => p.kill('SIGKILL'), 3000);
      p.stderr.on('data', (c) => { stderr += c; });
      p.on('error', () => { clearTimeout(timer); resolve({ docker: false, image: false, message: 'Docker CLI not found' }); });
      p.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve({ docker: true, image: true });
        else if (DAEMON_DOWN.test(stderr) || code === null) resolve({ docker: false, image: false, message: 'Docker engine is not reachable' });
        else resolve({ docker: true, image: false, message: `Sandbox image ${cfg.image} not found; run "npm run build:sandbox"` });
      });
    });
    healthCache = { at: Date.now(), promise };
    return promise;
  }

  return { run, checkHealth, config: cfg, limiter };
}
