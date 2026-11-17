// Converter tests that run real gfortran and Python (requirements R5.4, R5.7).
// Needs the images fortran-lab-sandbox and fortran-lab-python (npm run build:sandbox).
import { describe, it, expect, beforeAll } from 'vitest';
import fc from 'fast-check';
import { readFileSync, readdirSync } from 'node:fs';
import { parseTrace } from '@fortran-lab/shared';
import { convertFortran, ConvertError } from '../src/converters/fortran/index.js';
import { imageExists, runFortranBatch, runPythonBatch, pythonSyntaxBatch } from './helpers/batch.js';

const ready = imageExists('fortran-lab-sandbox:latest') && imageExists('fortran-lab-python:latest');
if (!ready) console.warn('Skipping converter integration tests: build the images with "npm run build:sandbox"');

const root = new URL('../../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const catalog = JSON.parse(read('presets/presets.json'));
const fixtureDir = new URL('server/test/fixtures/convert/', root);
const fixtures = readdirSync(fixtureDir).sort().map((f) => ({
  name: f, form: f.endsWith('.f') ? 'fixed' : 'free', source: readFileSync(new URL(f, fixtureDir), 'utf8'),
}));

/** Largest relative difference between two traces (absolute below 1e-12). */
function traceDiff(a, b) {
  expect(b.columns).toEqual(a.columns);
  expect(b.rows.length).toBe(a.rows.length);
  let worst = 0;
  a.rows.forEach((row, r) => row.forEach((x, c) => {
    const y = b.rows[r][c];
    const d = Math.abs(x - y) / Math.max(Math.abs(x), Math.abs(y), 1e-12);
    if (Number.isNaN(x) && Number.isNaN(y)) return;
    worst = Math.max(worst, d);
  }));
  return worst;
}

describe.skipIf(!ready)('converted presets match gfortran (R5.7)', () => {
  let fortran; let python;
  beforeAll(() => {
    fortran = runFortranBatch(catalog.map((p) => ({ source: read(`presets/${p.file}`), form: p.form })));
    python = runPythonBatch(catalog.map((p) => convertFortran(read(`presets/${p.file}`), p.form).python));
  }, 120000);

  it.each(catalog.map((p, i) => [p.id, i]))('%s: same trace within 1e-6', (id, i) => {
    expect(fortran[i].exit).toBe(0);
    expect(python[i].exit).toBe(0);
    const f = parseTrace(fortran[i].stdout);
    const p = parseTrace(python[i].stdout);
    expect(f.rows.length).toBeGreaterThan(100);
    expect(traceDiff(f, p)).toBeLessThan(1e-6);
  });

  it.skipIf(process.arch !== 'x64')('on x86-64 the printouts are byte-identical', () => {
    // gfortran -O2 does not fuse multiply-adds on x86-64, so NumPy reproduces it exactly.
    catalog.forEach((p, i) => expect(python[i].stdout, p.id).toBe(fortran[i].stdout));
  });
});

describe.skipIf(!ready)('fixture programs: same output and exit code as gfortran', () => {
  let fortran; let python; let converted;
  beforeAll(() => {
    converted = fixtures.map((f) => convertFortran(f.source, f.form));
    fortran = runFortranBatch(fixtures);
    python = runPythonBatch(converted.map((c) => c.python));
  }, 120000);

  it.each(fixtures.map((f, i) => [f.name, i]))('%s', (name, i) => {
    expect(fortran[i].exit, 'gfortran must compile and run the fixture').not.toBe(99);
    expect(python[i].stdout).toBe(fortran[i].stdout);
    expect(python[i].exit).toBe(fortran[i].exit);
  });
});

// ------------------------------------------------------------ differential property test

// Random small programs built from the supported subset. Values stay bounded so that
// neither side overflows (Fortran INTEGER wraps; Python integers do not).
const INTS = ['i1', 'i2', 'i3'];
const REALS = ['x1', 'x2', 'x3'];
const LOOPS = ['k1', 'k2', 'k3'];

const intLeaf = fc.oneof(fc.integer({ min: -20, max: 20 }).map((v) => (v < 0 ? `(${v})` : String(v))), fc.constantFrom(...INTS, ...LOOPS));
const realLit = fc.constantFrom('0.5d0', '1.25d0', '-3.0d0', '0.1d0', '2.5d0', '1.0d-3', '7.0d0', '0.3333d0');
const realLeaf = fc.oneof(realLit.map((v) => (v.startsWith('-') ? `(${v})` : v)), fc.constantFrom(...REALS));

const intExpr = fc.oneof(
  { weight: 3, arbitrary: intLeaf },
  fc.tuple(intLeaf, fc.constantFrom('+', '-', '*'), intLeaf).map(([a, op, b]) => `${a} ${op} ${b}`),
  fc.tuple(intLeaf, fc.constantFrom('+', '-'), intLeaf, fc.constantFrom('+', '-'), intLeaf).map(([a, o1, b, o2, c]) => `${a} ${o1} ${b} ${o2} ${c}`),
  fc.tuple(intLeaf, fc.integer({ min: 1, max: 7 }), fc.boolean()).map(([a, d, neg]) => `${a} / ${neg ? `(-${d})` : d}`),
  fc.tuple(intLeaf, fc.integer({ min: 1, max: 9 }), fc.constantFrom('mod', 'modulo')).map(([a, d, f]) => `${f}(${a}, ${d})`),
  fc.tuple(intLeaf, intLeaf).map(([a, b]) => `abs(${a}) + min(${a}, ${b}) - max(${b}, 2)`),
  fc.tuple(intLeaf, intLeaf).map(([a, b]) => `sign(${a}, ${b})`),
  realLeaf.map((x) => `nint(${x})`),
  realLeaf.map((x) => `int(${x} * 3.0d0)`),
  fc.tuple(intLeaf, fc.integer({ min: 0, max: 3 })).map(([a, p]) => `${a} ** ${p}`),
);
const realExpr = fc.oneof(
  { weight: 3, arbitrary: realLeaf },
  fc.tuple(realLeaf, fc.constantFrom('+', '-', '*'), realLeaf).map(([a, op, b]) => `${a} ${op} ${b}`),
  fc.tuple(realLeaf, realLeaf).map(([a, b]) => `${a} / (1.0d0 + abs(${b}))`),
  fc.tuple(realLeaf, fc.constantFrom('sin', 'cos', 'atan', 'tanh')).map(([a, f]) => `${f}(${a})`),
  realLeaf.map((a) => `sqrt(abs(${a}) + 1.0d0)`),
  fc.tuple(realLeaf, fc.integer({ min: 0, max: 3 })).map(([a, p]) => `${a} ** ${p}`),
  realLeaf.map((a) => `abs(${a}) ** 1.5d0`),
  fc.tuple(realLeaf, intLeaf).map(([a, i]) => `${a} * ${i} + dble(${i}) / 4`),
  fc.tuple(realLeaf, realLeaf).map(([a, b]) => `max(${a}, ${b}) - min(${a}, 0.5d0)`),
  fc.tuple(realLeaf, realLeaf).map(([a, b]) => `sign(${a}, ${b}) + mod(${a}, 1.5d0)`),
  intLeaf.map((i) => `${i} / 2 * 1.0d0`),
);
const cond = fc.oneof(
  fc.tuple(intExpr, fc.constantFrom('<', '<=', '>', '>=', '==', '/='), intExpr).map(([a, op, b]) => `${a} ${op} ${b}`),
  fc.tuple(realExpr, fc.constantFrom('<', '>'), realExpr).map(([a, op, b]) => `${a} ${op} ${b}`),
  fc.tuple(intLeaf, intLeaf, fc.constantFrom('.and.', '.or.', '.eqv.', '.neqv.')).map(([a, b, op]) => `(${a} > 0) ${op} .not. (${b} < 3)`),
);
const fmtFor = { int: fc.constantFrom('i6', 'i0', 'i3'), real: fc.constantFrom('es15.7', 'f12.4', 'e14.6', 'g14.6', '1p,e12.3', 'f8.1') };

const assignStmt = fc.oneof(
  fc.tuple(fc.constantFrom(...INTS), intExpr).map(([v, e]) => `${v} = mod(${e}, 1000)`),
  fc.tuple(fc.constantFrom(...REALS), realExpr).map(([v, e]) => `${v} = atan(${e}) * 10.0d0`),
  fc.tuple(fc.constantFrom(...REALS), realLeaf).map(([v, e]) => `${v} = ${e}`),
  fc.tuple(fc.constantFrom(...REALS), intExpr).map(([v, e]) => `${v} = mod(${e}, 97)`),
);
const printStmt = fc.oneof(
  fc.array(fc.oneof(intExpr, realExpr, fc.constantFrom(...INTS, ...REALS, 'l1', "'tag'")), { minLength: 1, maxLength: 4 }).map((xs) => `print *, ${xs.join(', ')}`),
  fc.array(fc.oneof(
    fc.tuple(fmtFor.int, intExpr).map(([f, e]) => [f, e]),
    fc.tuple(fmtFor.real, realExpr).map(([f, e]) => [f, e]),
  ), { minLength: 1, maxLength: 3 }).map((items) => `print '(${items.map(([f]) => f).join(', ')})', ${items.map(([, e]) => e).join(', ')}`),
);

const stmts = (depth, loopVars) => {
  const simple = [assignStmt, printStmt, fc.tuple(cond, assignStmt).map(([c, s]) => `if (${c}) ${s}`), fc.constant('l1 = i1 > i2 .or. x1 < 0.0d0')];
  const options = [...simple];
  if (depth > 0) {
    options.push(fc.tuple(cond, fc.array(fc.constant(null), { maxLength: 0 })).chain(([c]) => fc.tuple(stmts(depth - 1, loopVars), stmts(depth - 1, loopVars)).map(([a, b]) => [`if (${c}) then`, ...a, 'else', ...b, 'end if'])));
    if (loopVars.length) {
      const [v, ...rest] = loopVars;
      options.push(fc.tuple(fc.integer({ min: -2, max: 3 }), fc.integer({ min: -2, max: 4 }), fc.constantFrom(null, 1, 2, -1, -2), fc.boolean())
        .chain(([a, b, st, early]) => stmts(depth - 1, rest).map((body) => [
          `do ${v} = ${a}, ${b}${st ? `, ${st}` : ''}`,
          ...body,
          ...(early ? [`if (${v} == ${a + (st ?? 1)}) exit`] : []),
          'end do',
          `print *, '${v} after loop', ${v}`,
        ])));
    }
  }
  return fc.array(fc.oneof(...options), { minLength: 1, maxLength: 4 }).map((parts) => parts.flatMap((p) => (Array.isArray(p) ? p : [p])));
};

const programArb = stmts(3, LOOPS).map((body) => [
  'program gen',
  '  implicit none',
  `  integer :: ${[...INTS, ...LOOPS].join(', ')}`,
  `  double precision :: ${REALS.join(', ')}`,
  '  logical :: l1',
  '  i1 = 3; i2 = -4; i3 = 11',
  '  k1 = 0; k2 = 0; k3 = 0',
  '  x1 = 0.75d0; x2 = -1.5d0; x3 = 2.0d0',
  '  l1 = .true.',
  ...body.map((s) => `  ${s}`),
  '  print *, i1, i2, i3, x1, x2, x3, l1',
  'end program gen',
].join('\n'));

/**
 * Same printout, allowing floating-point numbers to differ in the last few bits.
 * gfortran uses glibc's libm and NumPy uses its own vectorised sin/cos/tanh/atan, which can
 * round the 17th significant digit differently. Integers, strings, layout and exit codes
 * must match exactly.
 */
function sameOutput(a, b) {
  if (a === b) return true;
  const la = a.split('\n'); const lb = b.split('\n');
  if (la.length !== lb.length) return false;
  const NUM = /[-+]?(?:\d+\.\d*|\.\d+)(?:[EeDd][-+]?\d+)?|[-+]?\d+(?:\.\d*)?[-+]\d{3}/g;
  return la.every((x, i) => {
    const y = lb[i];
    if (x === y) return true;
    if (x.length !== y.length || x.replace(NUM, '#') !== y.replace(NUM, '#')) return false;
    const nx = x.match(NUM) ?? []; const ny = y.match(NUM) ?? [];
    return nx.every((t, k) => {
      const u = Number(t.replace(/[dD]/, 'e')); const v = Number(ny[k].replace(/[dD]/, 'e'));
      const decimals = (t.split(/[eEdD]/)[0].split('.')[1] ?? '').length;
      const exp = Number(t.split(/[eEdD]/)[1] ?? 0);
      const lastDigit = 10 ** (exp - decimals);
      return Math.abs(u - v) <= Math.max(4e-16 * Math.max(Math.abs(u), Math.abs(v)) * 8, lastDigit * 1.0001);
    });
  });
}

describe.skipIf(!ready)('differential property test: random programs behave the same in Python and gfortran', () => {
  it('120 random programs', () => {
    const programs = fc.sample(programArb, { numRuns: 120, seed: 20261117 });
    const converted = programs.map((source) => convertFortran(source, 'free').python);
    const fortran = runFortranBatch(programs.map((source) => ({ source, form: 'free' })));
    const python = runPythonBatch(converted);
    const failures = [];
    programs.forEach((source, i) => {
      if (fortran[i].exit === 99) failures.push({ i, why: 'generated program does not compile', source });
      else if (!sameOutput(fortran[i].stdout, python[i].stdout) || python[i].exit !== fortran[i].exit) {
        failures.push({ i, why: 'output differs', source, fortran: fortran[i], python: python[i], py: converted[i] });
      }
    });
    const identical = programs.filter((_, i) => python[i].stdout === fortran[i].stdout).length;
    console.log(`differential test: ${identical}/${programs.length} printouts byte-identical; the rest differ only in the last bits of libm results`);
    if (failures.length) {
      const f = failures[0];
      const diffLine = (f.fortran?.stdout ?? '').split('\n').findIndex((l, k) => l !== (f.python?.stdout ?? '').split('\n')[k]);
      throw new Error(`${failures.length} of ${programs.length} programs failed. First (#${f.i}): ${f.why}\n--- Fortran source ---\n${f.source}\n`
        + (f.fortran ? `--- first differing line ${diffLine + 1} ---\ngfortran: ${JSON.stringify(f.fortran.stdout.split('\n')[diffLine])}\npython:   ${JSON.stringify(f.python.stdout.split('\n')[diffLine])}\nexit: ${f.fortran.exit} vs ${f.python.exit}` : ''));
    }
  }, 300000);
});

// ------------------------------------------------------------ syntax property (R5.4)

describe.skipIf(!ready)('every successful conversion is valid Python', () => {
  it('random programs and token soups: convert -> ast.parse, or ConvertError', () => {
    const tokens = fc.constantFrom('x', 'i', '=', '+', '*', '(', ')', ',', '1', '2.0d0', 'print', '*', 'do', 'i = 1, 3', 'end do', 'if', 'then', 'end if', "'s'", '.and.', 'a(2)', '::');
    const soup = fc.array(fc.array(tokens, { maxLength: 8 }).map((t) => t.join(' ')), { maxLength: 8 })
      .map((ls) => ['program soup', '  integer :: i', '  real(8) :: x, a(3)', ...ls, 'end program'].join('\n'));
    const inputs = [...fc.sample(programArb, { numRuns: 150, seed: 7 }), ...fc.sample(soup, { numRuns: 800, seed: 11 })];
    const ok = [];
    let rejected = 0;
    for (const src of inputs) {
      try { ok.push({ src, py: convertFortran(src, 'free').python }); } catch (e) {
        if (!(e instanceof ConvertError)) throw e;
        rejected += 1;
      }
    }
    const results = pythonSyntaxBatch(ok.map((o) => o.py));
    const bad = results.map((r, i) => [r, ok[i]]).filter(([r]) => r !== null);
    if (bad.length) throw new Error(`${bad.length} conversions are not valid Python. First: ${bad[0][0]}\n--- Fortran ---\n${bad[0][1].src}\n--- Python ---\n${bad[0][1].py}`);
    expect(ok.length).toBeGreaterThan(150); // all generated programs plus some soups convert
    expect(rejected).toBeGreaterThan(0);
  }, 120000);
});
