// Page-side control of the Pyodide worker: lazy start, one run at a time, time and output limits.

/**
 * @param {{ timeoutMs?: number, maxOutputBytes?: number, onStatus?: (s: { status: string, detail?: string, info?: string, loadMs?: number }) => void,
 *           createWorker?: () => Worker }} [opts]
 */
export function createPythonRunner({
  timeoutMs = 30000,
  maxOutputBytes = 5 * 1024 * 1024,
  onStatus = () => {},
  createWorker = () => new Worker(new URL('./pyodideWorker.js', import.meta.url), { type: 'module' }),
} = {}) {
  let worker = null;
  let ready = null; // Promise resolved with { info, loadMs }
  let readyInfo = null;
  let current = null; // run in progress
  let nextId = 1;

  function start() {
    worker = createWorker();
    let resolveReady; let rejectReady;
    ready = new Promise((res, rej) => { resolveReady = res; rejectReady = rej; });
    ready.catch(() => {}); // handled by callers of run()/preload()
    worker.onmessage = ({ data }) => {
      switch (data.type) {
        case 'status': onStatus({ status: 'loading', detail: data.detail }); break;
        case 'ready':
          readyInfo = { info: data.info, pyodide: data.pyodide, loadMs: data.loadMs };
          onStatus({ status: 'ready', ...readyInfo });
          resolveReady(readyInfo);
          break;
        case 'out':
          if (current?.id !== data.id) break;
          current.stdout.push(data.chunk);
          current.bytes += data.chunk.length;
          if (current.bytes > maxOutputBytes) finish({ status: 'output_truncated', exitCode: null }, true);
          break;
        case 'err': if (current?.id === data.id) current.stderr.push(data.chunk); break;
        case 'done': if (current?.id === data.id) finish({ status: data.exitCode === 0 ? 'ok' : 'error', exitCode: data.exitCode, elapsedMs: data.elapsedMs }); break;
        case 'fatal':
          if (!readyInfo) { rejectReady(new Error(data.message)); stop(); onStatus({ status: 'failed', detail: data.message }); }
          else if (current) finish({ status: 'error', exitCode: null, stderrExtra: data.message }, true);
          break;
        default: break;
      }
    };
    worker.onerror = (e) => {
      const msg = e.message || 'the Python worker crashed';
      if (!readyInfo) { rejectReady(new Error(msg)); onStatus({ status: 'failed', detail: msg }); }
      if (current) finish({ status: 'error', exitCode: null, stderrExtra: msg }, true);
      stop();
    };
    worker.postMessage({ type: 'init' });
  }

  function stop() {
    if (worker) worker.terminate();
    worker = null;
    ready = null;
    readyInfo = null;
  }

  function finish(result, kill = false) {
    const run = current;
    if (!run) return;
    current = null;
    clearTimeout(run.timer);
    if (kill) { stop(); onStatus({ status: 'idle' }); }
    let stdout = run.stdout.join('');
    if (stdout.length > maxOutputBytes) stdout = stdout.slice(0, maxOutputBytes);
    run.resolve({
      status: result.status,
      exitCode: result.exitCode,
      stdout,
      stderr: run.stderr.join('') + (result.stderrExtra ? `${result.stderrExtra}\n` : ''),
      elapsedMs: result.elapsedMs ?? Math.round(performance.now() - run.started),
      truncated: result.status === 'output_truncated',
    });
  }

  /** Start loading Python now (e.g. while the server converts). */
  function preload() {
    if (!worker) start();
    return ready;
  }

  /**
   * Run Python source. Resolves with { status: 'ok'|'error'|'timeout'|'output_truncated', exitCode, stdout, stderr, elapsedMs }.
   * Rejects only if Python cannot be started at all.
   */
  async function run(code) {
    if (current) throw new Error('a Python run is already in progress');
    await preload();
    return new Promise((resolve) => {
      const id = nextId++;
      current = { id, resolve, stdout: [], stderr: [], bytes: 0, started: performance.now() };
      current.timer = setTimeout(() => finish({ status: 'timeout', exitCode: null, stderrExtra: `stopped after ${timeoutMs / 1000} s` }, true), timeoutMs);
      worker.postMessage({ type: 'run', id, code });
    });
  }

  return { preload, run, terminate: () => { if (current) finish({ status: 'error', exitCode: null, stderrExtra: 'cancelled' }, true); stop(); }, isReady: () => Boolean(readyInfo), info: () => readyInfo };
}
