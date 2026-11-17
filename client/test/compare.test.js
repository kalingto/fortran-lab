import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { compareTraces, describeComparison, MATCH_TOLERANCE } from '../src/compare.js';

const T = (columns, rows) => ({ columns, rows });

describe('compareTraces', () => {
  it('identical printouts', () => {
    const t = T(['t', 'x'], [[0, 1], [0.1, 0.99]]);
    const c = compareTraces(t, t, { fortranText: 'a', pythonText: 'a' });
    expect(c.verdict).toBe('identical');
    expect(c.columns).toEqual([{ name: 't', maxAbs: 0, maxRel: 0 }, { name: 'x', maxAbs: 0, maxRel: 0 }]);
    expect(describeComparison(c)).toMatch(/byte-identical/);
  });

  it('match within tolerance reports the largest relative difference', () => {
    const c = compareTraces(T(['x'], [[1], [2]]), T(['x'], [[1], [2 * (1 + 4e-16)]]));
    expect(c.verdict).toBe('match');
    expect(c.worstRel).toBeGreaterThan(0);
    expect(c.worstRel).toBeLessThan(1e-15);
    expect(describeComparison(c)).toMatch(/matches Fortran within 0.000001/);
  });

  it('differs: names the worst column and row', () => {
    const c = compareTraces(T(['t', 'x'], [[0, 1], [1, 2], [2, 3]]), T(['t', 'x'], [[0, 1], [1, 2.5], [2, 3]]));
    expect(c.verdict).toBe('differs');
    expect(c.worst).toEqual({ column: 'x', row: 2 });
    expect(c.columns[1].maxAbs).toBe(0.5);
    expect(c.columns[1].maxRel).toBe(0.2);
    expect(describeComparison(c)).toMatch(/column x, row 2/);
  });

  it('NaN matches NaN; NaN against a number is infinitely different', () => {
    expect(compareTraces(T(['x'], [[NaN]]), T(['x'], [[NaN]])).verdict).toBe('match');
    expect(compareTraces(T(['x'], [[NaN]]), T(['x'], [[1]])).worstRel).toBe(Infinity);
    expect(compareTraces(T(['x'], [[Infinity]]), T(['x'], [[Infinity]])).verdict).toBe('match');
  });

  it('zero against zero is a match, and a sign flip near zero is not', () => {
    expect(compareTraces(T(['x'], [[0]]), T(['x'], [[-0]])).verdict).toBe('match');
    expect(compareTraces(T(['x'], [[1e-300]]), T(['x'], [[-1e-300]])).verdict).toBe('differs');
  });

  it('incomparable when columns or row counts differ', () => {
    expect(compareTraces(T(['t', 'x'], [[0, 1]]), T(['t', 'v'], [[0, 1]])).reason).toMatch(/columns differ/);
    expect(compareTraces(T(['x'], [[0], [1]]), T(['x'], [[0]])).reason).toMatch(/Fortran printed 2, Python printed 1/);
    expect(compareTraces(T(['x'], []), T(['x'], [])).verdict).toBe('incomparable');
  });

  const traceArb = fc.integer({ min: 1, max: 4 }).chain((nc) => fc.array(
    fc.array(fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }), { minLength: nc, maxLength: nc }),
    { minLength: 1, maxLength: 20 },
  // Subnormal numbers (below about 1e-308) cannot show a relative change of 1e-9, so keep values normal.
  ).map((rows) => T(Array.from({ length: nc }, (_, i) => `c${i}`), rows.map((r) => r.map((x) => (Math.abs(x) < 1e-300 ? 0 : x))))));

  it('property: a trace matches itself exactly', () => {
    fc.assert(fc.property(traceArb, (t) => {
      const c = compareTraces(t, t);
      return c.verdict === 'match' && c.worstRel === 0;
    }));
  });

  it('property: symmetric', () => {
    fc.assert(fc.property(traceArb, fc.double({ min: -0.01, max: 0.01, noNaN: true }), (t, eps) => {
      const u = T(t.columns, t.rows.map((r) => r.map((x) => x * (1 + eps))));
      const a = compareTraces(t, u); const b = compareTraces(u, t);
      return a.verdict === b.verdict && a.worstRel === b.worstRel;
    }));
  });

  it('property: scaling every value by (1 + eps) gives a relative difference near |eps|', () => {
    fc.assert(fc.property(traceArb, fc.double({ min: 1e-9, max: 0.01, noNaN: true }), (t, eps) => {
      if (t.rows.every((r) => r.every((x) => x === 0))) return true;
      const u = T(t.columns, t.rows.map((r) => r.map((x) => x * (1 + eps))));
      const c = compareTraces(t, u);
      const expected = eps / (1 + eps);
      return Math.abs(c.worstRel - expected) <= expected * 1e-6 && (c.verdict === 'match') === (c.worstRel <= MATCH_TOLERANCE);
    }));
  });
});
