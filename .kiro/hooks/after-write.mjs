// postToolUse (write): quick checks for the file Kiro just changed.
// Failures are shown to the user now and fed back to Kiro on the next prompt (prompt-context.mjs).
import path from 'node:path';
import { readEvent, run, relPath, loadState, saveState, dockerImage, readText, exists, ROOT } from './io.mjs';
import { checksFor, tail, REQUIRED_KIRO_PATHS } from './lib.mjs';

const event = await readEvent();
const rel = relPath(event.tool_input?.path);
if (!rel) process.exit(0);
if (!exists(rel)) { saveState(loadState()); process.exit(0); } // deleted: loadState drops its failures

const results = [];
for (const check of checksFor(rel)) results.push(await runCheck(check));
if (!results.length) process.exit(0);

const state = loadState();
state.failures ??= {};
const key = `file:${rel}`;
const failed = results.filter((r) => !r.ok);
if (failed.length) state.failures[key] = { time: new Date().toISOString(), summary: failed.map((r) => r.summary).join('\n') };
else delete state.failures[key];
saveState(state);

for (const r of results) (r.ok ? process.stdout : process.stderr).write(`${r.ok ? '✓' : '✗'} ${rel}: ${r.summary}\n`);
process.exit(failed.length ? 1 : 0);

async function runCheck(check) {
  switch (check.kind) {
    case 'fortran': return fortranCheck(check.file);
    case 'vitest': {
      const args = check.related ? ['vitest', 'related', '--run', '--project', 'unit', check.file] : ['vitest', 'run', '--project', 'unit', check.file];
      const r = run('npx', args, { timeout: 90000 });
      const out = r.stdout + r.stderr;
      if (r.ok) {
        const m = /Tests\s+(\d+) passed/.exec(out);
        return { ok: true, summary: m ? `${m[1]} related unit tests pass` : 'no related unit tests' };
      }
      if (/No test files found/.test(out)) return { ok: true, summary: 'no related unit tests' };
      return { ok: false, summary: `unit tests fail (npx ${args.join(' ')}):\n${tail(out, 20)}` };
    }
    case 'kiro-tracked': {
      const ignored = REQUIRED_KIRO_PATHS.filter((p) => run('git', ['check-ignore', '-q', '--no-index', p]).ok);
      return ignored.length
        ? { ok: false, summary: `.gitignore now ignores ${ignored.join(', ')}; Kiroween requires .kiro/ to be committed` }
        : { ok: true, summary: '.kiro/ is still tracked by git' };
    }
    case 'json':
      try { JSON.parse(readText(check.file)); return { ok: true, summary: 'valid JSON' }; } catch (e) { return { ok: false, summary: `invalid JSON: ${e.message}` }; }
    default: return { ok: true, summary: 'no check' };
  }
}

async function fortranCheck(file) {
  const fixed = /\.(f|for)$/i.test(file);
  const source = readText(file);
  const notes = [];
  let ok = true;
  if (dockerImage('fortran-lab-sandbox:latest')) {
    const ext = fixed ? 'f' : 'f90';
    const std = fixed ? 'legacy' : 'f2018';
    const strict = file.startsWith('presets/') ? '-Wall -Wextra -pedantic ' : '';
    const r = run('docker', ['run', '--rm', '-i', '--pull', 'never', '--network', 'none', '--read-only',
      '--tmpfs', '/work:rw,exec,size=16m,uid=1000,gid=1000', '--memory', '256m', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges', '--entrypoint', 'sh', 'fortran-lab-sandbox:latest', '-c',
      `cat > /work/m.${ext} && gfortran -std=${std} ${strict}-fsyntax-only /work/m.${ext} 2>&1`], { input: source, timeout: 30000 });
    const msgs = tail(r.stdout + r.stderr, 12);
    if (!r.ok || msgs) { ok = false; notes.push(`gfortran -std=${std}: ${msgs || `exit ${r.status}`}`); } else notes.push(`gfortran -std=${std} ${strict ? 'strict ' : ''}compile is clean`);
  } else {
    notes.push('gfortran check skipped (run "npm run build:sandbox")');
  }
  // Will the Resurrect button be able to convert it?
  try {
    const { convertFortran } = await import(path.join(ROOT, 'server/src/converters/fortran/index.js'));
    const { warnings } = convertFortran(source, fixed ? 'fixed' : 'free');
    notes.push(`converts to Python${warnings.length ? ` with ${warnings.length} warning(s)` : ''}`);
  } catch (e) {
    if (e.name !== 'ConvertError') throw e;
    notes.push(`does not convert to Python: ${e.message}${file.startsWith('presets/') ? ' (presets must convert)' : ''}`);
    if (file.startsWith('presets/')) ok = false;
  }
  return { ok, summary: notes.join('; ') };
}
