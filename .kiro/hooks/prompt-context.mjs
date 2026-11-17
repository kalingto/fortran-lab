// userPromptSubmit: tell Kiro about checks that are still failing (stdout is added to its context).
import { loadState } from './io.mjs';

const { failures = {} } = loadState();
const entries = Object.entries(failures);
if (!entries.length) process.exit(0);

process.stdout.write([
  '## fortran-lab hook report (automatic, not written by the user)',
  'These project checks are failing. Fix them as part of this turn, or tell the user why not:',
  ...entries.map(([what, f]) => `- ${what.replace(/^file:/, '')} (${f.time}):\n${f.summary.split('\n').map((l) => `    ${l}`).join('\n')}`),
  '',
].join('\n'));
