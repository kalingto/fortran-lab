// Converter unit tests (no Docker). Execution against gfortran is in convert.integration.test.js.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { convertFortran, ConvertError } from '../src/converters/fortran/index.js';
import { toStatements } from '../src/converters/fortran/source.js';
import { tokenize } from '../src/converters/fortran/lexer.js';

const free = (body, decls = '') => `program t\n  implicit none\n${decls}\n${body}\nend program\n`;
const py = (src, form = 'free') => convertFortran(src, form).python;
const mainOf = (code) => code.slice(code.indexOf('def main'));

function expectUnsupported(src, { line, construct, code = 'UNSUPPORTED_CONSTRUCT', form = 'free' } = {}) {
  let caught;
  try { convertFortran(src, form); } catch (e) { caught = e; }
  expect(caught, 'expected a ConvertError').toBeInstanceOf(ConvertError);
  expect(caught.code).toBe(code);
  if (line !== undefined) expect(caught.line).toBe(line);
  if (construct !== undefined) expect(caught.construct).toBe(construct);
  return caught;
}

describe('source layout', () => {
  it('fixed form: comments, labels, continuation, column 72', () => {
    const src = [
      'C     COMMENT CARD',
      '*     STAR COMMENT',
      '      X = 1 +',
      '     &    2',
      '   10 CONTINUE',
      `      Y = 3${' '.repeat(61)}IGNORED`, // "IGNORED" starts in column 73
    ].join('\n');
    expect(toStatements(src, 'fixed')).toEqual([
      { text: 'X = 1 +    2', line: 3, label: null },
      { text: 'CONTINUE', line: 5, label: 10 },
      { text: 'Y = 3', line: 6, label: null },
    ]);
  });

  it('free form: & continuation, ! comments, ; separators, strings containing ! and ;', () => {
    const src = "x = 1 + &  ! comment\n    & 2; y = 3\nprint *, 'a!b;c' ! trailing\n10 continue";
    expect(toStatements(src, 'free').map((s) => [s.text, s.line, s.label])).toEqual([
      ['x = 1 +   2', 1, null], ['y = 3', 1, null], ["print *, 'a!b;c'", 3, null], ['continue', 4, 10],
    ]);
  });

  it('free form: a string continued across lines', () => {
    expect(toStatements("print *, 'abc&\n  &def'", 'free')[0].text).toBe("print *, 'abcdef'");
  });

  it('reports free-form code compiled as fixed form', () => {
    expectUnsupported('program p\nend', { form: 'fixed', code: 'SYNTAX_ERROR', line: 1 });
  });
});

describe('lexer', () => {
  it('reads Fortran numbers, kinds, dot-operators and strings', () => {
    const t = tokenize("x = 1.5D-3 + 2.0_dp .eq. 1.eq.2 .and. 'it''s' // \"q\"", 1);
    expect(t.map((k) => [k.t, k.v])).toEqual([
      ['name', 'x'], ['op', '='], ['real', '1.5'], ['op', '+'], ['real', '2.0'], ['op', '=='],
      ['int', '1'], ['op', '=='], ['int', '2'], ['op', '.and.'], ['string', "it's"], ['op', '//'], ['string', 'q'], ['eof', null],
    ]);
    expect(t[2].exp).toBe('D-3');
    expect(t[4].kind).toBe('dp');
  });
});

describe('expressions', () => {
  const decl = '  integer :: i, j, n\n  double precision :: x, y\n  real :: r';
  const line = (stmt) => mainOf(py(free(`  ${stmt}`, decl))).split('\n').find((l) => l.includes(stmt.split('=')[0].trim().split('(')[0]) && l.includes(' = ') && !/ = (0|0\.0)$/.test(l))?.trim();

  it.each([
    ['i = j / n', 'i = _idiv(j, n)'],
    ['x = x / y', 'x = x / y'],
    ['x = i / 2', 'x = float(_idiv(i, 2))'],
    ['i = 2 ** (-1)', 'i = _ipow(2, -1)'],
    ['i = j ** 2', 'i = j ** 2'],
    ['x = x ** 2', 'x = x ** 2'],
    ['x = x ** 1.5d0', 'x = _rpow(x, 1.5)'],
    ['x = -x ** 2', 'x = -x ** 2'],
    ['x = (-x) ** 2', 'x = (-x) ** 2'],
    ['i = mod(j, n)', 'i = _imod(j, n)'],
    ['x = mod(x, y)', 'x = np.fmod(x, y)'],
    ['i = nint(x)', 'i = _nint(x)'],
    ['i = x', 'i = int(x)'],
    ['x = 0.25', 'x = 0.25'],
    ['x = 0.1', 'x = 0.10000000149011612'],
    ['x = 0.1d0', 'x = 0.1'],
    ['x = 6.02d23', 'x = 6.02e23'],
    ['x = max(x, y, 1.0d0)', 'x = max(x, y, 1.0)'],
    ['x = sqrt(x) + atan2(y, x)', 'x = np.sqrt(x) + np.arctan2(y, x)'],
  ])('%s  ->  %s', (fortran, python) => {
    expect(line(fortran)).toBe(python);
  });

  it('warns that single-precision constants keep their single-precision value', () => {
    const r = convertFortran(free('  x = 0.1', '  double precision :: x'));
    expect(r.warnings.join(' ')).toMatch(/0\.10000000149011612/);
  });

  it('logical and relational operators', () => {
    const code = mainOf(py(free('  l = .not. (i < j .and. x /= y) .or. i == 3', '  integer :: i, j\n  real(8) :: x, y\n  logical :: l')));
    expect(code).toContain('l = not (i < j and x != y) or i == 3');
  });

  it('.NOT. of a parenthesised expression keeps the NOT (found by the fixture tests)', () => {
    const code = py(free('  print *, .not. (x > 3d0), -(x * x)', '  real(8) :: x'));
    expect(code).toContain('_wl(not (x > 3.0), -(x * x))');
  });

  it('string comparison ignores trailing blanks, like Fortran', () => {
    expect(py(free("  l = s == 'ab'", "  character(len=5) :: s\n  logical :: l"))).toContain("l = s.rstrip(' ') == 'ab'.rstrip(' ')");
  });
});

describe('arrays', () => {
  it('maps 1-based subscripts and custom lower bounds', () => {
    const code = py(free('  a(i) = b(i) + c(i, 2)\n  d(0) = 1.0d0', '  integer :: i\n  real(8) :: a(10), b(-5:5), c(3, 4), d(0:9)'));
    expect(code).toContain('a[i - 1] = b[i + 5] + c[i - 1, 1]');
    expect(code).toContain('d[0] = 1.0');
    expect(code).toContain("b = np.zeros(11, dtype=np.float64, order='F')");
    expect(code).toContain("c = np.zeros((3, 4), dtype=np.float64, order='F')");
  });

  it('maps sections, strides and negative strides', () => {
    const code = py(free('  a(2:5) = 0\n  b = a(::2)\n  c = a(5:1:-1)\n  m(:, 2) = 1', '  real(8) :: a(10), b(5), c(5), m(3, 3)'));
    expect(code).toContain('a[1:5] = 0');
    expect(code).toContain('b[...] = a[::2]');
    expect(code).toContain('c[...] = a[_rsl(4, 0, -1)]');
    expect(code).toContain('m[:, 1] = 1');
  });

  it('whole-array assignment updates in place so arguments see the change', () => {
    expect(py(free('  a = a + 1.0d0', '  real(8) :: a(3)'))).toContain('a[...] = a + 1.0');
  });

  it('array constructors and implied-DO', () => {
    const code = py(free('  a = [1.0d0, 2.0d0, x]\n  print *, (a(i), i = 1, 3)', '  integer :: i\n  real(8) :: a(3), x'));
    expect(code).toContain('a[...] = np.array([1.0, 2.0, x], dtype=np.float64)');
    expect(code).toContain('_wl(*(a[i - 1] for i in range(1, 4)))');
  });
});

describe('control flow', () => {
  it('F77 labelled DO loops, including two loops sharing one label', () => {
    const src = [
      '      PROGRAM P', '      INTEGER I, J, N', '      N = 0',
      '      DO 10 I = 1, 3', '      DO 10 J = 1, 2', '      N = N + I*J', '   10 CONTINUE',
      '      WRITE(*,*) N', '      END',
    ].join('\n');
    expect(mainOf(py(src, 'fixed'))).toContain([
      '    for i in range(1, 4):',
      '        for j in range(1, 3):',
      '            n = n + i * j',
      '    _wl(n)',
    ].join('\n'));
  });

  it('IF / ELSE IF / ELSE, one-line IF, EXIT, CYCLE, DO WHILE', () => {
    const code = mainOf(py(free([
      '  do while (i < 10)', '    i = i + 1', '    if (i == 2) cycle', '    if (i > 8) then', '      exit',
      '    else if (i > 5) then', '      j = 1', '    else', '      j = 2', '    end if', '  end do',
    ].join('\n'), '  integer :: i, j')));
    expect(code).toContain([
      '    while i < 10:', '        i = i + 1', '        if i == 2:', '            continue', '        if i > 8:', '            break',
      '        elif i > 5:', '            j = 1', '        else:', '            j = 2',
    ].join('\n'));
  });

  it('negative and run-time DO steps', () => {
    const code = py(free('  do i = 10, 1, -2\n  end do\n  do i = 1, n, k\n  end do', '  integer :: i, n, k'));
    expect(code).toContain('for i in range(10, 0, -2):');
    expect(code).toContain('for i in _range(1, n, k):');
  });

  it('sets the DO variable after the loop the Fortran way when it is used later', () => {
    const code = mainOf(py(free('  do i = 1, 3\n  end do\n  print *, i', '  integer :: i')));
    expect(code).toContain('    else:\n        i = max(1, 4)');
  });

  it('STOP and ERROR STOP', () => {
    const code = py(free("  stop\n  error stop 'bad'", ''));
    expect(code).toContain('_stop(None)');
    expect(code).toContain("_stop('bad', error=True)");
  });
});

describe('procedures', () => {
  it('subroutines return the scalar arguments they change; callers assign them back', () => {
    const src = `program p
  implicit none
  real(8) :: a, b
  integer :: n
  a = 1d0; n = 0
  call bump(a, b, n)
contains
  subroutine bump(x, y, k)
    real(8), intent(inout) :: x
    real(8), intent(out) :: y
    integer :: k
    x = x + 1d0
    y = 2d0 * x
    k = k + 1
  end subroutine
end program`;
    const code = py(src);
    expect(code).toContain('return x, y, k');
    expect(code).toContain('a, b, n = bump(a, b, n)');
  });

  it('internal procedures that assign host variables declare them nonlocal', () => {
    const src = 'program p\n  integer :: count\n  count = 0\n  call tick()\ncontains\n  subroutine tick()\n    count = count + 1\n  end subroutine\nend program';
    expect(py(src)).toContain('        nonlocal count\n        count = count + 1');
  });

  it('functions: result clause, function-name result, typed prefix, external units', () => {
    const src = `program p
  implicit none
  double precision :: f2, x
  x = f1(2d0) + f2(3d0)
contains
  pure function f1(a) result(r)
    double precision, intent(in) :: a
    double precision :: r
    r = a * a
  end function
end program
double precision function f2(a)
  double precision a
  f2 = a + 1d0
end function`;
    const code = py(src);
    expect(code).toMatch(/def f2\(a\):[\s\S]*f2_result = a \+ 1\.0[\s\S]*return f2_result/);
    expect(code).toMatch(/def f1\(a\):[\s\S]*r = a \* a[\s\S]*return r/);
    expect(code).toContain('x = f1(2.0) + f2(3.0)');
  });

  it('a type declaration of an external function is not a variable (found by the fixture tests)', () => {
    const code = py('program p\n  implicit none\n  real(8) :: f\n  print *, f(2d0)\nend program\nreal(8) function f(x)\n  real(8) :: x\n  f = x\nend function');
    expect(mainOf(code)).not.toMatch(/^\s+f = /m);
    expect(code).toContain('_wl(f(2.0))');
  });

  it('IMPLICIT typing rules, including IMPLICIT DOUBLE PRECISION (A-H, O-Z)', () => {
    const src = '      PROGRAM P\n      IMPLICIT DOUBLE PRECISION (A-H, O-Z)\n      X = 1.5D0\n      K = 7 / 2\n      WRITE(*,*) X, K\n      END';
    const code = mainOf(py(src, 'fixed'));
    expect(code).toContain('x = 0.0');
    expect(code).toContain('k = _idiv(7, 2)');
  });

  it('IMPLICIT NONE rejects undeclared variables with the line number', () => {
    expectUnsupported('program p\n  implicit none\n  x = 1\nend program', { line: 3, code: 'SYNTAX_ERROR' });
  });

  it('avoids clashes with Python keywords and builtins', () => {
    const code = py(free('  lambda = 1\n  print = 2\n  sum = lambda + print', '  integer :: lambda, print, sum'));
    expect(code).toContain('sum_ = lambda_ + print_');
  });
});

describe('output', () => {
  it('list-directed, string formats and FORMAT labels', () => {
    const src = '      PROGRAM P\n      X = 1.0\n      PRINT *, X\n      PRINT \'(F8.3)\', X\n      WRITE(*,100) X\n  100 FORMAT(1P,E14.6)\n      END';
    const code = py(src, 'fixed');
    expect(code).toContain('_wl(x)');
    expect(code).toContain("_wf('(F8.3)', x)");
    expect(code).toContain("_wf('(1P,E14.6)', x)");
  });

  it('F77 CHARACTER length after the name (found by the fixture tests)', () => {
    const code = py('      PROGRAM P\n      CHARACTER TITLE*12, A*3\n      TITLE = \'RUN\'\n      END', 'fixed');
    expect(code).toContain("title = ' ' * 12");
    expect(code).toContain("a = ' ' * 3");
    expect(code).toContain("title = _pad('RUN', 12)");
  });

  it('only includes the helpers a program uses', () => {
    const code = py(free('  print *, 1'));
    expect(code).toContain('def _wl(');
    expect(code).not.toContain('def _wf(');
    expect(code).not.toContain('def _idiv(');
  });
});

describe('unsupported constructs are reported with line and construct (R5.4)', () => {
  it.each([
    ['  goto 10', 'GOTO', 3],
    ['  common /blk/ x', 'COMMON blocks', 3],
    ['  read *, x', 'READ (there is no keyboard input in the sandbox)', 3],
    ['  select case (i)', 'SELECT CASE', 3],
    ["  open(10, file='x')", 'file I/O (OPEN)', 3],
    ["  write(10, *) 1", 'WRITE to a file', 3],
    ['  allocate(a(10))', 'ALLOCATE', 3],
  ])('%s', (stmt, construct, line) => {
    expectUnsupported(`program p\n  implicit none\n${stmt}\nend program`, { construct, line });
  });

  it.each([
    ['  real(8), allocatable :: a(:)', 'ALLOCATABLE'],
    ['  complex :: z', null],
    ['  real(16) :: q', 'quad precision'],
  ])('%s', (decl, construct) => {
    const e = expectUnsupported(`program p\n  implicit none\n${decl}\nend program`, construct ? { construct } : { code: 'SYNTAX_ERROR' });
    expect(e.line).toBe(3);
  });

  it('modules', () => {
    expectUnsupported('module m\nend module\nprogram p\nend program', { construct: 'modules', line: 1 });
  });

  it('F77 statement functions', () => {
    expectUnsupported('      PROGRAM P\n      F(X) = X**2\n      Y = F(2.0)\n      END', { construct: 'statement function', form: 'fixed', line: 2 });
  });

  it('passing an array element to an array argument (sequence association)', () => {
    const src = 'program p\n  real(8) :: a(10)\n  call s(a(3))\ncontains\n  subroutine s(x)\n    real(8) :: x(5)\n    x(1) = 0d0\n  end subroutine\nend program';
    expectUnsupported(src, { construct: 'sequence association', line: 3 });
  });

  it('unknown functions', () => {
    expectUnsupported(free('  x = bessel_j0(1d0)', '  real(8) :: x'), { construct: 'BESSEL_J0', line: 4 });
  });

  it('never returns partial code: one bad statement fails the whole conversion', () => {
    expect(() => convertFortran(free('  print *, 1\n  goto 5\n  print *, 2'))).toThrow(ConvertError);
  });
});

// ------------------------------------------------------------ properties (R5.4)

const nameArb = fc.constantFrom('x', 'y', 'i', 'n', 'a', 'k', 'dt', 'v');
const tokenArb = fc.oneof(
  nameArb, fc.constantFrom('=', '+', '-', '*', '/', '**', '(', ')', ',', ':', '::', '.and.', '.eq.', "'s'", '1', '2.5d0', '1e3', '&', ';', '!c', '[', ']', '%', '(/', '/)'),
  fc.constantFrom('do', 'end', 'if', 'then', 'else', 'print', 'write', 'call', 'real', 'integer', 'program', 'subroutine', 'function', 'contains', 'implicit', 'none', 'parameter', 'dimension', 'format', 'exit', 'cycle', 'stop', 'return', 'continue', 'goto', 'while'),
);
const soupLine = fc.array(tokenArb, { maxLength: 10 }).map((t) => t.join(' '));
const soupProgram = fc.array(soupLine, { maxLength: 12 }).map((ls) => ['program soup', ...ls, 'end program'].join('\n'));

describe('properties', () => {
  it('any input either converts or throws ConvertError, never another kind of error', () => {
    fc.assert(fc.property(
      fc.oneof(fc.string({ maxLength: 300 }), soupProgram),
      fc.constantFrom('free', 'fixed'),
      (src, form) => {
        try {
          const r = convertFortran(src, form);
          return typeof r.python === 'string' && r.python.includes('def main') && Array.isArray(r.warnings);
        } catch (e) {
          if (e instanceof ConvertError) return typeof e.message === 'string' && e.message.length > 0;
          throw e;
        }
      },
    ), { numRuns: 3000 });
  });

  it('conversion is deterministic', () => {
    fc.assert(fc.property(soupProgram, (src) => {
      let a; let b;
      try { a = convertFortran(src).python; } catch (e) { a = e.message; }
      try { b = convertFortran(src).python; } catch (e) { b = e.message; }
      return a === b;
    }), { numRuns: 300 });
  });
});
