// Web Worker that runs converted Python with Pyodide (requirement R5.5).
// Runs off the main thread so a long simulation cannot freeze the page; the page
// enforces time and output limits by terminating this worker.
import { loadPyodide, version } from 'pyodide';

const INDEX_URL = new URL(`${import.meta.env.BASE_URL}assets/pyodide/`, self.location.origin).href;
// Package wheels (NumPy) come from the Pyodide CDN; Pyodide checks them against the
// SHA-256 hashes in its bundled pyodide-lock.json.
const PACKAGE_URL = `https://cdn.jsdelivr.net/pyodide/v${version}/full/`;
const FLUSH_BYTES = 64 * 1024;

// Defence in depth on top of the server-side checker: user code may only import a few
// modules, gets a reduced `sys` (no sys.modules route to the `js` bridge), and has no
// open/eval/exec/compile/input in its builtins.
const HARNESS = String.raw`
import builtins, sys, traceback, types

_ALLOWED = {'numpy', 'math', 'sys', 'time'}
_SAFE_SYS = types.SimpleNamespace(
    stdout=sys.stdout, stderr=sys.stderr, exit=sys.exit, argv=['resurrected.py'],
    float_info=sys.float_info, maxsize=sys.maxsize, version=sys.version, version_info=sys.version_info,
    platform='emscripten', byteorder=sys.byteorder,
)
_real_import = builtins.__import__

def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
    root = name.split('.')[0]
    if level != 0 or root not in _ALLOWED:
        raise ImportError(f'import of {name!r} is not allowed in the lab (only numpy, math, sys, time)')
    if root == 'sys':
        return _SAFE_SYS
    return _real_import(name, globals, locals, fromlist, level)

def _lab_run(code):
    b = dict(builtins.__dict__)
    b['__import__'] = _guarded_import
    for k in ('open', 'eval', 'exec', 'compile', 'input', 'breakpoint', 'help', 'exit', 'quit'):
        b.pop(k, None)
    g = {'__name__': '__main__', '__builtins__': b}
    try:
        exec(compile(code, 'resurrected.py', 'exec'), g)
        return 0
    except SystemExit as e:
        return e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    except BaseException:
        traceback.print_exc()
        return 1
`;

let pyodide = null;
let current = null; // { id, out: string[], outBytes, err: string[] }

function flush(kind) {
  if (!current) return;
  const buf = kind === 'out' ? current.out : current.err;
  if (!buf.length) return;
  self.postMessage({ type: kind, id: current.id, chunk: buf.join('') });
  buf.length = 0;
  if (kind === 'out') current.outBytes = 0;
}

async function init() {
  const started = performance.now();
  self.postMessage({ type: 'status', status: 'loading', detail: 'Starting Python (Pyodide)' });
  pyodide = await loadPyodide({ indexURL: INDEX_URL, packageBaseUrl: PACKAGE_URL });
  self.postMessage({ type: 'status', status: 'loading', detail: 'Loading NumPy' });
  await pyodide.loadPackage('numpy', { messageCallback: () => {}, errorCallback: (m) => self.postMessage({ type: 'status', status: 'loading', detail: m }) });
  pyodide.setStdout({ batched: (line) => {
    if (!current) return;
    current.out.push(`${line}\n`);
    current.outBytes += line.length + 1;
    if (current.outBytes >= FLUSH_BYTES) flush('out');
  } });
  pyodide.setStderr({ batched: (line) => { if (current) current.err.push(`${line}\n`); } });
  pyodide.runPython(HARNESS);
  const info = pyodide.runPython('import sys, numpy; f"Python {sys.version.split()[0]}, NumPy {numpy.__version__}"');
  self.postMessage({ type: 'ready', pyodide: version, info, loadMs: Math.round(performance.now() - started) });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      await init();
      return;
    }
    if (data.type === 'run') {
      current = { id: data.id, out: [], outBytes: 0, err: [] };
      const started = performance.now();
      const labRun = pyodide.globals.get('_lab_run');
      let exitCode;
      try { exitCode = labRun(data.code); } finally { labRun.destroy(); }
      flush('out');
      flush('err');
      self.postMessage({ type: 'done', id: data.id, exitCode, elapsedMs: Math.round(performance.now() - started) });
      current = null;
    }
  } catch (e) {
    self.postMessage({ type: 'fatal', id: data.id ?? null, message: String(e?.message ?? e) });
  }
};
