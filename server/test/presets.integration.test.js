// Checks that each preset compiles cleanly and produces physically correct output (R6).
// Needs Docker and the sandbox image (npm run build:sandbox).
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRunner } from '../src/runner.js';

const ready = (() => {
  try { execFileSync('docker', ['image', 'inspect', 'fortran-lab-sandbox:latest'], { stdio: 'ignore' }); return true; } catch { return false; }
})();

const preset = (name) => readFileSync(new URL(`../../presets/${name}.f90`, import.meta.url), 'utf8');
const runner = createRunner({ timeoutMs: 20000 });
const col = (trace, name) => {
  const k = trace.columns.indexOf(name);
  expect(k, `column ${name}`).not.toBe(-1);
  return trace.rows.map((r) => r[k]);
};
const maxOf = (a) => a.reduce((m, v) => Math.max(m, v), -Infinity);

async function run(source) {
  const res = await runner.run({ source });
  expect(res.status).toBe('ok');
  expect(res.trace.warnings).toEqual([]);
  expect(res.compilerMessages).toEqual([]);
  return res.trace;
}

/** Replace a parameter assignment like `k  = 4.0d0` or `dt = 0.01_dp`, failing if it is not found. */
function setParam(source, name, value) {
  const re = new RegExp(`(\\b${name}\\s*=\\s*)[-+0-9.eEdD_a-z]+`);
  expect(re.test(source), `parameter ${name}`).toBe(true);
  return source.replace(re, `$1${value}`);
}

describe.skipIf(!ready)('presets', () => {
  it('all presets compile with -std=f2018 -Wall -Wextra -pedantic and no warnings (R6.4)', () => {
    for (const name of ['oscillator', 'projectile', 'threebody']) {
      const out = execFileSync('docker', ['run', '--rm', '-i', '--network', 'none', '--read-only',
        '--tmpfs', '/work:rw,exec,size=16m,uid=1000,gid=1000', '--entrypoint', 'sh', 'fortran-lab-sandbox:latest',
        '-c', 'cat > /work/m.f90 && gfortran -std=f2018 -Wall -Wextra -pedantic -fsyntax-only /work/m.f90 2>&1'],
      { input: preset(name), encoding: 'utf8' });
      expect(out, name).toBe('');
    }
  });

  describe('damped oscillator (R6.1)', () => {
    const exact = (t, k = 4, c = 0.3) => {
      const g = c / 2; const w = Math.sqrt(k - g * g);
      return Math.exp(-g * t) * (Math.cos(w * t) + (g / w) * Math.sin(w * t));
    };
    const maxError = (trace) => {
      const ts = col(trace, 't'); const xs = col(trace, 'x');
      return maxOf(xs.map((x, i) => Math.abs(x - exact(ts[i]))));
    };

    it('outputs t, x, v and follows the exact solution', async () => {
      const trace = await run(preset('oscillator'));
      expect(trace.columns).toEqual(['t', 'x', 'v']);
      expect(trace.rows).toHaveLength(401);
      expect(maxError(trace)).toBeLessThan(0.06);
    });

    it('error shrinks about 10x when dt shrinks 10x (first-order method)', async () => {
      const coarse = maxError(await run(preset('oscillator')));
      const fine = maxError(await run(setParam(preset('oscillator'), 'dt', '0.005d0')));
      expect(coarse / fine).toBeGreaterThan(7);
      expect(coarse / fine).toBeLessThan(13);
    });
  });

  describe('projectile with air drag (R6.2)', () => {
    it('outputs t, x, y and lands at y = 0', async () => {
      const trace = await run(preset('projectile'));
      expect(trace.columns.slice(0, 3)).toEqual(['t', 'x', 'y']);
      const ys = col(trace, 'y');
      expect(ys.at(-1)).toBe(0);
      expect(ys.slice(1, -1).every((y) => y > 0)).toBe(true);
    });

    it('without drag, matches the textbook range and flight time', async () => {
      const trace = await run(setParam(preset('projectile'), 'kdrag', '0.0_dp'));
      const v = 50; const g = 9.81; const a = Math.PI / 4;
      // RK4 is exact for this parabola; the only error is the linear interpolation
      // to y = 0 in the final step, about vx * g * dt^2 / (8 |vy|) = 1e-4 m.
      expect(col(trace, 'x').at(-1)).toBeCloseTo((v * v * Math.sin(2 * a)) / g, 3); // 254.84 m
      expect(col(trace, 't').at(-1)).toBeCloseTo((2 * v * Math.sin(a)) / g, 5); // 7.21 s
    });

    it('drag shortens the range and the descent is steeper than the ascent', async () => {
      const trace = await run(preset('projectile'));
      const xs = col(trace, 'x'); const ys = col(trace, 'y');
      expect(xs.at(-1)).toBeLessThan(254.84 * 0.8);
      const apex = ys.indexOf(maxOf(ys));
      expect(xs[apex]).toBeGreaterThan(xs.at(-1) / 2); // apex past the midpoint
    });
  });

  describe('three-body figure-eight orbit (R6.3)', () => {
    let trace;
    const getTrace = async () => { trace ??= await run(preset('threebody')); return trace; };

    it('outputs t and three (x, y) pairs', async () => {
      const t = await getTrace();
      expect(t.columns).toEqual(['t', 'x1', 'y1', 'x2', 'y2', 'x3', 'y3', 'energy']);
    });

    it('conserves energy to 1e-9 relative', async () => {
      const e = col(await getTrace(), 'energy');
      expect(e[0]).toBeCloseTo(-1.2871, 3);
      expect(maxOf(e.map((v) => Math.abs((v - e[0]) / e[0])))).toBeLessThan(1e-9);
    });

    it('keeps the centre of mass at the origin (momentum conservation)', async () => {
      const t = await getTrace();
      const cx = t.rows.map((r) => (r[1] + r[3] + r[5]) / 3);
      const cy = t.rows.map((r) => (r[2] + r[4] + r[6]) / 3);
      expect(maxOf([...cx, ...cy].map(Math.abs))).toBeLessThan(1e-10);
    });

    it('returns to its starting position after one period', async () => {
      const t = await getTrace();
      const first = t.rows[0]; const last = t.rows.at(-1);
      const drift = maxOf([1, 2, 3, 4, 5, 6].map((k) => Math.abs(last[k] - first[k])));
      expect(drift).toBeLessThan(1e-3);
    });
  });
});
