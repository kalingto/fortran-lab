// Dev preview: turn sandbox output into an SVG chart you can open in a browser.
//
//   npm run sandbox:run -- presets/oscillator.f90 | node scripts/plot-preview.mjs > preview.svg
//   open preview.svg
//
// Plots every column against the first one (usually t).
// With --oscillator k=4 c=0.3 x0=1 it also draws the exact damped-oscillator
// solution for x and prints the largest difference, so you can check the result.
import { parseTrace } from '../shared/src/index.js';

const args = process.argv.slice(2);
let exact = null;
if (args[0] === '--oscillator') {
  const p = Object.fromEntries(args.slice(1).map((a) => a.split('=')).map(([k, v]) => [k, Number(v)]));
  const k = p.k ?? 4; const c = p.c ?? 0.3; const x0 = p.x0 ?? 1;
  const g = c / 2;
  const w = Math.sqrt(k - g * g); // underdamped only (k > c^2/4)
  if (!(w > 0)) { console.error('only underdamped oscillators (k > c^2/4) are supported'); process.exit(2); }
  // x'' + c x' + k x = 0, x(0) = x0, v(0) = 0
  exact = { label: `exact x (k=${k}, c=${c})`, f: (t) => x0 * Math.exp(-g * t) * (Math.cos(w * t) + (g / w) * Math.sin(w * t)) };
}

let input = '';
for await (const chunk of process.stdin) input += chunk;
const trace = parseTrace(input);
if (trace.rows.length === 0 || trace.columns.length < 2) {
  console.error('No plottable data (need at least 2 columns). Warnings:', trace.warnings.slice(0, 5));
  process.exit(1);
}

const [tName, ...yNames] = trace.columns;
const ts = trace.rows.map((r) => r[0]);
const series = yNames.map((name, k) => ({ name, ys: trace.rows.map((r) => r[k + 1]) }));
if (exact) series.push({ name: exact.label, ys: ts.map(exact.f), dashed: true });

const W = 900; const H = 450; const M = { l: 60, r: 20, t: 30, b: 45 };
const finite = (a) => a.filter(Number.isFinite);
const all = series.flatMap((s) => finite(s.ys));
const tMin = Math.min(...ts); const tMax = Math.max(...ts);
const yMin = Math.min(...all); const yMax = Math.max(...all);
const sx = (t) => M.l + ((t - tMin) / (tMax - tMin || 1)) * (W - M.l - M.r);
const sy = (y) => H - M.b - ((y - yMin) / (yMax - yMin || 1)) * (H - M.t - M.b);
const colors = ['#33ff66', '#ffb000', '#66ccff', '#ff6699', '#cc99ff', '#ffffff'];

const paths = series.map((s, i) => {
  const d = s.ys.map((y, j) => (Number.isFinite(y) ? `${j === 0 ? 'M' : 'L'}${sx(ts[j]).toFixed(1)},${sy(y).toFixed(1)}` : '')).join('');
  const color = s.dashed ? '#ffffff' : colors[i % colors.length];
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${s.dashed ? 1.5 : 2}"${s.dashed ? ' stroke-dasharray="6 4"' : ''}/>`;
});
const legend = series.map((s, i) => `<text x="${M.l + 10}" y="${M.t + 16 + i * 18}" fill="${s.dashed ? '#ffffff' : colors[i % colors.length]}">${s.dashed ? '- -' : '──'} ${s.name}</text>`);
const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
  const t = tMin + f * (tMax - tMin); const y = yMin + f * (yMax - yMin);
  return `<text x="${sx(t)}" y="${H - M.b + 18}" text-anchor="middle">${t.toPrecision(3)}</text>`
    + `<text x="${M.l - 8}" y="${sy(y) + 4}" text-anchor="end">${y.toPrecision(3)}</text>`
    + `<line x1="${M.l}" x2="${W - M.r}" y1="${sy(y)}" y2="${sy(y)}" stroke="#1f3d2a"/>`;
});
const zero = yMin < 0 && yMax > 0 ? `<line x1="${M.l}" x2="${W - M.r}" y1="${sy(0)}" y2="${sy(0)}" stroke="#2f6b45"/>` : '';

process.stdout.write(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="monospace" font-size="12" fill="#9fdfb0">
<rect width="100%" height="100%" fill="#0b130e"/>
${ticks.join('\n')}
${zero}
<rect x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}" fill="none" stroke="#2f6b45"/>
${paths.join('\n')}
${legend.join('\n')}
<text x="${W / 2}" y="${H - 8}" text-anchor="middle">${tName}</text>
<text x="${W / 2}" y="18" text-anchor="middle">${trace.rows.length} rows${trace.warnings.length ? `, ${trace.warnings.length} warnings` : ''}</text>
</svg>
`);

if (exact) {
  const xi = yNames.indexOf('x');
  if (xi !== -1) {
    const err = series[xi].ys.map((x, j) => Math.abs(x - exact.f(ts[j])));
    const worst = err.indexOf(Math.max(...err));
    console.error(`max |Fortran x - exact x| = ${err[worst].toExponential(3)} at ${tName} = ${ts[worst]}`);
  }
}
