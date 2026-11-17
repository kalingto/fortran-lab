// Stage 3: statements + tokens -> syntax tree (program units, statements, expressions).
import { ConvertError, toStatements } from './source.js';
import { tokenize } from './lexer.js';

const TYPE_WORDS = new Set(['integer', 'real', 'double', 'doubleprecision', 'logical', 'character', 'complex']);
const UNSUPPORTED_STATEMENTS = {
  goto: 'GOTO', go: 'GO TO', common: 'COMMON blocks', equivalence: 'EQUIVALENCE', entry: 'ENTRY',
  module: 'modules', type: 'derived types', allocate: 'ALLOCATE', deallocate: 'DEALLOCATE',
  read: 'READ (there is no keyboard input in the sandbox)', open: 'file I/O (OPEN)', close: 'file I/O (CLOSE)',
  inquire: 'file I/O (INQUIRE)', rewind: 'file I/O (REWIND)', backspace: 'file I/O (BACKSPACE)',
  select: 'SELECT CASE', where: 'WHERE', forall: 'FORALL', interface: 'INTERFACE blocks',
  pointer: 'pointers', nullify: 'pointers', block: 'BLOCK constructs', associate: 'ASSOCIATE',
  assign: 'ASSIGN', pause: 'PAUSE', namelist: 'NAMELIST', data: 'DATA statements', external: 'EXTERNAL',
  intrinsic: 'INTRINSIC statements', save: null, // SAVE is accepted and ignored (see below)
};

class TokenStream {
  constructor(toks, line) { this.toks = toks; this.i = 0; this.line = line; }
  peek(k = 0) { return this.toks[this.i + k]; }
  next() { return this.toks[this.i++]; }
  atEnd() { return this.peek().t === 'eof'; }
  is(v, k = 0) { const t = this.peek(k); return t.t !== 'string' && t.v === v; }
  isName(v, k = 0) { const t = this.peek(k); return t.t === 'name' && (v === undefined || t.v === v); }
  accept(v) { if (this.is(v)) { this.i += 1; return true; } return false; }
  expect(v, what = `"${v}"`) {
    if (!this.accept(v)) this.fail(`expected ${what}`);
  }
  name(what = 'a name') {
    const t = this.peek();
    if (t.t !== 'name') this.fail(`expected ${what}`);
    this.i += 1;
    return t.v;
  }
  done() { if (!this.atEnd()) this.fail(`unexpected "${this.peek().raw ?? this.peek().v}"`); }
  fail(msg) { throw new ConvertError(msg, { line: this.line, code: 'SYNTAX_ERROR' }); }
}

// ---------------------------------------------------------------- expressions

const BINARY_LEVELS = [
  { ops: ['.eqv.', '.neqv.'] },
  { ops: ['.or.'] },
  { ops: ['.and.'] },
  { unary: '.not.' },
  { ops: ['==', '/=', '<', '<=', '>', '>='], nonAssoc: true },
  { ops: ['//'] },
  { ops: ['+', '-'], unaryPrefix: true },
  { ops: ['*', '/'] },
];

function parseExpr(ts, level = 0) {
  if (level === BINARY_LEVELS.length) return parsePower(ts);
  const L = BINARY_LEVELS[level];
  if (L.unary) {
    if (ts.accept(L.unary)) return { e: 'un', op: L.unary, x: parseExpr(ts, level) };
    return parseExpr(ts, level + 1);
  }
  let left;
  if (L.unaryPrefix && (ts.is('+') || ts.is('-'))) {
    const op = ts.next().v;
    left = { e: 'un', op, x: parseExpr(ts, level + 1) };
  } else {
    left = parseExpr(ts, level + 1);
  }
  while (L.ops.some((o) => ts.is(o))) {
    const op = ts.next().v;
    const right = parseExpr(ts, level + 1);
    left = { e: 'bin', op, l: left, r: right };
    if (L.nonAssoc) break;
  }
  return left;
}

// ** is right-associative and binds tighter than unary minus: -a**2 == -(a**2)
function parsePower(ts) {
  const base = parsePrimary(ts);
  if (ts.accept('**')) {
    const exponent = (ts.is('-') || ts.is('+')) ? { e: 'un', op: ts.next().v, x: parsePower(ts) } : parsePower(ts);
    return { e: 'bin', op: '**', l: base, r: exponent };
  }
  return base;
}

function parseArgs(ts, close = ')') {
  const args = [];
  if (ts.accept(close)) return args;
  do {
    if (ts.isName() && ts.is('=', 1)) {
      const name = ts.name();
      ts.next();
      args.push({ e: 'kwarg', name, value: parseExpr(ts) });
    } else {
      args.push(parseSubscript(ts));
    }
  } while (ts.accept(','));
  ts.expect(close);
  return args;
}

// expr | [lo]:[hi][:stride]   ("::" is lexed as one token, as in a(::2) or a(1::2))
function parseSubscript(ts) {
  if (ts.is('::')) { ts.next(); return { e: 'range', lo: null, hi: null, stride: parseExpr(ts) }; }
  const startsRange = ts.is(':');
  const lo = startsRange ? null : parseExpr(ts);
  if (ts.is('::')) { ts.next(); return { e: 'range', lo, hi: null, stride: parseExpr(ts) }; }
  if (!ts.is(':')) return lo;
  ts.next();
  const hi = (ts.is(',') || ts.is(')') || ts.is(':')) ? null : parseExpr(ts);
  let stride = null;
  if (ts.accept(':')) stride = parseExpr(ts);
  return { e: 'range', lo, hi, stride };
}

function parsePrimary(ts) {
  const t = ts.peek();
  if (t.t === 'int') { ts.next(); return { e: 'int', v: t.v, kind: t.kind }; }
  if (t.t === 'real') { ts.next(); return { e: 'real', text: t.v, exp: t.exp, kind: t.kind }; }
  if (t.t === 'string') { ts.next(); return { e: 'str', v: t.v }; }
  if (t.t === 'logical') { ts.next(); return { e: 'logical', v: t.v }; }
  if (t.t === 'op' && (t.v === '-' || t.v === '+')) { ts.next(); return { e: 'un', op: t.v, x: parsePower(ts) }; }
  if (t.t === 'name') {
    ts.next();
    if (ts.accept('%')) ts.fail('derived types (%) are not supported');
    if (ts.accept('(')) {
      const args = parseArgs(ts);
      if (ts.is('(')) ts.fail('substrings and chained references are not supported');
      return { e: 'call', name: t.v, args };
    }
    return { e: 'name', name: t.v };
  }
  if (ts.accept('(/')) return { e: 'array', items: parseItemList(ts, '/)') };
  if (ts.accept('[')) return { e: 'array', items: parseItemList(ts, ']') };
  if (ts.accept('(')) {
    // (expr), complex constant (unsupported), or implied-do (only valid in item lists)
    const inner = parseExpr(ts);
    if (ts.is(',')) ts.fail('implied-DO loops and complex numbers are only supported in PRINT/WRITE lists and array constructors');
    ts.expect(')');
    return { e: 'paren', x: inner };
  }
  ts.fail(t.t === 'eof' ? 'expression ends too early' : `unexpected "${t.raw ?? t.v}" in expression`);
  return null;
}

/** Items of an output list or array constructor; supports implied-DO: (x(i), i = 1, n) */
function parseItemList(ts, close) {
  const items = [];
  if (close && ts.accept(close)) return items;
  do {
    items.push(parseItem(ts));
  } while (ts.accept(','));
  if (close) ts.expect(close);
  return items;
}

function parseItem(ts) {
  if (!ts.is('(')) return parseExpr(ts);
  // Look ahead for an implied-DO: '(' items ',' name '=' ...
  const save = ts.i;
  ts.next();
  const inner = [];
  for (;;) {
    if (ts.isName() && ts.is('=', 1)) {
      const v = ts.name();
      ts.next();
      const start = parseExpr(ts);
      ts.expect(',');
      const end = parseExpr(ts);
      const step = ts.accept(',') ? parseExpr(ts) : null;
      ts.expect(')');
      if (!inner.length) ts.fail('empty implied-DO');
      return { e: 'impdo', items: inner, v, start, end, step };
    }
    inner.push(parseItem(ts));
    if (!ts.accept(',')) break;
  }
  // Not an implied-DO: re-parse as an ordinary expression starting with '('
  ts.i = save;
  return parseExpr(ts);
}

// ---------------------------------------------------------------- declarations

function parseTypeSpec(ts) {
  let base = ts.name();
  let kind = null;
  let len = null;
  if (base === 'double' || base === 'doubleprecision') {
    if (base === 'double') { if (!ts.isName('precision')) ts.fail('expected PRECISION'); ts.next(); }
    return { base: 'real', kind: { e: 'int', v: '8' } };
  }
  if (base === 'complex') ts.fail('COMPLEX numbers are not supported');
  if (ts.accept('(')) {
    if (base === 'character') {
      if (ts.isName('len') && ts.is('=', 1)) { ts.next(); ts.next(); }
      len = ts.accept('*') ? { e: 'star' } : parseExpr(ts);
      if (ts.accept(',')) { if (ts.isName('kind')) { ts.next(); ts.expect('='); } parseExpr(ts); }
    } else {
      if (ts.isName('kind') && ts.is('=', 1)) { ts.next(); ts.next(); }
      kind = parseExpr(ts);
    }
    ts.expect(')');
  } else if (ts.accept('*')) {
    // F77 style: REAL*8, INTEGER*4, CHARACTER*10
    const n = ts.next();
    if (n.t !== 'int' && !(n.t === 'op' && n.v === '(')) ts.fail('expected a size after *');
    if (base === 'character') len = { e: 'int', v: n.v };
    else kind = { e: 'int', v: n.v };
  }
  if (base === 'character' && !len) len = { e: 'int', v: '1' };
  if (!['integer', 'real', 'logical', 'character'].includes(base)) ts.fail(`unknown type ${base}`);
  return { base, kind, len };
}

function parseDims(ts) {
  ts.expect('(');
  const dims = [];
  do {
    if (ts.accept('*')) { dims.push({ assumedSize: true }); continue; }
    if (ts.is(':')) {
      ts.next();
      dims.push({ assumedShape: true });
      continue;
    }
    const a = parseExpr(ts);
    if (ts.accept(':')) {
      if (ts.is(',') || ts.is(')')) dims.push({ lo: a, assumedShape: true });
      else if (ts.accept('*')) dims.push({ lo: a, assumedSize: true });
      else dims.push({ lo: a, hi: parseExpr(ts) });
    } else dims.push({ lo: { e: 'int', v: '1' }, hi: a });
  } while (ts.accept(','));
  ts.expect(')');
  return dims;
}

function parseDeclaration(ts, line) {
  const type = parseTypeSpec(ts);
  const attrs = { parameter: false, dimension: null, intent: null };
  while (ts.accept(',')) {
    const a = ts.name('an attribute');
    if (a === 'parameter') attrs.parameter = true;
    else if (a === 'dimension') attrs.dimension = parseDims(ts);
    else if (a === 'intent') {
      ts.expect('(');
      let intent = ts.name('in, out or inout');
      if (intent === 'in' && ts.isName('out')) { ts.next(); intent = 'inout'; }
      ts.expect(')');
      attrs.intent = intent;
    } else if (a === 'save' || a === 'target' || a === 'contiguous' || a === 'value' || a === 'volatile') { /* no effect in Python */ }
    else if (a === 'allocatable') throw new ConvertError('allocatable arrays are not supported', { line, construct: 'ALLOCATABLE' });
    else if (a === 'pointer') throw new ConvertError('pointers are not supported', { line, construct: 'POINTER' });
    else if (a === 'optional') throw new ConvertError('optional arguments are not supported', { line, construct: 'OPTIONAL' });
    else if (a === 'external' || a === 'intrinsic') throw new ConvertError(`${a.toUpperCase()} is not supported`, { line, construct: a.toUpperCase() });
    else ts.fail(`unknown attribute ${a}`);
  }
  ts.accept('::');
  const entities = [];
  do {
    const name = ts.name('a variable name');
    const dims = ts.is('(') ? parseDims(ts) : null;
    let len = null;
    if (ts.accept('*')) len = ts.accept('(') ? (ts.accept('*') ? { e: 'star' } : parseExpr(ts)) : { e: 'int', v: ts.next().v };
    if (len && ts.is(')')) ts.next();
    let init = null;
    if (ts.accept('=')) init = parseExpr(ts);
    else if (ts.is('/')) throw new ConvertError('DATA-style initialisation (/.../) is not supported', { line, construct: 'DATA' });
    entities.push({ name, dims, len, init });
  } while (ts.accept(','));
  ts.done();
  return { k: 'decl', type, attrs, entities, line };
}

function parseImplicit(ts, line) {
  if (ts.isName('none')) { ts.next(); ts.done(); return { k: 'implicit', none: true, line }; }
  const rules = [];
  do {
    const type = parseTypeSpec(ts);
    ts.expect('(');
    const letters = [];
    do {
      const a = ts.name('a letter');
      const b = ts.accept('-') ? ts.name('a letter') : a;
      letters.push([a, b]);
    } while (ts.accept(','));
    ts.expect(')');
    rules.push({ type, letters });
  } while (ts.accept(','));
  ts.done();
  return { k: 'implicit', none: false, rules, line };
}

// ---------------------------------------------------------------- statements

function isAssignment(ts) {
  if (!ts.isName()) return false;
  let j = 1;
  if (ts.is('(', j)) {
    let depth = 0;
    for (; ts.peek(j).t !== 'eof'; j += 1) {
      if (ts.is('(', j) || ts.is('(/', j)) depth += 1;
      else if (ts.is(')', j) || ts.is('/)', j)) { depth -= 1; if (depth === 0) { j += 1; break; } }
    }
  }
  return ts.is('=', j);
}

function parseOutput(ts, line, keyword) {
  let fmt;
  if (keyword === 'print') {
    fmt = parseFormatSpec(ts, line);
    if (!ts.accept(',') && !ts.atEnd()) ts.fail('expected "," after the format');
  } else {
    ts.expect('(');
    let unit = null;
    let pos = 0;
    do {
      let key = null;
      if (ts.isName() && ts.is('=', 1)) { key = ts.name(); ts.next(); }
      key ??= pos === 0 ? 'unit' : pos === 1 ? 'fmt' : 'other';
      if (key === 'unit') {
        unit = ts.accept('*') ? '*' : parseExpr(ts);
        if (unit !== '*' && !(unit.e === 'int' && unit.v === '6')) {
          throw new ConvertError('only WRITE to the screen (unit * or 6) is supported', { line, construct: 'WRITE to a file' });
        }
      } else if (key === 'fmt') fmt = parseFormatSpec(ts, line);
      else throw new ConvertError(`WRITE option ${key.toUpperCase()}= is not supported`, { line, construct: `WRITE(${key}=)` });
      pos += 1;
    } while (ts.accept(','));
    ts.expect(')');
    if (!unit) ts.fail('WRITE needs a unit');
    if (!fmt) throw new ConvertError('unformatted WRITE is not supported', { line, construct: 'unformatted WRITE' });
    ts.accept(',');
  }
  const items = ts.atEnd() ? [] : parseItemList(ts, null);
  ts.done();
  return { k: 'print', fmt, items, line };
}

function parseFormatSpec(ts, line) {
  if (ts.accept('*')) return { star: true };
  const t = ts.peek();
  if (t.t === 'string') { ts.next(); return { string: t.v }; }
  if (t.t === 'int') { ts.next(); return { label: Number(t.v) }; }
  throw new ConvertError('a format must be *, a string, or a FORMAT label', { line, construct: 'format variable' });
}

/** @returns {object} a statement node, or a block marker for the structure builder */
function parseStatement(stmt) {
  const { text, line } = stmt;
  const fmt = /^\s*format\s*(\(.*\))\s*$/is.exec(text);
  if (fmt) {
    if (stmt.label === null) throw new ConvertError('FORMAT needs a statement label', { line, code: 'SYNTAX_ERROR' });
    return { k: 'format', label: stmt.label, spec: fmt[1], line };
  }
  const ts = new TokenStream(tokenize(text, line), line);
  const first = ts.peek();
  if (first.t !== 'name') ts.fail(`a statement cannot start with "${first.raw ?? first.v}"`);

  if (isAssignment(ts)) {
    const target = parsePrimary(ts);
    if (target.e !== 'name' && target.e !== 'call') ts.fail('cannot assign to this');
    ts.expect('=');
    const value = parseExpr(ts);
    ts.done();
    return { k: 'assign', target, value, line };
  }

  const kw = ts.name();
  const word2 = ts.peek().t === 'name' ? ts.peek().v : null;

  // END, END DO, ENDIF, END PROGRAM name ...
  if (kw === 'end' || /^end(do|if|program|subroutine|function)$/.test(kw)) {
    let what = kw === 'end' ? (word2 ?? '') : kw.slice(3);
    if (kw === 'end' && word2) ts.next();
    if (!ts.atEnd() && ts.isName()) ts.next(); // optional unit name
    ts.done();
    if (['select', 'where', 'forall', 'type', 'module', 'interface', 'block', 'associate'].includes(what)) what = 'unsupported';
    return { k: 'end', what, line };
  }
  if (kw === 'enddo') return { k: 'end', what: 'do', line };

  if (UNSUPPORTED_STATEMENTS[kw] !== undefined && UNSUPPORTED_STATEMENTS[kw] !== null && !(kw === 'type' && ts.is('('))) {
    throw new ConvertError(`not supported: ${UNSUPPORTED_STATEMENTS[kw]}`, { line, construct: UNSUPPORTED_STATEMENTS[kw] });
  }

  switch (kw) {
    case 'program': { const name = ts.name(); ts.done(); return { k: 'unit', kind: 'program', name, args: [], line }; }
    case 'subroutine': return parseUnitHeader(ts, 'subroutine', {}, null, line);
    case 'function': return parseUnitHeader(ts, 'function', {}, null, line);
    case 'pure': case 'elemental': case 'recursive': case 'impure':
      return parsePrefixedUnit(ts, kw, line);
    case 'contains': ts.done(); return { k: 'contains', line };
    case 'implicit': return parseImplicit(ts, line);
    case 'use': {
      ts.accept(',');
      if (ts.isName('intrinsic')) { ts.next(); }
      ts.accept('::');
      const mod = ts.name();
      if (mod !== 'iso_fortran_env') throw new ConvertError(`USE ${mod}: only iso_fortran_env is supported`, { line, construct: `USE ${mod}` });
      let only = null;
      if (ts.accept(',')) {
        if (!ts.isName('only')) ts.fail('expected ONLY');
        ts.next(); ts.expect(':');
        only = [];
        do { only.push(ts.name()); } while (ts.accept(','));
      }
      ts.done();
      return { k: 'use', module: mod, only, line };
    }
    case 'parameter': {
      ts.expect('(');
      const items = [];
      do {
        const name = ts.name();
        ts.expect('=');
        items.push({ name, value: parseExpr(ts) });
      } while (ts.accept(','));
      ts.expect(')');
      ts.done();
      return { k: 'parameterStmt', items, line };
    }
    case 'dimension': {
      ts.accept('::');
      const items = [];
      do { items.push({ name: ts.name(), dims: parseDims(ts) }); } while (ts.accept(','));
      ts.done();
      return { k: 'dimensionStmt', items, line };
    }
    case 'save': return { k: 'nop', line };
    case 'do': return parseDo(ts, line, stmt);
    case 'if': return parseIf(ts, line, stmt);
    case 'else': {
      if (ts.isName('if')) { ts.next(); return parseElseIf(ts, line); }
      ts.done();
      return { k: 'else', line };
    }
    case 'elseif': return parseElseIf(ts, line);
    case 'exit': case 'cycle': {
      if (!ts.atEnd()) throw new ConvertError(`${kw.toUpperCase()} with a construct name is not supported`, { line, construct: `named ${kw.toUpperCase()}` });
      return { k: kw, line };
    }
    case 'continue': ts.done(); return { k: 'continue', line };
    case 'return': ts.done(); return { k: 'return', line };
    case 'stop': return { k: 'stop', code: ts.atEnd() ? null : parseExpr(ts), error: false, line };
    case 'error': {
      if (!ts.isName('stop')) ts.fail('expected STOP');
      ts.next();
      return { k: 'stop', code: ts.atEnd() ? null : parseExpr(ts), error: true, line };
    }
    case 'errorstop': return { k: 'stop', code: ts.atEnd() ? null : parseExpr(ts), error: true, line };
    case 'call': {
      const name = ts.name('a subroutine name');
      const args = ts.accept('(') ? parseArgs(ts) : [];
      ts.done();
      return { k: 'call', name, args, line };
    }
    case 'print': case 'write': return parseOutput(ts, line, kw);
    default:
      if (TYPE_WORDS.has(kw)) {
        if (/^(integer|real|double|doubleprecision|logical|character)$/.test(kw) && (ts.isName('function') || isTypedFunctionHeader(ts))) {
          ts.i = 0;
          const type = parseTypeSpec(ts);
          return parsePrefixedUnit(ts, null, line, type);
        }
        ts.i = 0;
        return parseDeclaration(ts, line);
      }
      throw new ConvertError(`unknown statement "${kw}"`, { line, construct: kw.toUpperCase(), code: 'SYNTAX_ERROR' });
  }
}

function isTypedFunctionHeader(ts) {
  // real(dp) function f(x)   /  double precision function f(x)
  for (let j = 0; ts.peek(j).t !== 'eof'; j += 1) if (ts.isName('function', j)) return true;
  return false;
}

function parsePrefixedUnit(ts, firstPrefix, line, typeSpec = null) {
  const prefix = {};
  if (firstPrefix) prefix[firstPrefix] = true;
  let type = typeSpec;
  for (;;) {
    if (ts.isName('pure') || ts.isName('elemental') || ts.isName('recursive') || ts.isName('impure')) { prefix[ts.next().v] = true; continue; }
    if (!type && ts.isName() && TYPE_WORDS.has(ts.peek().v)) { type = parseTypeSpec(ts); continue; }
    break;
  }
  const kind = ts.name();
  if (kind !== 'function' && kind !== 'subroutine') ts.fail('expected FUNCTION or SUBROUTINE');
  return parseUnitHeader(ts, kind, prefix, type, line);
}

function parseUnitHeader(ts, kind, prefix, type, line) {
  const name = ts.name();
  const args = [];
  if (ts.accept('(')) {
    if (!ts.accept(')')) {
      do {
        if (ts.accept('*')) throw new ConvertError('alternate returns are not supported', { line, construct: 'alternate return' });
        args.push(ts.name('an argument name'));
      } while (ts.accept(','));
      ts.expect(')');
    }
  }
  let result = null;
  if (ts.isName('result')) { ts.next(); ts.expect('('); result = ts.name(); ts.expect(')'); }
  ts.done();
  return { k: 'unit', kind, name, args, result, prefix, type, line };
}

function parseDo(ts, line, stmt) {
  let label = null;
  if (ts.peek().t === 'int') { label = Number(ts.next().v); ts.accept(','); }
  if (ts.atEnd()) return { k: 'block', block: 'doforever', label, line };
  if (ts.isName('while')) {
    ts.next();
    ts.expect('(');
    const cond = parseExpr(ts);
    ts.expect(')');
    ts.done();
    return { k: 'block', block: 'dowhile', cond, label, line };
  }
  if (ts.isName('concurrent')) throw new ConvertError('DO CONCURRENT is not supported', { line, construct: 'DO CONCURRENT' });
  const v = ts.name('a loop variable');
  ts.expect('=');
  const start = parseExpr(ts);
  ts.expect(',');
  const end = parseExpr(ts);
  const step = ts.accept(',') ? parseExpr(ts) : null;
  ts.done();
  void stmt;
  return { k: 'block', block: 'do', v, start, end, step, label, line };
}

function parseIf(ts, line, stmt) {
  ts.expect('(');
  const cond = parseExpr(ts);
  ts.expect(')');
  if (ts.isName('then') && ts.peek(1).t === 'eof') return { k: 'block', block: 'if', cond, line };
  if (ts.peek().t === 'int') throw new ConvertError('arithmetic IF is not supported', { line, construct: 'arithmetic IF' });
  // One-line IF: the rest is a single statement
  const restText = stmt.text.slice(tokColumn(ts));
  const inner = parseStatement({ text: restText, line, label: null });
  if (inner.k === 'block' || inner.k === 'unit' || inner.k === 'end') ts.fail('a one-line IF can only hold a simple statement');
  return { k: 'if', branches: [{ cond, body: [inner] }], elseBody: null, line };
}

function tokColumn(ts) { return ts.peek().col; }

function parseElseIf(ts, line) {
  ts.expect('(');
  const cond = parseExpr(ts);
  ts.expect(')');
  if (!ts.isName('then')) ts.fail('expected THEN');
  ts.next();
  ts.done();
  return { k: 'elseif', cond, line };
}

// ---------------------------------------------------------------- structure

/**
 * Parse a whole source file into program units.
 * @param {string} source
 * @param {'free'|'fixed'} form
 */
export function parseProgram(source, form) {
  const statements = toStatements(source, form);
  const units = [];
  let unit = null; // current unit
  let stack = []; // open blocks within the current unit
  const unitStack = []; // host units while inside CONTAINS

  const body = () => (stack.length ? stack.at(-1).current : unit.body);

  const openUnit = (header) => {
    const u = { kind: header.kind, name: header.name, args: header.args ?? [], result: header.result ?? null,
      prefix: header.prefix ?? {}, type: header.type ?? null, decls: [], body: [], contains: [], formats: {}, line: header.line, inContains: false };
    if (unit) {
      if (!unit.inContains) throw new ConvertError(`${header.kind.toUpperCase()} inside another unit needs CONTAINS first`, { line: header.line, code: 'SYNTAX_ERROR' });
      unit.contains.push(u);
      unitStack.push({ unit, stack });
    } else units.push(u);
    unit = u;
    stack = [];
  };
  const closeUnit = (line) => {
    if (stack.length) throw new ConvertError(`missing END ${stack.at(-1).node.block === 'if' ? 'IF' : 'DO'} for the block on line ${stack.at(-1).node.line}`, { line, code: 'SYNTAX_ERROR' });
    const outer = unitStack.pop();
    unit = outer ? outer.unit : null;
    stack = outer ? outer.stack : [];
  };

  let seenExecutable = false;
  for (const st of statements) {
    const node = parseStatement(st);

    if (node.k === 'unit') { openUnit(node); seenExecutable = false; continue; }
    if (!unit) {
      // F77 main program without a PROGRAM statement
      openUnit({ kind: 'program', name: 'main', args: [], line: st.line });
      seenExecutable = false;
    }
    if (node.k === 'contains') {
      if (stack.length) throw new ConvertError('CONTAINS inside a block', { line: st.line, code: 'SYNTAX_ERROR' });
      unit.inContains = true;
      continue;
    }
    if (node.k === 'end') {
      if (node.what === 'unsupported') throw new ConvertError('this END belongs to an unsupported construct', { line: st.line });
      if (node.what === 'do' || node.what === 'if') {
        const top = stack.at(-1);
        const wanted = node.what === 'do' ? ['do', 'dowhile', 'doforever'] : ['if'];
        if (!top || !wanted.includes(top.node.block) || (node.what === 'do' && top.node.label !== null && top.node.label !== st.label)) {
          throw new ConvertError(`END ${node.what.toUpperCase()} without a matching ${node.what.toUpperCase()}`, { line: st.line, code: 'SYNTAX_ERROR' });
        }
        closeBlock();
      } else {
        closeUnit(st.line);
      }
      afterLabel(st);
      continue;
    }
    if (unit.inContains && !stack.length) throw new ConvertError('only procedures may follow CONTAINS', { line: st.line, code: 'SYNTAX_ERROR' });

    if (['decl', 'implicit', 'use', 'parameterStmt', 'dimensionStmt'].includes(node.k)) {
      if (seenExecutable) throw new ConvertError('declarations must come before executable statements', { line: st.line, code: 'SYNTAX_ERROR' });
      unit.decls.push(node);
      continue;
    }
    if (node.k === 'format') { unit.formats[node.label] = node.spec; afterLabel(st); continue; }
    if (node.k === 'nop') continue;
    seenExecutable = true;

    if (node.k === 'block') {
      const b = node.block === 'if'
        ? { node, ast: { k: 'if', branches: [{ cond: node.cond, body: [] }], elseBody: null, line: node.line } }
        : { node, ast: { k: node.block, v: node.v, start: node.start, end: node.end, step: node.step, cond: node.cond, body: [], line: node.line } };
      b.current = node.block === 'if' ? b.ast.branches[0].body : b.ast.body;
      body().push(b.ast);
      stack.push(b);
      afterLabel(st, true);
      continue;
    }
    if (node.k === 'elseif' || node.k === 'else') {
      const top = stack.at(-1);
      if (!top || top.node.block !== 'if' || top.ast.elseBody) throw new ConvertError(`${node.k === 'else' ? 'ELSE' : 'ELSE IF'} without IF ... THEN`, { line: st.line, code: 'SYNTAX_ERROR' });
      if (node.k === 'elseif') { const br = { cond: node.cond, body: [] }; top.ast.branches.push(br); top.current = br.body; }
      else { top.ast.elseBody = []; top.current = top.ast.elseBody; }
      continue;
    }
    if (node.k !== 'continue' || st.label === null || !stack.some((b) => b.node.label === st.label)) {
      if (node.k !== 'continue') body().push(node);
    }
    afterLabel(st);
  }
  if (unit) throw new ConvertError(`missing END for ${unit.kind.toUpperCase()} ${unit.name}`, { line: statements.at(-1)?.line ?? 1, code: 'SYNTAX_ERROR' });
  if (!units.length) throw new ConvertError('no program found', { code: 'SYNTAX_ERROR' });
  if (!units.some((u) => u.kind === 'program')) throw new ConvertError('no main PROGRAM found (only procedures)', { code: 'SYNTAX_ERROR' });
  return units;

  function closeBlock() { stack.pop(); }

  // A labelled statement closes every labelled DO that ends on that label (F77: DO 10 ... 10 CONTINUE).
  function afterLabel(st, isOpening = false) {
    if (st.label === null || isOpening) return;
    while (stack.length && stack.at(-1).node.label === st.label) stack.pop();
    if (stack.some((b) => b.node.label === st.label)) {
      throw new ConvertError(`label ${st.label} closes a DO loop that has an unfinished inner block`, { line: st.line, code: 'SYNTAX_ERROR' });
    }
  }
}
