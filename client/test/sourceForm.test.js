import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { detectForm, formEvidence } from '../src/sourceForm.js';

const presetsDir = new URL('../../presets/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('presets.json', presetsDir), 'utf8'));

describe('detectForm on the presets', () => {
  it.each(catalog.map((p) => [p.id, p.form, p.file]))('%s is detected as %s', (id, form, file) => {
    expect(detectForm(readFileSync(new URL(file, presetsDir), 'utf8'))).toBe(form);
  });
});

describe('detectForm examples', () => {
  it.each([
    ['program p\n  print *, 1\nend program', 'free'],
    ['      PROGRAM P\nC     COMMENT\n      PRINT *, 1\n      END', 'fixed'],
    ['*     STAR COMMENT\n      END', 'fixed'],
    ['      X = 1 +\n     &    2\n      END', 'fixed'],
    ['x = 1 + &\n    2\nend', 'free'],
    ['c = 1\nc(2) = 3\ncall foo()\ncharacter :: s\nend', 'free'],
    [`      X = 1${' '.repeat(70)}+ 2\n      END`, 'free'], // code past column 72
    ['', null],
    ['      X = 1\n      END', null], // valid in both forms: no evidence
    ['   10 CONTINUE', null],
  ])('%j -> %s', (src, expected) => {
    expect(detectForm(src)).toBe(expected);
  });

  it('reports line numbers and reasons', () => {
    const ev = formEvidence('program p\nC     note\nend');
    expect(ev.free[0]).toMatchObject({ line: 1 });
    expect(ev.fixed[0]).toMatchObject({ line: 2 });
  });
});

// Generators for small but varied programs in each form.
const ident = fc.constantFrom('x', 'v', 't', 'c', 'k', 'dt', 'acc', 'i', 'n2');
const expr = fc.array(fc.oneof(ident, fc.integer({ min: 0, max: 99 }).map(String)), { minLength: 1, maxLength: 4 })
  .map((parts) => parts.join(' + '));
const assign = fc.tuple(ident, expr).map(([a, e]) => `${a} = ${e}`);

const freeLine = fc.oneof(
  fc.tuple(fc.nat({ max: 6 }), assign).map(([ind, s]) => ' '.repeat(ind) + s),
  fc.tuple(fc.nat({ max: 6 }), fc.string({ maxLength: 30 }).filter((s) => !/[\r\n]/.test(s))).map(([ind, s]) => `${' '.repeat(ind)}! ${s}`),
  fc.tuple(fc.nat({ max: 6 }), ident).map(([ind, a]) => `${' '.repeat(ind)}print *, ${a}`),
  fc.constantFrom('do i = 1, 10', '  end do', 'if (x > 0) then', 'end if', 'call step(x)', 'contains'),
);
const freeProgram = fc.array(freeLine, { minLength: 1, maxLength: 25 })
  .map((ls) => ['program gen', ...ls, 'end program gen'].join('\n'));

const fixedLine = fc.oneof(
  assign.filter((s) => s.length <= 66).map((s) => `      ${s.toUpperCase()}`),
  fc.string({ maxLength: 40 }).filter((s) => !/[\r\n]/.test(s)).map((s) => `C     ${s}`.trimEnd()),
  fc.constantFrom('      DO 10 I = 1, 10', '   10 CONTINUE', '      WRITE(*,*) X', '*     STAR', 'C', '      CALL STEP(X)'),
);
const fixedProgram = fc.array(fixedLine, { minLength: 1, maxLength: 25 })
  .map((ls) => ['      PROGRAM GEN', 'C     GENERATED', ...ls, '      END'].join('\n'));

describe('properties', () => {
  it('generated free-form programs are never detected as fixed form', () => {
    fc.assert(fc.property(freeProgram, (src) => detectForm(src) !== 'fixed'), { numRuns: 1000 });
  });

  it('generated fixed-form programs are never detected as free form', () => {
    fc.assert(fc.property(fixedProgram, (src) => detectForm(src) !== 'free'), { numRuns: 1000 });
  });

  it('never throws and always returns free, fixed or null', () => {
    fc.assert(fc.property(fc.string({ maxLength: 400 }), (src) => ['free', 'fixed', null].includes(detectForm(src))), { numRuns: 1000 });
  });
});
