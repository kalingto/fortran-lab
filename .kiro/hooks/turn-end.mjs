// stop: at the end of a turn, run the unit suite if code changed during the turn.
import { createHash } from 'node:crypto';
import { run, git, loadState, saveState } from './io.mjs';
import { tail } from './lib.mjs';

const CODE_PATHS = ['shared', 'server', 'client/src', 'client/test', 'presets', 'scripts', 'test', '.kiro/hooks', 'vitest.config.js', 'package.json'];

// Fingerprint of the working tree for code paths (tracked changes + untracked files)
const fingerprint = createHash('sha256')
  .update(git('diff', 'HEAD', '--', ...CODE_PATHS))
  .update(git('ls-files', '--others', '--exclude-standard', '--', ...CODE_PATHS))
  .update(git('rev-parse', 'HEAD'))
  .digest('hex');

const state = loadState();
state.failures ??= {};
if (state.lastSuite?.fingerprint === fingerprint) process.exit(state.failures['unit tests'] ? 1 : 0);

const r = run('npx', ['vitest', 'run', '--project', 'unit'], { timeout: 120000 });
const out = r.stdout + r.stderr;
state.lastSuite = { fingerprint, time: new Date().toISOString(), ok: r.ok };
if (r.ok) delete state.failures['unit tests'];
else state.failures['unit tests'] = { time: state.lastSuite.time, summary: `npx vitest run --project unit fails:\n${tail(out, 25)}` };
saveState(state);

if (r.ok) {
  const m = /Tests\s+(\d+) passed/.exec(out);
  process.stdout.write(`✓ unit suite: ${m ? m[1] : 'all'} tests pass\n`);
  process.exit(0);
}
process.stderr.write(`✗ unit suite is failing (Kiro will be told on your next message):\n${tail(out, 12)}\n`);
process.exit(1);
