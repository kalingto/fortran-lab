import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { parseTrace, formatTrace, parseFortranNumber } from '../src/index.js';

// Exact equality that tells -0 from 0 and treats NaN as equal to NaN.
function sameTrace(a, b) {
  if (a.columns.length !== b.columns.length) return false;
  if (a.columns.some((c, i) => c !== b.columns[i])) return false;
  if (a.rows.length !== b.rows.length) return false;
  return a.rows.every((row, r) => row.length === b.rows[r].length
    && row.every((v, k) => Object.is(v, b.rows[r][k])));
}

const columnName = fc.stringMatching(/^[^\s,]{1,12}$/);
const traceArb = fc
  .uniqueArray(columnName, { minLength: 1, maxLength: 8 })
  .chain((columns) => fc.record({
    columns: fc.constant(columns),
    rows: fc.array(fc.array(fc.double(), { minLength: columns.length, maxLength: columns.length }), { maxLength: 30 }),
  }));

describe('parseFortranNumber', () => {
  it.each([
    ['1', 1], ['-2.5', -2.5], ['.5', 0.5], ['5.', 5], ['+3', 3],
    ['1.0E+2', 100], ['1.0e-3', 0.001], ['1.0D-3', 0.001], ['2.5d2', 250], ['1Q2', 100],
    ['0.1234-100', 0.1234e-100], ['-0.5+101', -0.5e101],
    ['Infinity', Infinity], ['-Infinity', -Infinity], ['+Inf', Infinity], ['-inf', -Infinity],
  ])('parses %s', (token, expected) => {
    expect(parseFortranNumber(token)).toBe(expected);
  });

  it('keeps the sign of negative zero', () => {
    expect(Object.is(parseFortranNumber('-0.0000000000000000D+00'), -0)).toBe(true);
  });

  it.each(['NaN', 'nan', '-NaN'])('parses %s as NaN', (token) => {
    expect(parseFortranNumber(token)).toBeNaN();
  });

  it.each(['', 'abc', '1.2.3', 'E5', '1e', '--1', '0x10', '1_8', '***', '1,5'])('rejects %s', (token) => {
    expect(parseFortranNumber(token)).toBeNull();
  });
});

describe('parseTrace', () => {
  it('uses a # header for column names', () => {
    const t = parseTrace('# t x v\n0.0 1.0 0.0\n0.1 0.99 -0.1\n');
    expect(t.columns).toEqual(['t', 'x', 'v']);
    expect(t.rows).toEqual([[0, 1, 0], [0.1, 0.99, -0.1]]);
    expect(t.warnings).toEqual([]);
  });

  it('names columns c0.. when there is no header', () => {
    const t = parseTrace('  1  2  3\n  4  5  6');
    expect(t.columns).toEqual(['c0', 'c1', 'c2']);
    expect(t.rows).toHaveLength(2);
  });

  it('reads gfortran list-directed output with D exponents and commas', () => {
    const t = parseTrace('# t,x\n   0.0000000000000000D+00,   1.0000000000000000D+00\n   1.0000000000000000D-01,   9.9500416527802582D-01\n');
    expect(t.columns).toEqual(['t', 'x']);
    expect(t.rows[1]).toEqual([0.1, 0.99500416527802582]);
  });

  it('ignores blank lines, ! comments and later # lines; handles CRLF', () => {
    const t = parseTrace('# a b\r\n\r\n! comment\r\n1 2\r\n# note\r\n   \r\n3 4\r\n');
    expect(t.columns).toEqual(['a', 'b']);
    expect(t.rows).toEqual([[1, 2], [3, 4]]);
  });

  it('treats separator-only lines as blank (found by property test)', () => {
    expect(parseTrace(',')).toEqual({ columns: [], rows: [], warnings: [], skippedWarnings: 0 });
    expect(parseTrace('# a\n , ,\n1').rows).toEqual([[1]]);
  });

  it('treats a # line after data as a comment, not a header', () => {
    const t = parseTrace('1 2\n# a b\n3 4');
    expect(t.columns).toEqual(['c0', 'c1']);
    expect(t.rows).toHaveLength(2);
  });

  it('skips lines with the wrong column count and reports the line number', () => {
    const t = parseTrace('# a b\n1 2\n1 2 3\n4\n5 6');
    expect(t.rows).toEqual([[1, 2], [5, 6]]);
    expect(t.warnings.map((w) => [w.line, w.code])).toEqual([[3, 'COLUMN_COUNT'], [4, 'COLUMN_COUNT']]);
  });

  it('skips non-numeric lines such as compiler or runtime messages', () => {
    const t = parseTrace('# a\n1\nNote: The following floating-point exceptions are signalling\n2\n ******');
    expect(t.rows).toEqual([[1], [2]]);
    expect(t.warnings.map((w) => w.code)).toEqual(['NOT_NUMERIC', 'NOT_NUMERIC']);
  });

  it('keeps NaN and Infinity rows but warns', () => {
    const t = parseTrace('# a b\n1 NaN\n2 Infinity\n3 4');
    expect(t.rows).toHaveLength(3);
    expect(t.rows[0][1]).toBeNaN();
    expect(t.warnings.map((w) => [w.line, w.code])).toEqual([[2, 'NON_FINITE'], [3, 'NON_FINITE']]);
  });

  it('caps the number of stored warnings', () => {
    const t = parseTrace(`# a\n${'x\n'.repeat(250)}`);
    expect(t.warnings).toHaveLength(100);
    expect(t.skippedWarnings).toBe(150);
  });

  it('returns an empty trace for empty or missing input', () => {
    for (const input of ['', '\n\n', undefined, null]) {
      expect(parseTrace(input)).toEqual({ columns: [], rows: [], warnings: [], skippedWarnings: 0 });
    }
  });
});

describe('formatTrace', () => {
  it('rejects column names that would not survive parsing', () => {
    expect(() => formatTrace({ columns: ['a b'], rows: [] })).toThrow(TypeError);
    expect(() => formatTrace({ columns: [''], rows: [] })).toThrow(TypeError);
    expect(() => formatTrace({ columns: ['a,b'], rows: [] })).toThrow(TypeError);
  });

  it('rejects rows with the wrong length', () => {
    expect(() => formatTrace({ columns: ['a', 'b'], rows: [[1]] })).toThrow(TypeError);
  });
});

describe('properties', () => {
  // R3.6 / design property 1
  it('round-trip: parseTrace(formatTrace(t)) equals t', () => {
    fc.assert(fc.property(traceArb, (trace) => {
      const parsed = parseTrace(formatTrace(trace));
      return sameTrace(parsed, trace) && parsed.warnings.every((w) => w.code === 'NON_FINITE');
    }), { numRuns: 500 });
  });

  // Design property 2: never throws, never returns a ragged row
  const lineArb = fc.oneof(
    fc.string({ maxLength: 40 }),
    fc.array(fc.oneof(fc.double().map(String), fc.constantFrom('1D-3', 'NaN', '-Inf', '***', 'x')), { maxLength: 6 })
      .chain((toks) => fc.constantFrom(' ', ',', ', ', '\t').map((sep) => toks.join(sep))),
    fc.constantFrom('', '#', '# a b c', '! note', '#,', '   '),
  );
  const textArb = fc.oneof(
    fc.string({ maxLength: 300 }),
    fc.array(lineArb, { maxLength: 30 }).chain((ls) => fc.constantFrom('\n', '\r\n').map((nl) => ls.join(nl))),
  );

  it('robustness: never throws and every row has one value per column', () => {
    fc.assert(fc.property(textArb, (text) => {
      const t = parseTrace(text);
      return t.rows.every((row) => row.length === t.columns.length
        && row.every((v) => typeof v === 'number'))
        && (t.rows.length === 0 || t.columns.length > 0);
    }), { numRuns: 2000 });
  });

  // Design property 3: Fortran D/E exponent output reads back exactly
  it('Fortran-style D and E exponents parse to the same double', () => {
    fc.assert(fc.property(
      fc.double({ noNaN: true, noDefaultInfinity: true }),
      fc.constantFrom('E', 'D', 'e', 'd'),
      (x, letter) => {
        // toExponential drops the sign of -0, so the expected value there is +0
        const token = x.toExponential(16).replace('e', letter);
        return Object.is(parseFortranNumber(token), x === 0 ? 0 : x);
      },
    ), { numRuns: 2000 });
  });
});
