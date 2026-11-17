// Python helpers emitted into converted programs. Each entry lists the helpers it needs;
// codegen includes only what the program uses.

export const HELPERS = {
  _idiv: {
    doc: 'integer division truncating toward zero (Fortran), unlike Python //',
    code: `def _idiv(a, b):
    if isinstance(a, np.ndarray) or isinstance(b, np.ndarray):
        return np.sign(a) * np.sign(b) * (np.abs(a) // np.abs(b))
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b >= 0) else -q`,
  },
  _imod: {
    doc: 'integer MOD with the sign of the first argument (Fortran), unlike Python %',
    code: `def _imod(a, p):
    if isinstance(a, np.ndarray) or isinstance(p, np.ndarray):
        return np.fmod(a, p)
    return a - _idiv(a, p) * p`,
    needs: ['_idiv'],
  },
  _ipow: {
    doc: 'integer ** integer stays an integer (2**-1 == 0 in Fortran)',
    code: `def _ipow(a, b):
    if b >= 0:
        return a ** b
    if a == 1:
        return 1
    if a == -1:
        return 1 if b % 2 == 0 else -1
    if a == 0:
        raise ZeroDivisionError('0 ** negative integer')
    return 0`,
  },
  _rpow: {
    doc: 'real ** real; a negative base gives NaN as in Fortran (Python would give a complex number)',
    code: `def _rpow(a, b):
    return np.power(np.float64(a) if not isinstance(a, np.ndarray) else a, b)`,
  },
  _nint: {
    doc: 'NINT: round half away from zero (Python round() rounds half to even)',
    code: `def _nint(x):
    if isinstance(x, np.ndarray):
        return (np.sign(x) * np.floor(np.abs(x) + 0.5)).astype(np.int64)
    return int(math.copysign(math.floor(abs(x) + 0.5), x))`,
  },
  _anint: {
    doc: 'ANINT: round half away from zero, keep REAL type',
    code: `def _anint(x):
    return np.sign(x) * np.floor(np.abs(x) + 0.5)`,
  },
  _isign: {
    doc: 'SIGN(a, b) for integers',
    code: `def _isign(a, b):
    return abs(a) if b >= 0 else -abs(a)`,
  },
  _range: {
    doc: 'Fortran DO loop values for a step whose sign is only known at run time',
    code: `def _range(start, stop, step):
    if step == 0:
        raise ValueError('DO loop step is zero')
    return range(start, stop + (1 if step > 0 else -1), step)`,
  },
  _rsl: {
    doc: 'array section lo:hi:stride for a negative or run-time stride (0-based, inclusive hi)',
    code: `def _rsl(lo, hi, st):
    if st > 0:
        return slice(lo, hi + 1, st)
    return slice(lo, hi - 1 if hi - 1 >= 0 else None, st)`,
  },
  _pad: {
    doc: 'CHARACTER(len=n) assignment pads with blanks or truncates',
    code: `def _pad(s, n):
    s = str(s)
    return s[:n].ljust(n)`,
  },
  _stop: {
    doc: 'STOP / ERROR STOP',
    code: `def _stop(code=None, error=False):
    if code is not None:
        print(('ERROR STOP ' if error else 'STOP ') + str(code).strip(), file=sys.stderr)
    elif error:
        print('ERROR STOP', file=sys.stderr)
    if isinstance(code, (int, np.integer)):
        raise SystemExit(int(code))
    raise SystemExit(1 if error else 0)`,
  },
  _items: {
    doc: 'flatten output items; arrays are written in Fortran (column-major) order',
    code: `def _items(items):
    for it in items:
        if isinstance(it, np.ndarray):
            yield from it.ravel(order='F').tolist()
        elif isinstance(it, np.generic):
            yield it.item()
        else:
            yield it`,
  },
  _wl: {
    doc: 'list-directed output: PRINT * / WRITE(*,*), laid out like gfortran',
    code: `def _wl_real(x):
    # gfortran REAL(8): 17 significant digits, right-aligned in 21 columns, then a
    # 5-column exponent field ("E-003") that is blank in fixed notation.
    if math.isnan(x):
        return 'NaN'.rjust(26)
    if math.isinf(x):
        return ('-Infinity' if x < 0 else 'Infinity').rjust(26)
    a = abs(x)
    if a == 0:
        return f'{x:.16f}'.rjust(21) + '     '
    if 0.1 <= a < 1e17:
        digits = len(str(int(a))) if a >= 1 else 0
        t = f'{x:.{17 - digits}f}'
        return (t if '.' in t else t + '.').rjust(21) + '     '
    m, e = f'{x:.16E}'.split('E')
    ex = int(e)
    return (m + 'E' + ('+' if ex >= 0 else '-') + str(abs(ex)).zfill(3)).rjust(26)


def _wl(*items):
    out = []
    prev = None  # kind of the previous item
    for v in _items(items):
        if isinstance(v, bool):
            out.append(' T' if v else ' F')
            prev = 'logical'
        elif isinstance(v, int):
            out.append(f'{v:12d}' if -10**10 < v < 10**11 else ' ' + str(v))
            prev = 'number'
        elif isinstance(v, float):
            out.append(_wl_real(v))
            prev = 'number'
        else:
            out.append(str(v) if prev == 'string' else ' ' + str(v))
            prev = 'string'
    print(''.join(out) if out else '')`,
    needs: ['_items'],
  },
  _wf: {
    doc: 'formatted output: FORMAT / (es14.6) / (a, f8.3) ...',
    code: `_FMT_CACHE = {}


def _fmt_parse(spec):
    if spec in _FMT_CACHE:
        return _FMT_CACHE[spec]
    s = spec.strip()
    pos = 0

    def skip():
        nonlocal pos
        while pos < len(s) and s[pos] in ' ,':
            pos += 1

    def num():
        nonlocal pos
        start = pos
        while pos < len(s) and s[pos].isdigit():
            pos += 1
        return int(s[start:pos]) if pos > start else None

    def group():
        nonlocal pos
        items = []
        while True:
            skip()
            if pos >= len(s):
                raise ValueError('format: missing )')
            ch = s[pos]
            if ch == ')':
                pos += 1
                return items
            if ch in '\\'"':
                q = ch
                pos += 1
                text = ''
                while True:
                    if pos >= len(s):
                        raise ValueError('format: unterminated string')
                    if s[pos] == q:
                        if pos + 1 < len(s) and s[pos + 1] == q:
                            text += q
                            pos += 2
                            continue
                        pos += 1
                        break
                    text += s[pos]
                    pos += 1
                items.append(('lit', text))
                continue
            if ch == '/':
                pos += 1
                items.append(('nl',))
                continue
            if ch == ':':
                pos += 1
                items.append(('colon',))
                continue
            sign = 1
            if ch == '-':
                sign = -1
                pos += 1
            r = num()
            if r is not None:
                r *= sign
            while pos < len(s) and s[pos] == ' ':
                pos += 1
            if pos < len(s) and s[pos] == '(':
                pos += 1
                items.append(('group', 1 if r is None else r, group()))
                continue
            two = s[pos:pos + 2].upper()
            if two in ('ES', 'EN', 'TL', 'TR', 'SP', 'SS', 'BN', 'BZ'):
                name = two
                pos += 2
            elif pos < len(s) and s[pos].upper() in 'AIFLDEGTXPS':
                name = s[pos].upper()
                pos += 1
            else:
                raise ValueError(f'format: unsupported or invalid descriptor at {s[pos:pos + 8]!r}')
            if name == 'P':
                items.append(('scale', r or 0))
                continue
            if name == 'X':
                items.append(('x', r or 1))
                continue
            if name in ('SP', 'SS', 'S', 'BN', 'BZ'):
                items.append(('sign', name))
                continue
            w = num()
            d = e = None
            if pos < len(s) and s[pos] == '.':
                pos += 1
                d = num()
            if pos < len(s) and s[pos].upper() == 'E' and name in ('E', 'ES', 'EN', 'D', 'G'):
                pos += 1
                e = num()
            if name in ('T', 'TL', 'TR'):
                items.append(('tab', name, w or 1))
                continue
            desc = ('data', name, w, d, e)
            for _ in range(r if r else 1):
                items.append(desc)

    skip()
    if not s.startswith('('):
        raise ValueError('format must start with (')
    pos = 1
    tree = group()
    _FMT_CACHE[spec] = tree
    return tree


def _fit(text, w):
    if w is None or w == 0:
        return text
    return '*' * w if len(text) > w else text.rjust(w)


def _fmt_exp(x, w, d, e, k, letter, es):
    if math.isnan(x):
        return _fit('NaN', w)
    if math.isinf(x):
        t = '-Infinity' if x < 0 else 'Infinity'
        if w and len(t) > w:
            t = '-Inf' if x < 0 else 'Inf'
        return _fit(t, w)
    neg = x < 0 or (x == 0 and math.copysign(1, x) < 0)
    a = abs(x)
    if es:
        if a == 0:
            mant, ex = '0.' + '0' * d, 0
        else:
            m, ex = f'{a:.{d}e}'.split('e')
            mant, ex = m, int(ex)
    else:
        if a == 0:
            ex = 0
            mant = ('0' * k + '.' + '0' * (d - k + 1)) if k > 0 else ('0.' + '0' * d)
        elif k > 0:
            m, ex = f'{a:.{d}e}'.split('e')
            digits = m.replace('.', '')
            mant = digits[:k] + '.' + digits[k:]
            ex = int(ex) - k + 1
        else:
            m, ex = f'{a:.{max(d + k - 1, 0)}e}'.split('e')
            digits = m.replace('.', '')
            mant = '0.' + '0' * (-k) + digits
            ex = int(ex) + 1 - k
    ed = e if e else 2
    if abs(ex) >= 10 ** ed:
        if e or abs(ex) >= 1000:
            return '*' * (w or 1)
        exp_txt = ('+' if ex >= 0 else '-') + str(abs(ex)).zfill(3)
    else:
        exp_txt = letter + ('+' if ex >= 0 else '-') + str(abs(ex)).zfill(ed)
    text = ('-' if neg else '') + mant + exp_txt
    if w and len(text) > w and mant.startswith('0.'):
        text = ('-' if neg else '') + mant[1:] + exp_txt
    return _fit(text, w)


def _fmt_value(desc, v, state):
    _, name, w, d, e = desc
    if name == 'A':
        t = str(v)
        if w is None:
            return t
        return t[:w] if len(t) >= w else t.rjust(w)
    if name == 'L':
        if not isinstance(v, bool):
            raise TypeError('format L needs a LOGICAL value')
        return _fit('T' if v else 'F', w or 2)
    if name == 'I':
        if isinstance(v, bool) or not isinstance(v, int):
            raise TypeError(f'Expected INTEGER for item {state["n"]} in formatted transfer, got REAL')
        body = str(abs(v)).zfill(d or 0) if not (d == 0 and v == 0) else ''
        sign = '-' if v < 0 else ('+' if state['sp'] else '')
        return _fit(sign + body, w)
    if isinstance(v, bool) or isinstance(v, str):
        raise TypeError(f'Expected REAL for item {state["n"]} in formatted transfer, got {type(v).__name__.upper()}')
    if isinstance(v, int):
        raise TypeError(f'Expected REAL for item {state["n"]} in formatted transfer, got INTEGER')
    x = float(v)
    k = state['k']
    d = 0 if d is None else d
    if name == 'F':
        if math.isnan(x) or math.isinf(x):
            return _fmt_exp(x, w, d, e, k, 'E', True)
        y = x * 10 ** k
        t = f'{abs(y):.{d}f}'
        neg = y < 0 or (y == 0 and math.copysign(1, y) < 0)
        if t.startswith('0.') and w and len(t) + neg >= w:
            t = t[1:]
        t = ('-' if neg else ('+' if state['sp'] else '')) + t
        return _fit(t, w)
    if name in ('ES', 'EN'):
        t = _fmt_exp(x, w, d, e, 1, 'E', True)
    elif name == 'G':
        a = abs(x)
        if a == 0 or (0.1 - 0.5 * 10 ** (-d - 1) <= a < 10 ** d - 0.5):
            n = 1 if a == 0 else int(math.floor(math.log10(a))) + 1
            n = max(min(n, d), 0)
            ew = (e or 2) + 2
            t = _fit(f'{x:.{d - n}f}', (w - ew) if w else None) + ' ' * ew
        else:
            t = _fmt_exp(x, w, d, e, k, 'E', False)
    else:
        t = _fmt_exp(x, w, d, e, k, 'D' if name == 'D' else 'E', False)
    if state['sp'] and x >= 0 and t.strip() and not t.strip().startswith('*'):
        t = _fit('+' + t.strip(), w)
    return t


def _wf(spec, *items):
    tree = _fmt_parse(spec)
    values = list(_items(items))
    lines = []
    rec = {'text': '', 'pos': 0}
    state = {'k': 0, 'sp': False, 'n': 0}

    def put(text):
        t, p = rec['text'], rec['pos']
        rec['text'] = t[:p].ljust(p) + text + t[p + len(text):]
        rec['pos'] = p + len(text)

    def end_record():
        lines.append(rec['text'])
        rec['text'], rec['pos'] = '', 0
    idx = 0
    has_data = []

    def walk(nodes):
        nonlocal idx
        for node in nodes:
            kind = node[0]
            if kind == 'group':
                for _ in range(node[1]):
                    if walk(node[2]) == 'stop':
                        return 'stop'
            elif kind == 'data':
                has_data.append(True)
                if idx >= len(values):
                    return 'stop'
                state['n'] = idx + 1
                put(_fmt_value(node, values[idx], state))
                idx += 1
            elif kind == 'colon':
                if idx >= len(values):
                    return 'stop'
            elif kind == 'lit':
                put(node[1])
            elif kind == 'x':
                rec['pos'] += node[1]
            elif kind == 'nl':
                end_record()
            elif kind == 'scale':
                state['k'] = node[1]
            elif kind == 'sign':
                state['sp'] = node[1] == 'SP'
            elif kind == 'tab':
                if node[1] == 'T':
                    rec['pos'] = max(node[2] - 1, 0)
                elif node[1] == 'TR':
                    rec['pos'] += node[2]
                else:
                    rec['pos'] = max(rec['pos'] - node[2], 0)
        return None

    # Format reversion: when the format ends and items remain, start a new record at the
    # last top-level group (or the whole format if there is none).
    revert = tree
    for i in range(len(tree) - 1, -1, -1):
        if tree[i][0] == 'group':
            revert = tree[i:]
            break
    nodes = tree
    while True:
        r = walk(nodes)
        if r == 'stop' or idx >= len(values):
            break
        if not has_data:
            break
        end_record()
        nodes = revert
    end_record()
    print('\\n'.join(lines))`,
    needs: ['_items'],
  },
};

/** Expand helper names to include dependencies, in a stable order. */
export function helperSource(used) {
  const order = Object.keys(HELPERS);
  const need = new Set();
  const add = (n) => {
    if (need.has(n)) return;
    need.add(n);
    for (const d of HELPERS[n].needs ?? []) add(d);
  };
  for (const n of used) add(n);
  return order.filter((n) => need.has(n)).map((n) => `# ${HELPERS[n].doc}\n${HELPERS[n].code}`).join('\n\n\n');
}
