// Checks AI-generated Python before it reaches the browser: it must parse, import only
// numpy/math/sys, and avoid eval/exec/open and dunder tricks. Runs in the locked-down
// Python container (no network, read-only), and never executes the code.
import { spawn } from 'node:child_process';

const CHECKER = String.raw`
import ast, json, sys
src = sys.stdin.read()
ALLOWED = {'numpy', 'math', 'sys'}
BANNED = {'eval', 'exec', 'compile', 'open', '__import__', 'input', 'globals', 'locals', 'vars',
          'getattr', 'setattr', 'delattr', 'breakpoint', 'memoryview'}
SAFE_DUNDERS = {'__name__', '__doc__'}  # everything else (__class__, __globals__, __subclasses__ ...) is refused
BANNED_ATTRS = {'modules', '_getframe', 'settrace', 'setprofile', 'meta_path', 'path_hooks', 'system', 'popen', 'spawn', 'fork', 'remove', 'unlink', 'rmtree', 'load', 'loads', 'fromfile', 'tofile', 'save', 'savetxt', 'loadtxt', 'genfromtxt', 'ctypeslib'}
problems = []
try:
    tree = ast.parse(src)
except SyntaxError as e:
    print(json.dumps({'ok': False, 'reason': f'not valid Python: {e.msg} (line {e.lineno})'}))
    sys.exit()
for n in ast.walk(tree):
    if isinstance(n, ast.Import):
        for a in n.names:
            if a.name.split('.')[0] not in ALLOWED:
                problems.append(f'imports {a.name} (line {n.lineno})')
    elif isinstance(n, ast.ImportFrom):
        if n.level or (n.module or '').split('.')[0] not in ALLOWED:
            problems.append(f'imports from {n.module} (line {n.lineno})')
    elif isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in BANNED:
        problems.append(f'calls {n.func.id}() (line {n.lineno})')
    elif isinstance(n, ast.Attribute):
        if n.attr.startswith('__') and n.attr.endswith('__') and n.attr not in SAFE_DUNDERS:
            problems.append(f'uses {n.attr} (line {n.lineno})')
        elif n.attr in BANNED_ATTRS:
            problems.append(f'uses .{n.attr} (line {n.lineno})')
    elif isinstance(n, ast.Name) and n.id in ('__builtins__', '__loader__', '__spec__'):
        problems.append(f'uses {n.id} (line {n.lineno})')
if not any(isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == 'print' for n in ast.walk(tree)):
    problems.append('never calls print(), so it produces no output to plot')
print(json.dumps({'ok': not problems, 'reason': '; '.join(problems[:5])}))
`;

/**
 * @param {{ image?: string, dockerPath?: string, timeoutMs?: number }} [opts]
 * @returns {(code: string) => Promise<{ ok: boolean, reason?: string }>}
 */
export function createPythonValidator({ image = 'fortran-lab-python:latest', dockerPath = 'docker', timeoutMs = 20000 } = {}) {
  return (code) => new Promise((resolve) => {
    const child = spawn(dockerPath, ['run', '--rm', '-i', '--pull', 'never', '--network', 'none', '--read-only',
      '--tmpfs', '/work:rw,size=8m,uid=1000,gid=1000', '--memory', '256m', '--pids-limit', '32',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '1000:1000',
      '--entrypoint', 'python', image, '-I', '-c', CHECKER], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.stdin.on('error', () => {});
    child.on('error', () => { clearTimeout(timer); resolve({ ok: false, unavailable: true, reason: 'Docker is not available to check the code' }); });
    child.on('close', (status) => {
      clearTimeout(timer);
      try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch {
        resolve({ ok: false, unavailable: true, reason: /No such image|Unable to find image/.test(err) ? `checker image ${image} is missing (npm run build:sandbox)` : `code checker failed (exit ${status})` });
      }
    });
    child.stdin.end(code);
  });
}
