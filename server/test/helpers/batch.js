// Test helper: run many Fortran or Python programs in one locked-down container each,
// so property tests can compare hundreds of programs without starting hundreds of containers.
import { execFileSync } from 'node:child_process';

const SANDBOX_FLAGS = ['run', '--rm', '-i', '--pull', 'never', '--network', 'none', '--read-only',
  '--tmpfs', '/work:rw,exec,size=64m,uid=1000,gid=1000', '--memory', '512m', '--pids-limit', '64',
  '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '1000:1000'];

export function imageExists(image) {
  try { execFileSync('docker', ['image', 'inspect', image], { stdio: 'ignore' }); return true; } catch { return false; }
}

const marker = (k) => `@@FLAB_${k}@@`;

function split(output, n) {
  const results = [];
  for (let k = 0; k < n; k += 1) {
    const start = output.indexOf(`${marker(k)}BEGIN\n`);
    const end = output.indexOf(`${marker(k)}END`, start);
    if (start === -1 || end === -1) { results.push(null); continue; }
    const body = output.slice(start + marker(k).length + 6, end);
    const m = /(^|\n)@@EXIT=(\d+)\n$/.exec(body);
    results.push(m ? { stdout: body.slice(0, m.index + m[1].length), exit: Number(m[2]) } : { stdout: body, exit: null });
  }
  return results;
}

/**
 * Compile and run Fortran programs with gfortran -O2.
 * @param {{ source: string, form: 'free'|'fixed' }[]} programs
 * @returns {{ stdout: string, exit: number }[]} one result per program; compile failures have exit 99
 */
export function runFortranBatch(programs, { timeoutSec = 10 } = {}) {
  const script = ['set -u'];
  programs.forEach(({ source, form }, k) => {
    const ext = form === 'fixed' ? 'f' : 'f90';
    const delim = `FLAB_SRC_${k}_EOF`;
    if (source.includes(delim)) throw new Error('source contains the heredoc delimiter');
    script.push(`cat > /work/p${k}.${ext} <<'${delim}'`, source, delim);
    script.push(`printf '%s\\n' '${marker(k)}BEGIN'`);
    script.push(`if gfortran -O2 -o /work/p${k} /work/p${k}.${ext} 2>/work/cerr${k}; then timeout ${timeoutSec} /work/p${k} 2>/dev/null; echo "@@EXIT=$?"; else echo "@@EXIT=99"; fi`);
    script.push(`printf '%s\\n' '${marker(k)}END'`, `rm -f /work/p${k} /work/p${k}.${ext}`);
  });
  const out = execFileSync('docker', [...SANDBOX_FLAGS, '--entrypoint', 'sh', 'fortran-lab-sandbox:latest', '-s'],
    { input: script.join('\n'), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return split(out, programs.length);
}

/**
 * Run Python programs (each in a fresh namespace) and capture their stdout.
 * @param {string[]} sources
 * @returns {{ stdout: string, exit: number }[]}
 */
export function runPythonBatch(sources) {
  const runner = `
import io, sys, json, contextlib, traceback
progs = json.loads(sys.stdin.readline())
for k, src in enumerate(progs):
    buf = io.StringIO()
    code = 0
    with contextlib.redirect_stdout(buf):
        try:
            exec(compile(src, f'<prog {k}>', 'exec'), {'__name__': '__main__'})
        except SystemExit as e:
            code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
        except BaseException:
            code = 98
            traceback.print_exc(file=sys.stderr)
    out = buf.getvalue()
    sys.stdout.write(f'@@FLAB_{k}@@BEGIN\\n')
    sys.stdout.write(out + ('' if out.endswith('\\n') or not out else '\\n') + f'@@EXIT={code}\\n')
    sys.stdout.write(f'@@FLAB_{k}@@END\\n')
`;
  const input = `${JSON.stringify(sources)}\n`;
  const out = execFileSync('docker', [...SANDBOX_FLAGS, '--entrypoint', 'python', 'fortran-lab-python:latest', '-I', '-c', runner],
    { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return split(out, sources.length);
}

/**
 * Check Python syntax of many sources with ast.parse (no execution).
 * @returns {(string|null)[]} null when valid, else the SyntaxError message
 */
export function pythonSyntaxBatch(sources) {
  const script = `
import ast, sys, json
res = []
for src in json.loads(sys.stdin.read()):
    try:
        ast.parse(src)
        res.append(None)
    except SyntaxError as e:
        res.append(f'{e.msg} (line {e.lineno})')
print(json.dumps(res))
`;
  const out = execFileSync('docker', [...SANDBOX_FLAGS, '--entrypoint', 'python', 'fortran-lab-python:latest', '-I', '-c', script],
    { input: JSON.stringify(sources), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(out);
}
