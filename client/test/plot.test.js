import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { decimateMinMax, strideReduce } from '../src/plot/decimate.js';
import { dataBounds, equalAspect, zoomAt, panBy, niceTicks, formatTick } from '../src/plot/viewport.js';
import { choosePlotSpec, buildSeries } from '../src/plot/series.js';

const range = (n, f = (i) => i) => Array.from({ length: n }, (_, i) => f(i));
const finiteMinMax = (a) => { const f = a.filter(Number.isFinite); return [Math.min(...f), Math.max(...f)]; };

describe('decimateMinMax', () => {
  it('reduces 100,000 points to at most 4 per pixel column and keeps the extremes', () => {
    const xs = range(100_000, (i) => i / 1000);
    const ys = xs.map((x) => Math.sin(x * 7) + (x === 50 ? 10 : 0));
    const out = decimateMinMax(xs, ys, { x0: 0, x1: 100, width: 800 });
    expect(out.x.length).toBeLessThanOrEqual(4 * 800);
    expect(finiteMinMax(out.y)).toEqual(finiteMinMax(ys)); // the spike at x = 50 survives
  });

  it('respects start/end for progressive drawing', () => {
    const xs = range(10); const ys = range(10);
    const out = decimateMinMax(xs, ys, { start: 2, end: 5, x0: 0, x1: 9, width: 100 });
    expect(out.x).toEqual([2, 3, 4]);
  });

  it('keeps one point beyond each edge so lines reach the border', () => {
    const xs = range(10); const ys = range(10);
    const out = decimateMinMax(xs, ys, { x0: 3.5, x1: 6.5, width: 100 });
    expect(out.x).toEqual([3, 4, 5, 6, 7]);
  });

  it('turns NaN and Infinity into a single line break', () => {
    const out = decimateMinMax([0, 1, 2, 3, 4], [0, NaN, Infinity, 3, 4], { x0: 0, x1: 4, width: 100 });
    expect(out.x).toEqual([0, NaN, 3, 4]);
  });

  // Property: for sorted input, output stays sorted, is bounded in size, and keeps
  // the min and max of the visible points.
  it('property: sorted, bounded, extremes preserved', () => {
    fc.assert(fc.property(
      fc.array(fc.double({ min: -1e6, max: 1e6, noNaN: true }), { minLength: 1, maxLength: 3000 }),
      fc.integer({ min: 1, max: 500 }),
      (ys, width) => {
        const xs = range(ys.length);
        const out = decimateMinMax(xs, ys, { x0: 0, x1: Math.max(1, ys.length - 1), width });
        const sorted = out.x.every((x, i) => i === 0 || x >= out.x[i - 1]);
        const bounded = out.x.length <= 4 * width + 2;
        const [lo, hi] = finiteMinMax(ys);
        const [olo, ohi] = finiteMinMax(out.y);
        return sorted && bounded && lo === olo && hi === ohi;
      },
    ), { numRuns: 300 });
  });
});

describe('strideReduce', () => {
  it('keeps at most maxPoints (+1 for the last point) and always the last point', () => {
    const xs = range(100_001); const ys = range(100_001);
    const out = strideReduce(xs, ys, { maxPoints: 1000 });
    expect(out.x.length).toBeLessThanOrEqual(1001);
    expect(out.x.at(-1)).toBe(100_000);
    expect(out.x[0]).toBe(0);
  });

  it('keeps everything when under the limit', () => {
    expect(strideReduce([1, 2, 3], [4, 5, 6], { maxPoints: 10 })).toEqual({ x: [1, 2, 3], y: [4, 5, 6] });
  });
});

describe('viewport', () => {
  it('dataBounds pads the range and ignores non-finite values', () => {
    expect(dataBounds([{ xs: [0, 10, NaN], ys: [0, 100, 5] }], 0.1)).toEqual({ x0: -1, x1: 11, y0: -10, y1: 110 });
  });

  it('dataBounds handles empty and constant data', () => {
    expect(dataBounds([])).toEqual({ x0: 0, x1: 1, y0: 0, y1: 1 });
    expect(dataBounds([{ xs: [2, 2], ys: [5, 5] }])).toEqual({ x0: 1.8, x1: 2.2, y0: 4.5, y1: 5.5 });
  });

  it('equalAspect gives the same data-per-pixel on both axes', () => {
    const v = equalAspect({ x0: -1, x1: 1, y0: -0.25, y1: 0.25 }, 800, 400);
    expect((v.x1 - v.x0) / 800).toBeCloseTo((v.y1 - v.y0) / 400, 12);
  });

  it('property: zoomAt keeps the point under the cursor fixed; zoom in then out is identity', () => {
    fc.assert(fc.property(
      fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0.1, max: 10, noNaN: true }),
      (fx, fy, f) => {
        const v = { x0: -3, x1: 5, y0: -2, y1: 7 };
        const z = zoomAt(v, fx, fy, f);
        const px = v.x0 + fx * (v.x1 - v.x0); const zx = z.x0 + fx * (z.x1 - z.x0);
        const back = zoomAt(z, fx, fy, 1 / f);
        return Math.abs(px - zx) < 1e-9 && ['x0', 'x1', 'y0', 'y1'].every((k) => Math.abs(back[k] - v[k]) < 1e-9);
      },
    ));
  });

  it('panBy moves the view opposite to the drag', () => {
    expect(panBy({ x0: 0, x1: 10, y0: 0, y1: 10 }, 0.1, 0.1)).toEqual({ x0: -1, x1: 9, y0: 1, y1: 11 });
  });

  it('niceTicks uses 1/2/5 steps', () => {
    expect(niceTicks(0, 20)).toEqual([0, 5, 10, 15, 20]);
    expect(niceTicks(-1.3, 1.3)).toEqual([-1, -0.5, 0, 0.5, 1]);
    expect(niceTicks(0, 254.84)).toEqual([0, 50, 100, 150, 200, 250]);
  });

  it('niceTicks terminates at extreme zoom (found by property test)', () => {
    expect(niceTicks(999886249.7062324, 999886249.7062334)).toEqual([999886249.7062324, 999886249.7062334]);
  });

  it('property: niceTicks returns 2 to 11 sorted ticks inside the range', () => {
    fc.assert(fc.property(
      fc.double({ min: -1e9, max: 1e9, noNaN: true }), fc.double({ min: 1e-6, max: 1e9, noNaN: true }),
      (a, span) => {
        const t = niceTicks(a, a + span);
        return t.length >= 2 && t.length <= 11
          && t.every((v, i) => i === 0 || v > t[i - 1])
          && t.every((v) => v >= a - span * 1e-9 && v <= a + span + span * 1e-9);
      },
    ), { numRuns: 1000 });
  });

  it('formatTick is short', () => {
    expect([0, 0.5, 254.84, 1e7, 1e-5].map(formatTick)).toEqual(['0', '0.5', '254.84', '1.0e+7', '1.0e-5']);
  });
});

describe('plot spec', () => {
  it('uses the preset hint when all columns exist', () => {
    const hint = { mode: 'xy', pairs: [['x', 'y']] };
    expect(choosePlotSpec(['t', 'x', 'y'], hint)).toBe(hint);
  });

  it('falls back to every column against the first when the user renamed columns', () => {
    expect(choosePlotSpec(['time', 'pos'], { mode: 'xy', pairs: [['x', 'y']] })).toEqual({ mode: 'time', x: 'time', y: ['pos'] });
  });

  it('returns null with fewer than 2 columns', () => {
    expect(choosePlotSpec(['t'], undefined)).toBeNull();
  });

  it('buildSeries makes one series per y column or pair', () => {
    const trace = { columns: ['t', 'x1', 'y1', 'x2', 'y2'], rows: [[0, 1, 2, 3, 4], [1, 5, 6, 7, 8]] };
    const s = buildSeries(trace, { mode: 'xy', pairs: [['x1', 'y1'], ['x2', 'y2']] });
    expect(s.map((x) => x.label)).toEqual(['y1 vs x1', 'y2 vs x2']);
    expect([...s[1].ys]).toEqual([4, 8]);
  });
});
