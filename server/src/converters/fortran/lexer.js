// Stage 2: one logical statement -> tokens. Fortran is case-insensitive, so names are lowercased.
import { ConvertError } from './source.js';

const DOT_OPS = {
  '.eq.': '==', '.ne.': '/=', '.lt.': '<', '.le.': '<=', '.gt.': '>', '.ge.': '>=',
  '.and.': '.and.', '.or.': '.or.', '.not.': '.not.', '.eqv.': '.eqv.', '.neqv.': '.neqv.',
};
const PUNCT = ['**', '//', '==', '/=', '<=', '>=', '=>', '::', '(/', '/)', '*', '/', '+', '-', '<', '>', '=', '(', ')', '[', ']', ',', ':', '%'];

// digits[.digits][exp] | .digits[exp] with optional _kind. A trailing '.' is part of the
// number unless it starts a dot-operator such as 1.eq.2
const NUMBER = /^(?:(\d+)(\.(?!(?:eq|ne|lt|le|gt|ge|and|or|not|eqv|neqv|true|false)\.)\d*)?|(\.\d+))([eEdDqQ][+-]?\d+)?(?:_(\w+))?/;

/**
 * @typedef {{ t: 'name'|'int'|'real'|'string'|'logical'|'op'|'eof', v: any, kind?: string|null,
 *             exp?: string|null, raw?: string, col: number }} Token
 */

/** @returns {Token[]} */
export function tokenize(text, line) {
  const toks = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') { i += 1; continue; }
    const rest = text.slice(i);

    if (ch === "'" || ch === '"') {
      let j = i + 1;
      let s = '';
      for (;;) {
        if (j >= text.length) throw new ConvertError('unterminated string', { line, code: 'SYNTAX_ERROR' });
        if (text[j] === ch) {
          if (text[j + 1] === ch) { s += ch; j += 2; continue; }
          break;
        }
        s += text[j]; j += 1;
      }
      toks.push({ t: 'string', v: s, col: i });
      i = j + 1;
      continue;
    }

    const logical = /^\.(true|false)\.(?:_(\w+))?/i.exec(rest);
    if (logical) { toks.push({ t: 'logical', v: logical[1].toLowerCase() === 'true', col: i }); i += logical[0].length; continue; }

    const dot = /^\.[a-z]+\./i.exec(rest);
    if (dot && DOT_OPS[dot[0].toLowerCase()]) {
      toks.push({ t: 'op', v: DOT_OPS[dot[0].toLowerCase()], col: i });
      i += dot[0].length;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      const m = NUMBER.exec(rest);
      if (m && m[0] !== '.') {
        const [raw, intPart, frac, dotFrac, exp, kind] = m;
        const isReal = Boolean(frac || dotFrac || exp);
        toks.push({
          t: isReal ? 'real' : 'int',
          raw,
          v: isReal ? `${intPart ?? ''}${frac ?? dotFrac ?? ''}` : intPart,
          exp: exp ?? null,
          kind: kind ? kind.toLowerCase() : null,
          col: i,
        });
        i += raw.length;
        continue;
      }
    }

    const name = /^[a-z][a-z0-9_]*/i.exec(rest);
    if (name) { toks.push({ t: 'name', v: name[0].toLowerCase(), col: i }); i += name[0].length; continue; }

    const p = PUNCT.find((x) => rest.startsWith(x));
    if (p) { toks.push({ t: 'op', v: p, col: i }); i += p.length; continue; }

    throw new ConvertError(`unexpected character "${ch}"`, { line, code: 'SYNTAX_ERROR' });
  }
  toks.push({ t: 'eof', v: null, col: text.length });
  return toks;
}
