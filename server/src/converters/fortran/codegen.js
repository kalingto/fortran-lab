// Stage 4: syntax tree -> Python/NumPy source.
import { ConvertError } from './source.js';
import { parseProgram } from './parser.js';
import { helperSource } from './runtime.js';

const PY_KEYWORDS = 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case type'.split(' ');
const PY_SHADOW = 'np math sys time main print range len int float abs min max sum str bool list dict set tuple object input open id iter next map filter zip round pow divmod all any chr ord slice super format vars dir help exit quit isinstance'.split(' ');
const RESERVED = new Set([...PY_KEYWORDS, ...PY_SHADOW]);
const pyName = (n) => (RESERVED.has(n) ? `${n}_` : n);

// Python operator precedence (higher binds tighter)
const P = { or: 1, and: 2, not: 3, cmp: 4, add: 9, mul: 10, unary: 11, pow: 12, atom: 14 };
const wrap = (x, min) => (x.prec < min ? `(${x.code})` : x.code);

const INT = { base: 'integer', kind: 4 };
const REAL8 = { base: 'real', kind: 8 };
const LOGICAL = { base: 'logical', kind: 4 };
const CHAR = { base: 'character', kind: 1 };
const isInt = (t) => t.base === 'integer';
const isReal = (t) => t.base === 'real';

const DTYPE = { integer: 'np.int64', real: 'np.float64', logical: 'np.bool_' };

function err(msg, line, construct = null, code = 'UNSUPPORTED_CONSTRUCT') {
  return new ConvertError(msg, { line, construct, code });
}

// ---------------------------------------------------------------- scopes

class Scope {
  constructor(unit, parent) {
    this.unit = unit;
    this.parent = parent;
    this.vars = new Map();
    this.order = [];
    this.implicit = parent ? parent.implicit : defaultImplicit();
    this.iso = parent ? parent.iso : false;
    this.children = [];
  }

  find(name) {
    for (let s = this; s; s = s.parent) {
      const v = s.vars.get(name);
      if (v) return { sym: v, scope: s };
    }
    return null;
  }

  declare(sym) {
    if (this.vars.has(sym.name)) {
      const old = this.vars.get(sym.name);
      Object.assign(old, Object.fromEntries(Object.entries(sym).filter(([, v]) => v !== undefined && v !== null)));
      return old;
    }
    this.vars.set(sym.name, sym);
    this.order.push(sym.name);
    return sym;
  }
}

function defaultImplicit() {
  const map = {};
  for (const c of 'abcdefghijklmnopqrstuvwxyz') map[c] = 'ijklmn'.includes(c) ? { base: 'integer', kind: 4 } : { base: 'real', kind: 4 };
  return map;
}

// ---------------------------------------------------------------- converter

export function convertFortran(source, form = 'free') {
  if (form !== 'free' && form !== 'fixed') throw err('form must be "free" or "fixed"', null, null, 'BAD_REQUEST');
  const units = parseProgram(source, form);
  return new Converter(units, form).run();
}

class Converter {
  constructor(units, form) {
    this.units = units;
    this.form = form;
    this.helpers = new Set();
    this.imports = new Set(['numpy']);
    this.warnings = new Set();
    this.procs = new Map(); // external procedures by name
  }

  warn(msg) { this.warnings.add(msg); }
  use(h) { this.helpers.add(h); }

  run() {
    // 1. Scopes and declarations
    const scopes = [];
    const build = (unit, parent) => {
      const scope = new Scope(unit, parent);
      unit.scope = scope;
      this.declareAll(unit, scope);
      for (const inner of unit.contains) { scope.children.push(build(inner, scope)); }
      scopes.push(scope);
      return scope;
    };
    for (const u of this.units) build(u, null);

    // 2. Procedure table (external and internal)
    for (const u of this.units) if (u.kind !== 'program') this.procs.set(u.name, this.procInfo(u));
    for (const s of scopes) for (const inner of s.unit.contains) inner.info = this.procInfo(inner);

    // 2b. "real(8) :: f" in a caller only declares the type of function f; it is not a variable
    for (const s of scopes) {
      for (const name of s.order) {
        const sym = s.vars.get(name);
        if (sym.isArg || sym.isResult || sym.param || sym.dims) continue;
        const proc = this.findProc(name, s);
        if (proc && proc.unit !== s.unit) sym.isProcType = true;
      }
    }

    // 3. Implicitly typed variables (host first, then internal procedures)
    const discover = (unit) => { this.discover(unit); unit.contains.forEach(discover); };
    this.units.forEach(discover);

    // 4. Scalar arguments that subroutines change (they are returned to the caller)
    this.computeOuts();

    // 5. Emit
    const out = [];
    const externals = this.units.filter((u) => u.kind !== 'program');
    const main = this.units.find((u) => u.kind === 'program');
    if (this.units.filter((u) => u.kind === 'program').length > 1) throw err('more than one main PROGRAM', null);
    const bodies = [];
    for (const u of externals) bodies.push(this.emitUnit(u, 0).join('\n'));
    bodies.push(this.emitUnit(main, 0).join('\n'));

    out.push(`# Converted from Fortran (${this.form === 'fixed' ? 'fixed form, FORTRAN 77 style' : 'free form, Fortran 90+'}) by Vintage Supercomputer Lab.`);
    out.push('# Arrays are NumPy arrays indexed from 0: Fortran a(i) is a[i - 1] here.');
    const imports = ['import math', 'import sys'];
    if (this.imports.has('time')) imports.push('import time');
    imports.push('', 'import numpy as np');
    out.push(...imports, '');
    const helpers = helperSource([...this.helpers]);
    if (helpers) out.push('', '# --- Fortran semantics helpers ---------------------------------------', helpers, '');
    out.push('', bodies.join('\n\n\n'), '', '', 'main()', '');
    return { python: out.join('\n').replace(/\n{4,}/g, '\n\n\n'), warnings: [...this.warnings] };
  }

  // ------------------------------------------------------------ declarations

  declareAll(unit, scope) {
    unit.args.forEach((a, i) => scope.declare({ name: a, py: pyName(a), isArg: true, argIndex: i, line: unit.line }));
    if (unit.kind === 'function') {
      const r = unit.result ?? unit.name;
      scope.declare({ name: r, py: pyName(r === unit.name ? `${r}_result` : r), isResult: true, type: unit.type ? this.typeOf(unit.type, scope, unit.line) : undefined, line: unit.line });
    }
    for (const d of unit.decls) {
      switch (d.k) {
        case 'implicit':
          if (d.none) scope.implicit = null;
          else {
            scope.implicit = { ...(scope.implicit ?? defaultImplicit()) };
            for (const r of d.rules) {
              const t = this.typeOf(r.type, scope, d.line);
              for (const [a, b] of r.letters) {
                for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c += 1) scope.implicit[String.fromCharCode(c)] = t;
              }
            }
          }
          break;
        case 'use':
          scope.iso = true;
          break;
        case 'decl': {
          const t = this.typeOf(d.type, scope, d.line);
          if (t.base === 'character' && (d.attrs.dimension || d.entities.some((e) => e.dims))) throw err('CHARACTER arrays are not supported', d.line, 'CHARACTER array');
          for (const e of d.entities) {
            const dims = e.dims ?? d.attrs.dimension;
            let type = t;
            // F77 style length after the name: CHARACTER TITLE*12
            if (e.len && t.base === 'character') type = { ...t, len: e.len.e === 'star' ? null : this.constEval(e.len, scope) };
            const sym = scope.declare({ name: e.name, py: undefined, type, dims: dims ?? undefined, param: d.attrs.parameter || undefined, intent: d.attrs.intent ?? undefined, init: e.init ?? undefined, line: d.line });
            sym.py ??= pyName(e.name);
            if (d.attrs.parameter) {
              if (!e.init) throw err(`PARAMETER ${e.name} needs a value`, d.line, null, 'SYNTAX_ERROR');
              sym.constValue = this.constEval(e.init, scope);
            }
            if (e.init && !d.attrs.parameter && unit.kind !== 'program') {
              this.warn(`${e.name} has an initial value, so Fortran keeps its value between calls (SAVE). The Python version resets it on every call.`);
            }
          }
          break;
        }
        case 'parameterStmt':
          for (const it of d.items) {
            const sym = scope.declare({ name: it.name, py: pyName(it.name), param: true, init: it.value, line: d.line });
            sym.constValue = this.constEval(it.value, scope);
          }
          break;
        case 'dimensionStmt':
          for (const it of d.items) scope.declare({ name: it.name, py: pyName(it.name), dims: it.dims, line: d.line });
          break;
        default: break;
      }
    }
    // Fill in implicit types for declared-but-untyped names (e.g. DIMENSION only, PARAMETER only, arguments)
    for (const name of scope.order) {
      const s = scope.vars.get(name);
      // An untyped name (PARAMETER statement, DIMENSION, argument) gets the implicit type of its name.
      if (!s.type) s.type = this.implicitType(name, scope, s.line);
      if (s.dims) {
        for (const dim of s.dims) {
          if (dim.assumedSize && !s.isArg) throw err(`${name}(*) is only allowed for arguments`, s.line, null, 'SYNTAX_ERROR');
          if (dim.assumedShape && !s.isArg) throw err(`${name}(:) needs ALLOCATABLE, which is not supported`, s.line, 'ALLOCATABLE');
        }
      }
    }
  }

  implicitType(name, scope, line) {
    if (!scope.implicit) throw err(`${name} has no type (IMPLICIT NONE is in effect)`, line, null, 'SYNTAX_ERROR');
    return scope.implicit[name[0]];
  }

  typeOf(spec, scope, line) {
    if (spec.base === 'real') {
      const k = spec.kind ? this.constEval(spec.kind, scope) : 4;
      if (k === 4 || k === 8) return { base: 'real', kind: k };
      if (k === 10 || k === 16) throw err(`REAL(KIND=${k}) extended/quad precision is not supported`, line, 'quad precision');
      throw err(`unknown REAL kind ${k}`, line, null, 'SYNTAX_ERROR');
    }
    if (spec.base === 'integer') { if (spec.kind) this.constEval(spec.kind, scope); return { base: 'integer', kind: 4 }; }
    if (spec.base === 'logical') return LOGICAL;
    if (spec.base === 'character') {
      const len = spec.len?.e === 'star' ? null : (spec.len ? this.constEval(spec.len, scope) : 1);
      return { base: 'character', kind: 1, len };
    }
    throw err(`unsupported type ${spec.base}`, line);
  }

  /** Evaluate a constant expression (kinds, PARAMETERs, array bounds). Returns a number or throws. */
  constEval(e, scope) {
    const v = this.tryConst(e, scope);
    if (v === undefined) throw err('this needs a constant expression (a number or a PARAMETER)', e.line ?? null, null, 'SYNTAX_ERROR');
    return v;
  }

  tryConst(e, scope) {
    switch (e.e) {
      case 'int': return Number(e.v);
      case 'real': return Number(`${e.text.startsWith('.') ? '0' : ''}${e.text}${e.text.endsWith('.') ? '0' : ''}${e.exp ? `e${e.exp.slice(1)}` : ''}`);
      case 'paren': return this.tryConst(e.x, scope);
      case 'un': { const x = this.tryConst(e.x, scope); return x === undefined ? undefined : (e.op === '-' ? -x : e.op === '+' ? x : undefined); }
      case 'bin': {
        const a = this.tryConst(e.l, scope); const b = this.tryConst(e.r, scope);
        if (a === undefined || b === undefined) return undefined;
        const ints = Number.isInteger(a) && Number.isInteger(b) && this.isIntExpr(e.l, scope) && this.isIntExpr(e.r, scope);
        switch (e.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': return ints ? Math.trunc(a / b) : a / b;
          case '**': return a ** b;
          default: return undefined;
        }
      }
      case 'name': {
        const f = scope.find(e.name);
        if (f?.sym.param && f.sym.constValue !== undefined) return f.sym.constValue;
        if (scope.iso || this.isoAnywhere(scope)) {
          const iso = { real32: 4, real64: 8, real128: 16, int8: 1, int16: 2, int32: 4, int64: 8 }[e.name];
          if (iso !== undefined) return iso;
        }
        return undefined;
      }
      case 'call': {
        const args = e.args.filter((a) => a.e !== 'kwarg');
        if (e.name === 'kind') return this.kindOfExpr(args[0], scope);
        if (e.name === 'selected_real_kind') {
          const p = this.tryConst(args[0] ?? e.args[0].value, scope);
          return p <= 6 ? 4 : p <= 15 ? 8 : 16;
        }
        if (e.name === 'selected_int_kind') { const r = this.tryConst(args[0], scope); return r <= 9 ? 4 : 8; }
        const vals = args.map((a) => this.tryConst(a, scope));
        if (vals.some((v) => v === undefined)) return undefined;
        const fn = { int: Math.trunc, nint: Math.round, abs: Math.abs, real: (x) => x, dble: (x) => x, sqrt: Math.sqrt, min: Math.min, max: Math.max, mod: (a, b) => a % b, atan: Math.atan, acos: Math.acos }[e.name];
        return fn ? fn(...vals) : undefined;
      }
      default: return undefined;
    }
  }

  isoAnywhere(scope) { for (let s = scope; s; s = s.parent) if (s.iso) return true; return false; }

  isIntExpr(e, scope) {
    try { return isInt(this.expr(e, scope, 0).type); } catch { return e.e === 'int'; }
  }

  kindOfExpr(e, scope) {
    if (e.e === 'int') return 4;
    if (e.e === 'real') return this.realLiteralKind(e, scope);
    if (e.e === 'logical') return 4;
    const t = this.expr(e, scope, 0).type;
    return t.kind;
  }

  realLiteralKind(e, scope) {
    if (e.kind) {
      const k = /^\d+$/.test(e.kind) ? Number(e.kind) : this.constEval({ e: 'name', name: e.kind }, scope);
      if (k !== 4 && k !== 8) throw err(`REAL kind ${k} is not supported`, null, 'quad precision');
      return k;
    }
    return e.exp && /^[dD]/.test(e.exp) ? 8 : 4;
  }

  // ------------------------------------------------------------ procedures

  procInfo(unit) {
    const s = unit.scope;
    const info = { unit, name: unit.name, kind: unit.kind, py: pyName(unit.name), args: unit.args, outs: new Set() };
    if (unit.kind === 'function') {
      const r = s.vars.get(unit.result ?? unit.name);
      info.result = r;
      info.type = r.type;
      info.rank = r.dims ? r.dims.length : 0;
    }
    info.argSyms = unit.args.map((a) => s.vars.get(a));
    for (const a of info.argSyms) {
      if (a.intent && a.intent !== 'in' && !a.dims) info.outs.add(a.argIndex);
    }
    return info;
  }

  /** Find a procedure visible from `scope`: internal procedures of this unit or its hosts, then externals. */
  findProc(name, scope) {
    for (let s = scope; s; s = s.parent) {
      const p = s.unit.contains.find((u) => u.name === name);
      if (p) return p.info;
      if (s.unit.name === name && s.unit.kind !== 'program') return s.unit.info ?? this.procs.get(name); // recursion
    }
    return this.procs.get(name) ?? null;
  }

  allProcs() {
    const list = [];
    const walk = (u) => { if (u.kind !== 'program') list.push(u.info ?? this.procs.get(u.name)); u.contains.forEach(walk); };
    this.units.forEach(walk);
    return list;
  }

  computeOuts() {
    const procs = this.allProcs();
    let changed = true;
    while (changed) {
      changed = false;
      for (const p of procs) {
        const assigned = this.assignedNames(p.unit.body, p.unit.scope);
        p.argSyms.forEach((a, i) => {
          if (!a.dims && assigned.has(a.name) && !p.outs.has(i)) {
            if (a.intent === 'in') throw err(`${a.name} is INTENT(IN) but is assigned`, p.unit.line, null, 'SYNTAX_ERROR');
            p.outs.add(i);
            changed = true;
          }
        });
      }
    }
    for (const p of procs) {
      if (p.kind === 'function' && p.outs.size) {
        throw err(`function ${p.name} changes its argument ${p.argSyms[[...p.outs][0]].name}; only subroutines may do that here`, p.unit.line, 'function with side effects');
      }
    }
  }

  /** Names a block rebinds: assignment targets, DO variables, scalars passed to OUT arguments. */
  assignedNames(stmts, scope, into = new Set()) {
    for (const s of stmts) {
      switch (s.k) {
        case 'assign': if (s.target.e === 'name') into.add(s.target.name); break;
        case 'do': into.add(s.v); this.assignedNames(s.body, scope, into); break;
        case 'dowhile': case 'doforever': this.assignedNames(s.body, scope, into); break;
        case 'if': s.branches.forEach((b) => this.assignedNames(b.body, scope, into)); if (s.elseBody) this.assignedNames(s.elseBody, scope, into); break;
        case 'call': {
          if (['cpu_time', 'random_number'].includes(s.name) && s.args[0]?.e === 'name') { into.add(s.args[0].name); break; }
          const p = this.findProc(s.name, scope);
          if (p) s.args.forEach((a, i) => { if (p.outs.has(i) && a.e === 'name') into.add(a.name); });
          break;
        }
        default: break;
      }
    }
    return into;
  }

  // ------------------------------------------------------------ implicit variables

  discover(unit) {
    const scope = unit.scope;
    const seen = (name, line) => {
      if (scope.find(name)) return;
      if (this.findProc(name, scope)) return;
      const sym = scope.declare({ name, py: pyName(name), type: this.implicitType(name, scope, line), line, implicitTyped: true });
      if (isReal(sym.type) && sym.type.kind === 4) this.implicitReals = [...(this.implicitReals ?? []), name];
    };
    const walkExpr = (e, line) => {
      if (!e || typeof e !== 'object') return;
      switch (e.e) {
        case 'name': seen(e.name, line); break;
        case 'call': {
          const f = scope.find(e.name);
          if (!f && !this.findProc(e.name, scope) && !INTRINSICS.has(e.name)) {
            throw err(`"${e.name}" is not declared as an array and is not a function in this file or a supported intrinsic`, line, e.name.toUpperCase());
          }
          e.args.forEach((a) => walkExpr(a.e === 'kwarg' ? a.value : a, line));
          break;
        }
        case 'range': walkExpr(e.lo, line); walkExpr(e.hi, line); walkExpr(e.stride, line); break;
        case 'bin': walkExpr(e.l, line); walkExpr(e.r, line); break;
        case 'un': case 'paren': walkExpr(e.x, line); break;
        case 'array': e.items.forEach((x) => walkExpr(x, line)); break;
        case 'impdo': seen(e.v, line); e.items.forEach((x) => walkExpr(x, line)); walkExpr(e.start, line); walkExpr(e.end, line); walkExpr(e.step, line); break;
        default: break;
      }
    };
    const walk = (stmts) => {
      for (const s of stmts) {
        switch (s.k) {
          case 'assign':
            if (s.target.e === 'call' && !scope.find(s.target.name)) {
              throw err(`${s.target.name}(...) = ... looks like a statement function or an undeclared array; declare the array or use a CONTAINS function`, s.line, 'statement function');
            }
            walkExpr(s.target, s.line); walkExpr(s.value, s.line); break;
          case 'do': seen(s.v, s.line); walkExpr(s.start, s.line); walkExpr(s.end, s.line); walkExpr(s.step, s.line); walk(s.body); break;
          case 'dowhile': walkExpr(s.cond, s.line); walk(s.body); break;
          case 'doforever': walk(s.body); break;
          case 'if': s.branches.forEach((b) => { walkExpr(b.cond, s.line); walk(b.body); }); if (s.elseBody) walk(s.elseBody); break;
          case 'call': s.args.forEach((a) => walkExpr(a.e === 'kwarg' ? a.value : a, s.line)); break;
          case 'print': s.items.forEach((x) => walkExpr(x, s.line)); break;
          case 'stop': walkExpr(s.code, s.line); break;
          default: break;
        }
      }
    };
    walk(unit.body);
    for (const name of scope.order) {
      const s = scope.vars.get(name);
      if (s.init && !s.param) walkExpr(s.init, s.line);
    }
    if (this.implicitReals?.length) {
      this.warn(`Implicitly typed REAL variables (${[...new Set(this.implicitReals)].join(', ')}) are single precision in Fortran; Python computes them in double precision, so the last digits can differ.`);
    }
  }

  // ------------------------------------------------------------ expressions

  /**
   * @returns {{ code: string, prec: number, type: {base, kind, len?}, rank: number }}
   */
  expr(e, scope, line) {
    switch (e.e) {
      case 'int': return { code: e.v.replace(/^0+(?=\d)/, ''), prec: P.atom, type: INT, rank: 0 };
      case 'real': return this.realLiteral(e, scope, line);
      case 'str': return { code: pyString(e.v), prec: P.atom, type: { ...CHAR, len: e.v.length }, rank: 0 };
      case 'logical': return { code: e.v ? 'True' : 'False', prec: P.atom, type: LOGICAL, rank: 0 };
      case 'paren': {
        const x = this.expr(e.x, scope, line);
        return { ...x, code: x.prec === P.atom ? x.code : `(${x.code})`, prec: P.atom, bare: x.code };
      }
      case 'name': {
        const f = scope.find(e.name);
        if (!f) throw err(`${e.name} is not declared`, line, null, 'SYNTAX_ERROR');
        const s = f.sym;
        if (s.isProcType) throw err(`${e.name} is a function; call it with arguments, e.g. ${e.name}(x)`, line, 'procedure as a value');
        return { code: s.py, prec: P.atom, type: s.type, rank: s.dims ? s.dims.length : 0, sym: s };
      }
      case 'un': return this.unary(e, scope, line);
      case 'bin': return this.binary(e, scope, line);
      case 'call': return this.callExpr(e, scope, line);
      case 'array': return this.arrayConstructor(e, scope, line);
      case 'range': throw err('a range (a:b) is only allowed inside array subscripts', line, null, 'SYNTAX_ERROR');
      case 'impdo': throw err('implied-DO is only allowed in PRINT/WRITE lists and array constructors', line, 'implied-DO');
      case 'kwarg': throw err(`keyword argument ${e.name}= is not supported here`, line, 'keyword argument');
      default: throw err(`unsupported expression ${e.e}`, line);
    }
  }

  realLiteral(e, scope, line) {
    const kind = this.realLiteralKind(e, scope);
    const mant = `${e.text.startsWith('.') ? '0' : ''}${e.text}${e.text.endsWith('.') ? '0' : ''}`;
    const expDigits = e.exp ? e.exp.slice(1) : null;
    const value = Number(`${mant}${expDigits ? `e${expDigits}` : ''}`);
    let code;
    if (kind === 4 && Math.fround(value) !== value) {
      // A default REAL constant is single precision in Fortran; keep its exact single-precision value.
      code = pyFloat(Math.fround(value));
      this.warn(`Single-precision constants such as ${e.text}${e.exp ?? ''} keep their exact single-precision value (${code}) to match Fortran. Write ${e.text}d0 or ${e.text}_dp in Fortran for full precision.`);
    } else if (!expDigits || Number(expDigits) === 0) code = mant.includes('.') ? mant : `${mant}.0`;
    else code = `${mant}e${Number(expDigits)}`;
    if (!/[.eE]/.test(code) && !/inf|nan/i.test(code)) code += '.0';
    return { code, prec: value < 0 ? P.unary : P.atom, type: { base: 'real', kind }, rank: 0 };
  }

  unary(e, scope, line) {
    const x = this.expr(e.x, scope, line);
    // New result objects: never copy the operand's `bare` form (that would drop the operator)
    const result = (code, prec, type = x.type) => ({ code, prec, type, rank: x.rank });
    if (e.op === '+') return x;
    if (e.op === '-') {
      if (x.type.base === 'logical' || x.type.base === 'character') throw err('cannot negate this value', line, null, 'SYNTAX_ERROR');
      // -(a*b) is written -a * b: the same value bit for bit, and easier to read
      if (x.prec === P.mul && x.code.includes(' * ') && x.bare === undefined) return result(`-${x.code}`, P.mul);
      return result(`-${wrap(x, P.unary)}`, P.unary);
    }
    if (x.type.base !== 'logical') throw err('.NOT. needs a LOGICAL value', line, null, 'SYNTAX_ERROR');
    if (x.rank) return result(`np.logical_not(${x.code})`, P.atom, LOGICAL);
    return result(`not ${wrap(x, P.not)}`, P.not, LOGICAL);
  }

  binary(e, scope, line) {
    const l = this.expr(e.l, scope, line);
    const r = this.expr(e.r, scope, line);
    const rank = Math.max(l.rank, r.rank);
    const numType = () => {
      if (isInt(l.type) && isInt(r.type)) return INT;
      const k = Math.max(isReal(l.type) ? l.type.kind : 0, isReal(r.type) ? r.type.kind : 0);
      return { base: 'real', kind: k || 8 };
    };
    const checkNumeric = () => {
      for (const x of [l, r]) if (x.type.base === 'logical' || x.type.base === 'character') throw err(`operator ${e.op} needs numbers`, line, null, 'SYNTAX_ERROR');
    };
    switch (e.op) {
      case '+': case '-':
        checkNumeric();
        return { code: `${wrap(l, P.add)} ${e.op} ${wrap(r, P.mul)}`, prec: P.add, type: numType(), rank };
      case '*':
        checkNumeric();
        return { code: `${wrap(l, P.mul)} * ${wrap(r, P.unary)}`, prec: P.mul, type: numType(), rank };
      case '/':
        checkNumeric();
        if (isInt(l.type) && isInt(r.type)) { this.use('_idiv'); return { code: `_idiv(${bare(l).code}, ${bare(r).code})`, prec: P.atom, type: INT, rank }; }
        return { code: `${wrap(l, P.mul)} / ${wrap(r, P.unary)}`, prec: P.mul, type: numType(), rank };
      case '**': {
        checkNumeric();
        if (isInt(l.type) && isInt(r.type)) {
          if (e.r.e === 'int') return { code: `${wrap(l, P.pow + 1)} ** ${r.code}`, prec: P.pow, type: INT, rank };
          this.use('_ipow');
          return { code: `_ipow(${bare(l).code}, ${bare(r).code})`, prec: P.atom, type: INT, rank };
        }
        const intLike = isInt(r.type) || (e.r.e === 'real' && Number.isInteger(this.tryConst(e.r, scope)));
        if (intLike) return { code: `${wrap(l, P.pow + 1)} ** ${wrap(r, P.unary)}`, prec: P.pow, type: numType(), rank };
        this.use('_rpow');
        return { code: `_rpow(${bare(l).code}, ${bare(r).code})`, prec: P.atom, type: numType(), rank };
      }
      case '//':
        if (l.type.base !== 'character' || r.type.base !== 'character') throw err('// joins strings only', line, null, 'SYNTAX_ERROR');
        return { code: `${wrap(l, P.add)} + ${wrap(r, P.mul)}`, prec: P.add, type: { ...CHAR, len: (l.type.len ?? 0) + (r.type.len ?? 0) }, rank: 0 };
      case '==': case '/=': case '<': case '<=': case '>': case '>=': {
        const op = e.op === '/=' ? '!=' : e.op;
        if (l.type.base === 'character' && r.type.base === 'character') {
          // Fortran pads the shorter string with blanks before comparing
          return { code: `${wrap(l, P.atom)}.rstrip(' ') ${op} ${wrap(r, P.atom)}.rstrip(' ')`, prec: P.cmp, type: LOGICAL, rank: 0 };
        }
        if (isReal(l.type) !== isReal(r.type) && (l.type.base === 'logical' || r.type.base === 'logical')) throw err('cannot compare LOGICAL with a number; use .eqv.', line, null, 'SYNTAX_ERROR');
        return { code: `${wrap(l, P.cmp + 1)} ${op} ${wrap(r, P.cmp + 1)}`, prec: P.cmp, type: LOGICAL, rank };
      }
      case '.and.': case '.or.': {
        if (rank) return { code: `np.logical_${e.op === '.and.' ? 'and' : 'or'}(${l.code}, ${r.code})`, prec: P.atom, type: LOGICAL, rank };
        const op = e.op === '.and.' ? 'and' : 'or';
        const pr = op === 'and' ? P.and : P.or;
        return { code: `${wrap(l, pr)} ${op} ${wrap(r, pr + 1)}`, prec: pr, type: LOGICAL, rank: 0 };
      }
      case '.eqv.': case '.neqv.':
        return { code: `${wrap(l, P.cmp + 1)} ${e.op === '.eqv.' ? '==' : '!='} ${wrap(r, P.cmp + 1)}`, prec: P.cmp, type: LOGICAL, rank };
      default: throw err(`unsupported operator ${e.op}`, line);
    }
  }

  arrayConstructor(e, scope, line) {
    if (!e.items.length) throw err('empty array constructor needs a type, which is not supported', line, 'empty array constructor');
    const parts = e.items.map((it) => (it.e === 'impdo' ? this.impliedDo(it, scope, line) : this.expr(it, scope, line)));
    const types = parts.map((p) => p.type);
    const type = types.every(isInt) ? INT : types.every((t) => t.base === 'logical') ? LOGICAL : types.some((t) => t.base === 'character') ? null : REAL8;
    if (!type) throw err('arrays of strings are not supported', line, 'CHARACTER array');
    const dtype = DTYPE[type.base];
    if (parts.every((p) => !p.rank && !p.impdo)) {
      return { code: `np.array([${parts.map((p) => p.code).join(', ')}], dtype=${dtype})`, prec: P.atom, type, rank: 1 };
    }
    this.use('_items');
    return { code: `np.array(list(_items([${parts.map((p) => (p.impdo ? `*${p.code}` : p.code)).join(', ')}])), dtype=${dtype})`, prec: P.atom, type, rank: 1 };
  }

  impliedDo(it, scope, line) {
    const f = scope.find(it.v);
    if (!f || !isInt(f.sym.type)) throw err(`implied-DO variable ${it.v} must be an INTEGER`, line, null, 'SYNTAX_ERROR');
    const items = it.items.map((x) => (x.e === 'impdo' ? this.impliedDo(x, scope, line) : this.expr(x, scope, line)));
    const rng = this.rangeCode(it.start, it.end, it.step, scope, line);
    const v = f.sym.py;
    const type = items[0].type;
    if (items.length === 1 && !items[0].impdo) return { code: `(${items[0].code} for ${v} in ${rng})`, prec: P.atom, type, rank: 0, impdo: true };
    const inner = items.map((x) => (x.impdo ? `*${x.code}` : x.code)).join(', ');
    return { code: `(_v for ${v} in ${rng} for _v in (${inner},))`, prec: P.atom, type, rank: 0, impdo: true };
  }

  /** Python range for DO var = start, end[, step] */
  rangeCode(start, end, step, scope, line) {
    const a = this.expr(start, scope, line);
    const b = this.expr(end, scope, line);
    for (const [x, what] of [[a, 'start'], [b, 'end']]) if (!isInt(x.type)) throw err(`DO loop ${what} must be an INTEGER (REAL loop bounds are not supported)`, line, 'REAL DO loop');
    if (!step) return `range(${a.code}, ${plusOne(end, b)})`;
    const s = this.expr(step, scope, line);
    if (!isInt(s.type)) throw err('DO loop step must be an INTEGER', line, 'REAL DO loop');
    const sv = this.tryConst(step, scope);
    if (sv === 0) throw err('DO loop step cannot be zero', line, null, 'SYNTAX_ERROR');
    if (sv > 0) return `range(${a.code}, ${plusOne(end, b)}, ${s.code})`;
    if (sv < 0) return `range(${a.code}, ${minusOne(end, b)}, ${s.code})`;
    this.use('_range');
    return `_range(${a.code}, ${b.code}, ${s.code})`;
  }

  callExpr(e, scope, line) {
    const f = scope.find(e.name);
    if (f && f.sym.dims) return this.arrayRef(e, f.sym, scope, line);
    if (f && f.sym.isProcType) {
      const p = this.findProc(e.name, scope);
      if (p?.type && f.sym.type && (p.type.base !== f.sym.type.base)) {
        throw err(`${e.name} is declared ${f.sym.type.base.toUpperCase()} here but the function returns ${p.type.base.toUpperCase()}`, line, null, 'SYNTAX_ERROR');
      }
    }
    const proc = this.findProc(e.name, scope);
    if (proc && proc.kind === 'function') {
      if (proc.unit === scope.unit && !proc.unit.prefix.recursive) this.warn(`${proc.name} calls itself; Fortran needs RECURSIVE for that.`);
      const args = this.actualArgs(proc, e.args, scope, line);
      return { code: `${proc.py}(${args.map((a) => a.code).join(', ')})`, prec: P.atom, type: proc.type, rank: proc.rank };
    }
    if (proc && proc.kind === 'subroutine') throw err(`${e.name} is a SUBROUTINE; use CALL ${e.name}(...)`, line, null, 'SYNTAX_ERROR');
    if (INTRINSICS.has(e.name)) return this.intrinsic(e, scope, line);
    if (f) throw err(`${e.name} is not an array`, line, null, 'SYNTAX_ERROR');
    throw err(`unknown function ${e.name}`, line, e.name.toUpperCase());
  }

  arrayRef(e, sym, scope, line) {
    if (e.args.length !== sym.dims.length) throw err(`${sym.name} has ${sym.dims.length} dimension(s) but ${e.args.length} subscript(s) were given`, line, null, 'SYNTAX_ERROR');
    let rank = 0;
    const subs = e.args.map((a, d) => {
      if (a.e === 'kwarg') throw err('keyword in array subscript', line, null, 'SYNTAX_ERROR');
      const lb = this.lowerBound(sym, d, scope, line);
      if (a.e === 'range') {
        rank += 1;
        return this.sliceCode(a, lb, sym, d, scope, line);
      }
      const x = this.expr(a, scope, line);
      if (x.rank) { rank += 1; return `np.asarray(${x.code}) - ${lb.code}`; }
      if (!isInt(x.type)) throw err('array subscripts must be INTEGER', line, null, 'SYNTAX_ERROR');
      return offset(a, x, lb);
    });
    return { code: `${sym.py}[${subs.join(', ')}]`, prec: P.atom, type: sym.type, rank, elementOf: rank === 0 ? sym : null, sectionOf: rank ? sym : null };
  }

  /** Lower bound of dimension d as { value?: number, code: string } */
  lowerBound(sym, d, scope, line) {
    const dim = sym.dims[d];
    if (!dim.lo) return { value: 1, code: '1' };
    const v = this.tryConst(dim.lo, scope);
    if (v !== undefined) return { value: v, code: String(v) };
    const x = this.expr(dim.lo, scope, line);
    return { code: wrap(x, P.mul) };
  }

  sliceCode(r, lb, sym, d, scope, line) {
    const st = r.stride ? this.expr(r.stride, scope, line) : null;
    const sv = r.stride ? this.tryConst(r.stride, scope) : 1;
    const lo = r.lo ? offset(r.lo, this.expr(r.lo, scope, line), lb) : null;
    const hiExpr = r.hi ? this.expr(r.hi, scope, line) : null;
    if (sv !== undefined && sv > 0) {
      const hi = r.hi ? offsetPlusOne(r.hi, hiExpr, lb) : '';
      return `${lo ?? ''}:${hi}${sv !== 1 ? `:${st.code}` : ''}`;
    }
    // negative or run-time stride: bounds are inclusive, use a helper
    this.use('_rsl');
    const hi0 = r.hi ? offset(r.hi, hiExpr, lb) : (sv < 0 ? '0' : `${sym.py}.shape[${d}] - 1`);
    const lo0 = lo ?? (sv < 0 ? `${sym.py}.shape[${d}] - 1` : '0');
    return `_rsl(${lo0}, ${hi0}, ${st.code})`;
  }

  /** Arguments for a user procedure, checking array/scalar agreement. */
  actualArgs(proc, args, scope, line) {
    if (args.some((a) => a.e === 'kwarg')) throw err(`keyword arguments to ${proc.name} are not supported`, line, 'keyword argument');
    if (args.length !== proc.args.length) throw err(`${proc.name} takes ${proc.args.length} argument(s), ${args.length} given`, line, null, 'SYNTAX_ERROR');
    return args.map((a, i) => {
      const dummy = proc.argSyms[i];
      const x = bare(this.expr(a, scope, line));
      if (dummy.dims && !x.rank) {
        throw err(`argument ${i + 1} of ${proc.name} is an array but a single value is passed (F77 sequence association is not supported)`, line, 'sequence association');
      }
      if (!dummy.dims && x.rank) throw err(`argument ${i + 1} of ${proc.name} is a single value but an array is passed`, line, null, 'SYNTAX_ERROR');
      if (dummy.dims && x.rank && x.rank !== dummy.dims.length && !dummy.dims.some((dd) => dd.assumedSize)) {
        throw err(`argument ${i + 1} of ${proc.name} has ${dummy.dims.length} dimension(s) but the array passed has ${x.rank} (reshaping through arguments is not supported)`, line, 'sequence association');
      }
      return { ...x, node: a };
    });
  }

  intrinsic(e, scope, line) {
    const pos = e.args.filter((a) => a.e !== 'kwarg');
    const kw = Object.fromEntries(e.args.filter((a) => a.e === 'kwarg').map((a) => [a.name, a.value]));
    const A = pos.map((a) => bare(this.expr(a, scope, line)));
    const n = e.name;
    const need = (k) => { if (A.length < k) throw err(`${n} needs ${k} argument(s)`, line, null, 'SYNTAX_ERROR'); };
    const rank = Math.max(0, ...A.map((a) => a.rank));
    const realOf = (x) => (isReal(x.type) ? x.type : REAL8);
    const call = (fn, type, r = rank) => ({ code: `${fn}(${A.map((a) => a.code).join(', ')})`, prec: P.atom, type, rank: r });

    const NP_MATH = { sqrt: 'sqrt', exp: 'exp', log: 'log', log10: 'log10', sin: 'sin', cos: 'cos', tan: 'tan', asin: 'arcsin', acos: 'arccos', atan: 'arctan', sinh: 'sinh', cosh: 'cosh', tanh: 'tanh',
      dsqrt: 'sqrt', dexp: 'exp', dlog: 'log', dlog10: 'log10', dsin: 'sin', dcos: 'cos', dtan: 'tan', dasin: 'arcsin', dacos: 'arccos', datan: 'arctan', dsinh: 'sinh', dcosh: 'cosh', dtanh: 'tanh', alog: 'log', alog10: 'log10' };
    if (NP_MATH[n]) {
      need(1);
      if (n === 'atan' && A.length === 2) return call('np.arctan2', realOf(A[0]));
      return call(`np.${NP_MATH[n]}`, realOf(A[0]));
    }
    switch (n) {
      case 'atan2': case 'datan2': need(2); return call('np.arctan2', realOf(A[0]));
      case 'abs': case 'iabs': case 'dabs': need(1); return { code: `abs(${A[0].code})`, prec: P.atom, type: A[0].type, rank };
      case 'mod': case 'amod': case 'dmod':
        need(2);
        if (isInt(A[0].type) && isInt(A[1].type)) { this.use('_imod'); return call('_imod', INT); }
        return call('np.fmod', realOf(A[0]));
      case 'modulo':
        need(2);
        if (!rank) return { code: `${wrap(A[0], P.mul)} % ${wrap(A[1], P.unary)}`, prec: P.mul, type: A[0].type, rank: 0 };
        return call('np.mod', A[0].type);
      case 'sign': case 'isign': case 'dsign':
        need(2);
        if (isInt(A[0].type)) { this.use('_isign'); return call('_isign', INT); }
        return call('np.copysign', realOf(A[0]));
      case 'min': case 'max': case 'amin1': case 'amax1': case 'dmin1': case 'dmax1': case 'min0': case 'max0': case 'amin0': case 'amax0': case 'min1': case 'max1': {
        need(2);
        const isMin = n.includes('min');
        const type = A.every((a) => isInt(a.type)) && !n.startsWith('a') && !n.startsWith('d') ? INT : REAL8;
        if (!rank) return call(isMin ? 'min' : 'max', type, 0);
        const fn = isMin ? 'np.minimum' : 'np.maximum';
        return { code: A.slice(1).reduce((acc, a) => `${fn}(${acc}, ${a.code})`, A[0].code), prec: P.atom, type, rank };
      }
      case 'dim': case 'idim': case 'ddim':
        need(2);
        return { code: `max(${wrap(A[0], P.add)} - ${wrap(A[1], P.mul)}, 0)`, prec: P.atom, type: A[0].type, rank: 0 };
      case 'int': case 'ifix': case 'idint':
        need(1);
        if (rank) return { code: `np.trunc(${A[0].code}).astype(np.int64)`, prec: P.atom, type: INT, rank };
        return { code: isInt(A[0].type) ? A[0].code : `int(${A[0].code})`, prec: isInt(A[0].type) ? A[0].prec : P.atom, type: INT, rank: 0 };
      case 'nint': case 'idnint':
        need(1); this.use('_nint'); return call('_nint', INT);
      case 'real': case 'float': case 'dble': case 'sngl': case 'dfloat': {
        need(1);
        const k = n === 'dble' || n === 'dfloat' ? 8 : (kw.kind || pos[1] ? this.constEval(kw.kind ?? pos[1], scope) : (isReal(A[0].type) && n === 'real' ? A[0].type.kind : 4));
        const type = { base: 'real', kind: k === 8 ? 8 : 4 };
        if (rank) return { code: `np.asarray(${A[0].code}, dtype=np.float64)`, prec: P.atom, type, rank };
        return { code: `float(${A[0].code})`, prec: P.atom, type, rank: 0 };
      }
      case 'aint': case 'dint': need(1); return call('np.trunc', realOf(A[0]));
      case 'anint': case 'dnint': need(1); this.use('_anint'); return call('_anint', realOf(A[0]));
      case 'floor': case 'ceiling':
        need(1);
        if (rank) return { code: `np.${n === 'floor' ? 'floor' : 'ceil'}(${A[0].code}).astype(np.int64)`, prec: P.atom, type: INT, rank };
        return { code: `math.${n === 'floor' ? 'floor' : 'ceil'}(${A[0].code})`, prec: P.atom, type: INT, rank: 0 };
      case 'sum': case 'product': case 'maxval': case 'minval': {
        need(1);
        if (kw.mask || pos[2] || (pos[1] && this.expr(pos[1], scope, line).type.base === 'logical')) throw err(`${n.toUpperCase()} with MASK is not supported`, line, `${n.toUpperCase()}(MASK=)`);
        if (!A[0].rank) throw err(`${n} needs an array`, line, null, 'SYNTAX_ERROR');
        const fn = { sum: 'np.sum', product: 'np.prod', maxval: 'np.max', minval: 'np.min' }[n];
        const dim = kw.dim ?? pos[1];
        if (dim) {
          const d = this.expr(dim, scope, line);
          return { code: `${fn}(${A[0].code}, axis=${offset(dim, d, { value: 1, code: '1' })})`, prec: P.atom, type: A[0].type, rank: A[0].rank - 1 };
        }
        return { code: `${fn}(${A[0].code})`, prec: P.atom, type: A[0].type, rank: 0 };
      }
      case 'size': {
        need(1);
        if (!A[0].rank) throw err('size needs an array', line, null, 'SYNTAX_ERROR');
        const dim = kw.dim ?? pos[1];
        if (dim) return { code: `${wrap(A[0], P.atom)}.shape[${offset(dim, this.expr(dim, scope, line), { value: 1, code: '1' })}]`, prec: P.atom, type: INT, rank: 0 };
        return { code: `${wrap(A[0], P.atom)}.size`, prec: P.atom, type: INT, rank: 0 };
      }
      case 'shape': need(1); return { code: `np.array(${wrap(A[0], P.atom)}.shape)`, prec: P.atom, type: INT, rank: 1 };
      case 'lbound': case 'ubound': {
        need(1);
        const sym = A[0].sym;
        if (!sym?.dims) throw err(`${n.toUpperCase()} is only supported on a whole array name`, line, n.toUpperCase());
        const dimArg = kw.dim ?? pos[1];
        const bound = (d) => {
          const lb = this.lowerBound(sym, d, scope, line);
          return n === 'lbound' ? lb.code : `${lb.code} + ${sym.py}.shape[${d}] - 1`;
        };
        if (dimArg) {
          const dv = this.tryConst(dimArg, scope);
          if (dv === undefined) throw err(`${n.toUpperCase()} needs a constant DIM here`, line, n.toUpperCase());
          return { code: `(${bound(dv - 1)})`, prec: P.atom, type: INT, rank: 0 };
        }
        return { code: `np.array([${sym.dims.map((_, d) => bound(d)).join(', ')}])`, prec: P.atom, type: INT, rank: 1 };
      }
      case 'dot_product': need(2); return { code: `np.dot(${A[0].code}, ${A[1].code})`, prec: P.atom, type: A[0].type, rank: 0 };
      case 'matmul': need(2); return { code: `np.matmul(${A[0].code}, ${A[1].code})`, prec: P.atom, type: A[0].type, rank: A[0].rank === 1 || A[1].rank === 1 ? 1 : 2 };
      case 'transpose': need(1); return { code: `np.transpose(${A[0].code})`, prec: P.atom, type: A[0].type, rank: 2 };
      case 'count': need(1); return { code: `int(np.count_nonzero(${A[0].code}))`, prec: P.atom, type: INT, rank: 0 };
      case 'any': case 'all': need(1); return { code: `bool(np.${n}(${A[0].code}))`, prec: P.atom, type: LOGICAL, rank: 0 };
      case 'merge':
        need(3);
        if (!rank) return { code: `(${A[0].code} if ${A[2].code} else ${A[1].code})`, prec: P.atom, type: A[0].type, rank: 0 };
        return { code: `np.where(${A[2].code}, ${A[0].code}, ${A[1].code})`, prec: P.atom, type: A[0].type, rank };
      case 'reshape': {
        need(2);
        const shapeNode = pos[1];
        if (shapeNode.e !== 'array') throw err('RESHAPE needs the shape as an array constructor, e.g. [2, 3]', line, 'RESHAPE');
        return { code: `np.reshape(${A[0].code}, ${A[1].code}, order='F')`, prec: P.atom, type: A[0].type, rank: shapeNode.items.length };
      }
      case 'huge': case 'tiny': case 'epsilon': {
        need(1);
        if (isInt(A[0].type)) {
          if (n !== 'huge') throw err(`${n} needs a REAL argument`, line, null, 'SYNTAX_ERROR');
          return { code: '2147483647', prec: P.atom, type: INT, rank: 0 };
        }
        const ft = A[0].type.kind === 4 ? 'np.float32' : 'np.float64';
        return { code: `float(np.finfo(${ft}).${{ huge: 'max', tiny: 'tiny', epsilon: 'eps' }[n]})`, prec: P.atom, type: realOf(A[0]), rank: 0 };
      }
      case 'kind': case 'selected_real_kind': case 'selected_int_kind':
        return { code: String(this.constEval(e, scope)), prec: P.atom, type: INT, rank: 0 };
      case 'len': need(1); return { code: `len(${A[0].code})`, prec: P.atom, type: INT, rank: 0 };
      case 'len_trim': need(1); return { code: `len(${wrap(A[0], P.atom)}.rstrip(' '))`, prec: P.atom, type: INT, rank: 0 };
      case 'trim': need(1); return { code: `${wrap(A[0], P.atom)}.rstrip(' ')`, prec: P.atom, type: { ...CHAR, len: null }, rank: 0 };
      case 'adjustl': need(1); return { code: `${wrap(A[0], P.atom)}.lstrip(' ').ljust(len(${A[0].code}))`, prec: P.atom, type: A[0].type, rank: 0 };
      case 'adjustr': need(1); return { code: `${wrap(A[0], P.atom)}.rstrip(' ').rjust(len(${A[0].code}))`, prec: P.atom, type: A[0].type, rank: 0 };
      case 'index': need(2); return { code: `(${wrap(A[0], P.atom)}.find(${A[1].code}) + 1)`, prec: P.atom, type: INT, rank: 0 };
      case 'repeat': need(2); return { code: `${wrap(A[0], P.mul)} * ${wrap(A[1], P.unary)}`, prec: P.mul, type: { ...CHAR, len: null }, rank: 0 };
      case 'char': case 'achar': need(1); return { code: `chr(${A[0].code})`, prec: P.atom, type: { ...CHAR, len: 1 }, rank: 0 };
      case 'ichar': case 'iachar': need(1); return { code: `ord(${A[0].code})`, prec: P.atom, type: INT, rank: 0 };
      default:
        throw err(`intrinsic ${n.toUpperCase()} is not supported`, line, n.toUpperCase());
    }
  }

  // ------------------------------------------------------------ statements

  emitUnit(unit, depth) {
    const scope = unit.scope;
    const ind = '    '.repeat(depth);
    const in1 = `${ind}    `;
    const lines = [];
    const isMain = unit.kind === 'program';
    const info = isMain ? null : (unit.info ?? this.procs.get(unit.name));
    this.current = { unit, info, scope };

    const argPy = unit.args.map((a) => scope.vars.get(a).py);
    lines.push(`${ind}def ${isMain ? 'main' : info.py}(${argPy.join(', ')}):`);
    const label = isMain ? `Main program ${unit.name.toUpperCase()}` : `${unit.kind === 'function' ? 'Function' : 'Subroutine'} ${unit.name.toUpperCase()}`;
    lines.push(`${in1}"""${label} (converted from Fortran line ${unit.line})."""`);

    // Host variables this internal procedure rebinds need `nonlocal`
    if (scope.parent) {
      const assigned = this.assignedNames(unit.body, scope);
      const nl = [...assigned].filter((n) => { const f = scope.find(n); return f && f.scope !== scope && !f.sym.dims; }).map((n) => scope.find(n).sym.py);
      if (nl.length) lines.push(`${in1}nonlocal ${[...new Set(nl)].sort().join(', ')}`);
    }

    // Constants and variables
    for (const name of scope.order) {
      const s = scope.vars.get(name);
      if (s.isArg) continue;
      if (s.param) {
        const v = this.expr(s.init, scope, s.line);
        lines.push(`${in1}${s.py} = ${this.convertValue(s, v, s.line)}  # PARAMETER`);
      }
    }
    for (const name of scope.order) {
      const s = scope.vars.get(name);
      if (s.isArg || s.param || s.isProcType) continue;
      lines.push(`${in1}${s.py} = ${this.initialValue(s, scope)}`);
    }

    for (const inner of unit.contains) {
      lines.push('');
      lines.push(...this.emitUnit(inner, depth + 1));
      this.current = { unit, info, scope };
    }
    if (unit.contains.length) lines.push('');

    const body = this.block(unit.body, scope, depth + 1);
    lines.push(...body);
    const ret = this.returnStatement();
    if (ret) lines.push(`${in1}${ret}`);
    else if (!body.length && !scope.order.some((n) => !scope.vars.get(n).isArg)) lines.push(`${in1}pass`);
    return lines;
  }

  returnStatement() {
    const { unit, info, scope } = this.current;
    if (unit.kind === 'function') return `return ${info.result.py}`;
    if (unit.kind === 'subroutine' && info.outs.size) {
      return `return ${[...info.outs].sort((a, b) => a - b).map((i) => scope.vars.get(unit.args[i]).py).join(', ')}`;
    }
    return null;
  }

  initialValue(s, scope) {
    if (s.dims) {
      const shape = s.dims.map((d, i) => {
        if (d.assumedShape || d.assumedSize) throw err(`${s.name} has no fixed size`, s.line, 'ALLOCATABLE');
        const hi = this.expr(d.hi, scope, s.line);
        if (!d.lo) return hi.code;
        const lo = this.lowerBound(s, i, scope, s.line);
        const hiVal = this.tryConst(d.hi, scope);
        if (lo.value !== undefined && hiVal !== undefined && d.hi.e === 'int') return String(Math.max(0, hiVal - lo.value + 1));
        if (lo.value !== undefined) return lo.value === 1 ? hi.code : `${wrap(hi, P.add)} - ${lo.value - 1}`.replace(' - -', ' + ');
        return `${wrap(hi, P.add)} - ${lo.code} + 1`;
      });
      const shp = shape.length === 1 ? shape[0] : `(${shape.join(', ')})`;
      const z = `np.zeros(${shp}, dtype=${DTYPE[s.type.base]}, order='F')`;
      if (s.init) return `np.full(${shp}, ${this.expr(s.init, scope, s.line).code}, dtype=${DTYPE[s.type.base]}, order='F')`;
      return z;
    }
    if (s.init) return this.convertValue(s, this.expr(s.init, scope, s.line), s.line);
    switch (s.type.base) {
      case 'integer': return '0';
      case 'real': return '0.0';
      case 'logical': return 'False';
      case 'character': return s.type.len ? `' ' * ${s.type.len}` : "''";
      default: return 'None';
    }
  }

  /** Convert a value to the type of variable `s` on assignment (INTEGER <- REAL truncates, etc.). */
  convertValue(s, v, line) {
    const t = s.type;
    if (t.base === 'integer' && isReal(v.type)) return `int(${v.code})`;
    if (t.base === 'real' && isInt(v.type)) return v.code.match(/^-?\d+$/) ? `${v.code}.0` : `float(${v.code})`;
    if (t.base === 'character') {
      if (v.type.base !== 'character') throw err(`cannot assign a number to CHARACTER ${s.name}`, line, null, 'SYNTAX_ERROR');
      if (t.len) { this.use('_pad'); return `_pad(${v.code}, ${t.len})`; }
      return v.code;
    }
    if (t.base === 'logical' && v.type.base !== 'logical') throw err(`cannot assign a number to LOGICAL ${s.name}`, line, null, 'SYNTAX_ERROR');
    if ((t.base === 'integer' || t.base === 'real') && (v.type.base === 'logical' || v.type.base === 'character')) throw err(`cannot assign ${v.type.base.toUpperCase()} to ${s.name}`, line, null, 'SYNTAX_ERROR');
    return v.code;
  }

  block(stmts, scope, depth) {
    const out = [];
    for (const s of stmts) out.push(...this.statement(s, scope, depth));
    return out;
  }

  body(stmts, scope, depth) {
    const b = this.block(stmts, scope, depth);
    return b.length ? b : [`${'    '.repeat(depth)}pass`];
  }

  statement(s, scope, depth) {
    const ind = '    '.repeat(depth);
    const L = s.line;
    switch (s.k) {
      case 'assign': return [`${ind}${this.assignment(s, scope)}`];
      case 'do': {
        const f = scope.find(s.v);
        if (!f || f.sym.dims || !isInt(f.sym.type)) throw err(`DO variable ${s.v} must be an INTEGER scalar (REAL DO loops are not supported)`, L, 'REAL DO loop');
        const out = [`${ind}for ${f.sym.py} in ${this.rangeCode(s.start, s.end, s.step, scope, L)}:`, ...this.body(s.body, scope, depth + 1)];
        if (readOutside(s.v, s, this.current.unit)) {
          // Fortran leaves the DO variable one step past the end (start if no trips); Python leaves the last value.
          // for ... else runs only when the loop was not left with EXIT, which matches Fortran.
          const assignedInBody = this.assignedNames(s.body, scope);
          if ([s.start, s.end, s.step].some((x) => x && namesIn(x).some((n) => assignedInBody.has(n)))) {
            this.warn(`Line ${L}: the DO loop bounds change inside the loop, so ${s.v} after the loop may differ from Fortran.`);
          }
          out.push(`${ind}else:`, `${ind}    ${f.sym.py} = ${this.loopFinal(s, scope, L)}`);
        }
        return out;
      }
      case 'dowhile': return [`${ind}while ${this.condition(s.cond, scope, L)}:`, ...this.body(s.body, scope, depth + 1)];
      case 'doforever': return [`${ind}while True:`, ...this.body(s.body, scope, depth + 1)];
      case 'if': {
        const out = [];
        s.branches.forEach((b, i) => {
          out.push(`${ind}${i === 0 ? 'if' : 'elif'} ${this.condition(b.cond, scope, L)}:`);
          out.push(...this.body(b.body, scope, depth + 1));
        });
        if (s.elseBody) { out.push(`${ind}else:`); out.push(...this.body(s.elseBody, scope, depth + 1)); }
        return out;
      }
      case 'exit': return [`${ind}break`];
      case 'cycle': return [`${ind}continue`];
      case 'return': {
        if (this.current.unit.kind === 'program') return [`${ind}return`];
        return [`${ind}${this.returnStatement() ?? 'return'}`];
      }
      case 'stop': {
        this.use('_stop');
        const code = s.code ? this.expr(s.code, scope, L).code : 'None';
        return [`${ind}_stop(${code}${s.error ? ', error=True' : ''})`];
      }
      case 'call': return this.callStatement(s, scope, ind);
      case 'print': return [`${ind}${this.output(s, scope)}`];
      default: throw err(`unsupported statement ${s.k}`, L);
    }
  }

  /** Value of the DO variable after a loop that ran to completion. */
  loopFinal(s, scope, line) {
    const a = bare(this.expr(s.start, scope, line));
    const b = this.expr(s.end, scope, line);
    if (!s.step) return `max(${a.code}, ${plusOne(s.end, b)})`;
    const st = this.expr(s.step, scope, line);
    return `${wrap(a, P.add)} + max(0, (${wrap(b, P.add)} - ${wrap(a, P.mul)} + ${wrap(st, P.mul)}) // ${wrap(st, P.unary)}) * ${wrap(st, P.unary)}`;
  }

  condition(e, scope, line) {
    const c = this.expr(e, scope, line);
    if (c.rank) throw err('IF/WHILE condition must be a single LOGICAL value (use ANY/ALL for arrays)', line, null, 'SYNTAX_ERROR');
    if (c.type.base !== 'logical') throw err('IF/WHILE condition must be LOGICAL', line, null, 'SYNTAX_ERROR');
    return c.code;
  }

  assignment(s, scope) {
    const L = s.line;
    const v = bare(this.expr(s.value, scope, L));
    if (s.target.e === 'name') {
      const f = scope.find(s.target.name);
      if (!f) throw err(`${s.target.name} is not declared`, L, null, 'SYNTAX_ERROR');
      const sym = f.sym;
      if (sym.param) throw err(`${sym.name} is a PARAMETER (constant) and cannot be assigned`, L, null, 'SYNTAX_ERROR');
      if (sym.dims) {
        if (sym.type.base === 'character') throw err('CHARACTER arrays are not supported', L, 'CHARACTER array');
        return `${sym.py}[...] = ${v.code}`;
      }
      if (v.rank) throw err(`cannot assign an array to the single value ${sym.name}`, L, null, 'SYNTAX_ERROR');
      return `${sym.py} = ${this.convertValue(sym, v, L)}`;
    }
    const f = scope.find(s.target.name);
    if (!f?.sym.dims) throw err(`${s.target.name}(...) = ... needs ${s.target.name} to be an array`, L, 'statement function');
    const ref = this.arrayRef(s.target, f.sym, scope, L);
    if (!ref.rank && v.rank) throw err('cannot assign an array to a single element', L, null, 'SYNTAX_ERROR');
    return `${ref.code} = ${v.code}`;
  }

  callStatement(s, scope, ind) {
    const L = s.line;
    // Intrinsic subroutines
    if (s.name === 'cpu_time') {
      this.imports.add('time');
      return [`${ind}${this.lvalue(s.args[0], scope, L)} = time.process_time()`];
    }
    if (s.name === 'random_number') {
      const x = this.expr(s.args[0], scope, L);
      this.warn('RANDOM_NUMBER uses NumPy random numbers, so values differ from gfortran.');
      return [`${ind}${x.rank ? `${x.code}[...] = np.random.random(${x.code}.shape)` : `${this.lvalue(s.args[0], scope, L)} = np.random.random()`}`];
    }
    if (s.name === 'random_seed') { this.warn('RANDOM_SEED is ignored.'); return [`${ind}pass  # RANDOM_SEED ignored`]; }
    if (s.name === 'exit' && !this.findProc('exit', scope)) {
      this.use('_stop');
      return [`${ind}_stop(${s.args[0] ? this.expr(s.args[0], scope, L).code : 0})`];
    }

    const proc = this.findProc(s.name, scope);
    if (!proc) throw err(`subroutine ${s.name} is not defined in this file`, L, `CALL ${s.name.toUpperCase()}`);
    if (proc.kind !== 'subroutine') throw err(`${s.name} is a FUNCTION, not a SUBROUTINE`, L, null, 'SYNTAX_ERROR');
    const args = this.actualArgs(proc, s.args, scope, L);
    const callCode = `${proc.py}(${args.map((a) => a.code).join(', ')})`;
    if (!proc.outs.size) return [`${ind}${callCode}`];
    const targets = [...proc.outs].sort((a, b) => a - b).map((i) => {
      const a = args[i];
      if (a.node.e === 'name' && !a.sym?.param) return a.code;
      if (a.elementOf) return a.code;
      return '_';
    });
    if (targets.every((t) => t === '_')) return [`${ind}${callCode}`];
    return [`${ind}${targets.join(', ')} = ${callCode}`];
  }

  lvalue(node, scope, line) {
    if (node?.e === 'name') {
      const f = scope.find(node.name);
      if (f && !f.sym.dims && !f.sym.param) return f.sym.py;
    }
    if (node?.e === 'call') {
      const f = scope.find(node.name);
      if (f?.sym.dims) return this.arrayRef(node, f.sym, scope, line).code;
    }
    throw err('expected a variable to store the result in', line, null, 'SYNTAX_ERROR');
  }

  output(s, scope) {
    const L = s.line;
    const items = s.items.map((it) => (it.e === 'impdo' ? this.impliedDo(it, scope, L) : bare(this.expr(it, scope, L))));
    const args = items.map((x) => (x.impdo ? `*${x.code}` : x.code));
    if (s.fmt.star) { this.use('_wl'); return `_wl(${args.join(', ')})`; }
    let spec;
    if (s.fmt.string !== undefined) spec = s.fmt.string;
    else {
      spec = this.formatFor(s.fmt.label, scope);
      if (spec === undefined) throw err(`FORMAT label ${s.fmt.label} not found`, L, null, 'SYNTAX_ERROR');
    }
    if (!/^\s*\(/.test(spec)) throw err(`format ${JSON.stringify(spec)} must start with (`, L, null, 'SYNTAX_ERROR');
    if (/(^|[^A-Za-z'"])\d*[Hh]/.test(spec.replace(/'[^']*'|"[^"]*"/g, ''))) throw err('Hollerith (nH...) format items are not supported; use quotes', L, 'Hollerith');
    this.use('_wf');
    return `_wf(${pyString(spec)}${args.length ? ', ' : ''}${args.join(', ')})`;
  }

  formatFor(label, scope) {
    for (let s = scope; s; s = s.parent) if (s.unit.formats[label] !== undefined) return s.unit.formats[label];
    return undefined;
  }
}

// ---------------------------------------------------------------- helpers

const INTRINSICS = new Set([
  'sqrt', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh',
  'dsqrt', 'dexp', 'dlog', 'dlog10', 'dsin', 'dcos', 'dtan', 'dasin', 'dacos', 'datan', 'datan2', 'dsinh', 'dcosh', 'dtanh', 'alog', 'alog10',
  'abs', 'iabs', 'dabs', 'mod', 'amod', 'dmod', 'modulo', 'sign', 'isign', 'dsign',
  'min', 'max', 'amin1', 'amax1', 'dmin1', 'dmax1', 'min0', 'max0', 'amin0', 'amax0', 'min1', 'max1', 'dim', 'idim', 'ddim',
  'int', 'ifix', 'idint', 'nint', 'idnint', 'real', 'float', 'dble', 'sngl', 'dfloat', 'aint', 'dint', 'anint', 'dnint', 'floor', 'ceiling',
  'sum', 'product', 'maxval', 'minval', 'size', 'shape', 'lbound', 'ubound', 'dot_product', 'matmul', 'transpose',
  'count', 'any', 'all', 'merge', 'reshape', 'huge', 'tiny', 'epsilon', 'kind', 'selected_real_kind', 'selected_int_kind',
  'len', 'len_trim', 'trim', 'adjustl', 'adjustr', 'index', 'repeat', 'char', 'achar', 'ichar', 'iachar',
]);

/** All variable names read in an expression. */
function namesIn(e, out = []) {
  if (!e || typeof e !== 'object') return out;
  if (e.e === 'name') out.push(e.name);
  if (e.e === 'call') { out.push(e.name); e.args.forEach((a) => namesIn(a.e === 'kwarg' ? a.value : a, out)); }
  for (const k of ['l', 'r', 'x', 'lo', 'hi', 'stride', 'start', 'end', 'step']) if (e[k]) namesIn(e[k], out);
  if (e.items) e.items.forEach((x) => namesIn(x, out));
  return out;
}

/** Is `v` read anywhere in the unit outside `loop`'s body (including internal procedures)? */
function readOutside(v, loop, unit) {
  const reads = (stmts) => stmts.some((s) => {
    if (s === loop) return [s.start, s.end, s.step].some((x) => x && namesIn(x).includes(v));
    const exprs = [];
    switch (s.k) {
      case 'assign': exprs.push(s.value); if (s.target.e === 'call') exprs.push(...s.target.args); break;
      case 'do': exprs.push(s.start, s.end, s.step); break;
      case 'dowhile': exprs.push(s.cond); break;
      case 'if': exprs.push(...s.branches.map((b) => b.cond)); break;
      case 'call': exprs.push(...s.args); break;
      case 'print': exprs.push(...s.items); break;
      case 'stop': exprs.push(s.code); break;
      default: break;
    }
    if (exprs.some((x) => x && namesIn(x).includes(v))) return true;
    const kids = s.k === 'if' ? [...s.branches.map((b) => b.body), s.elseBody ?? []] : s.body ? [s.body] : [];
    return kids.some(reads);
  });
  return reads(unit.body) || unit.contains.some((u) => reads(u.body));
}

/** A parenthesised expression used as a whole argument or right-hand side needs no parentheses. */
function bare(x) {
  return x.bare !== undefined ? { ...x, code: x.bare, prec: P.cmp - 1 } : x;
}

function pyString(s) {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

function pyFloat(x) {
  if (!Number.isFinite(x)) throw err('constant overflows', null);
  const s = String(x);
  return /[.eE]/.test(s) ? s : `${s}.0`;
}

/** Code for (subscript - lowerBound), simplifying literal arithmetic. */
function offset(node, x, lb) {
  if (lb.value === undefined) return `${wrap(x, P.add)} - ${lb.code}`;
  if (lb.value === 0) return x.code;
  if (node.e === 'int') return String(Number(node.v) - lb.value);
  if (node.e === 'bin' && node.op === '+' && node.r.e === 'int') {
    const c = Number(node.r.v) - lb.value;
    const left = x.code.slice(0, x.code.lastIndexOf(' + '));
    if (c === 0) return left;
    return `${left} ${c > 0 ? '+' : '-'} ${Math.abs(c)}`;
  }
  return `${wrap(x, P.add)} - ${lb.value}`.replace('- -', '+ ');
}

/** Code for (hi - lowerBound + 1), the exclusive end of a Python slice. */
function offsetPlusOne(node, x, lb) {
  if (lb.value === 1) return x.code;
  if (lb.value === undefined) return `${wrap(x, P.add)} - ${lb.code} + 1`;
  if (node.e === 'int') return String(Number(node.v) - lb.value + 1);
  const c = 1 - lb.value;
  return c === 0 ? x.code : `${wrap(x, P.add)} ${c > 0 ? '+' : '-'} ${Math.abs(c)}`;
}

function plusOne(node, x) {
  if (node.e === 'int') return String(Number(node.v) + 1);
  if (node.e === 'bin' && node.op === '-' && node.r.e === 'int' && node.r.v === '1') return x.code.slice(0, x.code.lastIndexOf(' - '));
  return `${wrap(x, P.add)} + 1`;
}

function minusOne(node, x) {
  if (node.e === 'int') return String(Number(node.v) - 1);
  return `${wrap(x, P.add)} - 1`;
}
