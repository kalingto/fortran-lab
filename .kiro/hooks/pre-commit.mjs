// git pre-commit (via .githooks/pre-commit): block commits that break tests or leak secrets.
import { run, git, dockerImage, ROOT } from './io.mjs';
import { findSecrets, tail, REQUIRED_KIRO_PATHS } from './lib.mjs';

const problems = [];
const say = (ok, msg) => process.stdout.write(`${ok ? '✓' : '✗'} ${msg}\n`);

// 1. Secrets in the staged changes (added lines only)
const added = git('diff', '--cached', '-U0', '--no-color').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n');
const secrets = findSecrets(added);
if (secrets.length) problems.push(`staged changes contain what looks like a ${secrets.join(', ')}`);
say(!secrets.length, 'no secrets in staged changes');

// 2. .kiro must stay tracked (Kiroween rule)
const ignored = REQUIRED_KIRO_PATHS.filter((p) => run('git', ['check-ignore', '-q', '--no-index', p]).ok);
if (ignored.length) problems.push(`.gitignore ignores ${ignored.join(', ')}`);
say(!ignored.length, '.kiro/ is tracked');

// 3. Changed Fortran presets compile cleanly
const staged = git('diff', '--cached', '--name-only', '--diff-filter=ACM').split('\n').filter(Boolean);
const presets = staged.filter((f) => /^presets\/.+\.(f90|f|for)$/i.test(f));
if (presets.length) {
  if (!dockerImage('fortran-lab-sandbox:latest')) say(true, 'preset compile check skipped (no sandbox image)');
  for (const f of presets) {
    const fixed = /\.(f|for)$/i.test(f);
    const ext = fixed ? 'f' : 'f90';
    const r = run('docker', ['run', '--rm', '-i', '--pull', 'never', '--network', 'none', '--read-only', '--tmpfs', '/work:rw,exec,size=16m,uid=1000,gid=1000',
      '--entrypoint', 'sh', 'fortran-lab-sandbox:latest', '-c', `cat > /work/m.${ext} && gfortran -std=${fixed ? 'legacy' : 'f2018'} -Wall -Wextra -pedantic -fsyntax-only /work/m.${ext} 2>&1`],
    { input: git('show', `:${f}`), timeout: 30000 });
    const msgs = tail(r.stdout + r.stderr, 8);
    const ok = r.ok && !msgs;
    if (!ok) problems.push(`${f} does not compile cleanly:\n${msgs}`);
    say(ok, `${f} compiles cleanly`);
  }
}

// 4. Unit tests (fast, no Docker)
const t = run('npx', ['vitest', 'run', '--project', 'unit'], { timeout: 180000, cwd: ROOT });
const m = /Tests\s+(\d+) passed/.exec(t.stdout);
if (!t.ok) problems.push(`unit tests fail:\n${tail(t.stdout + t.stderr, 20)}`);
say(t.ok, t.ok ? `${m ? m[1] : 'all'} unit tests pass` : 'unit tests fail');

if (problems.length) {
  process.stderr.write(`\nCommit blocked by the fortran-lab pre-commit hook:\n${problems.map((p) => `- ${p}`).join('\n')}\n`);
  process.exit(1);
}
