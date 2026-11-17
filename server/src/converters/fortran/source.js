// Stage 1: physical lines -> logical statements.
// Handles comments, continuation lines, statement labels and ';' separators
// for both fixed form (F77 punched-card layout) and free form (F90+).

export class ConvertError extends Error {
  /**
   * @param {string} message
   * @param {{ line?: number|null, construct?: string, code?: string }} [info]
   */
  constructor(message, { line = null, construct = null, code = 'UNSUPPORTED_CONSTRUCT' } = {}) {
    super(line ? `Line ${line}: ${message}` : message);
    this.name = 'ConvertError';
    this.code = code;
    this.line = line;
    this.construct = construct;
  }
}

/** Index of a '!' comment outside quotes, or -1. Also reports an unterminated quote. */
function scanLine(text, startQuote = null) {
  let quote = startQuote;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        if (text[i + 1] === quote) i += 1; // doubled quote inside a string
        else quote = null;
      }
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '!') return { comment: i, quote: null };
  }
  return { comment: -1, quote };
}

/** Split on ';' outside quotes. */
function splitSemicolons(text) {
  const parts = [];
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = null; } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === ';') { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function pushStatement(out, text, line, label) {
  const parts = splitSemicolons(text);
  parts.forEach((p, k) => out.push({ text: p, line, label: k === 0 ? label : null }));
  if (parts.length === 0 && label !== null) out.push({ text: 'continue', line, label });
}

/**
 * @param {string} source
 * @param {'free'|'fixed'} form
 * @returns {{ text: string, line: number, label: number|null }[]}
 */
export function toStatements(source, form) {
  const lines = String(source).replace(/\r\n?/g, '\n').replace(/\t/g, '      ').split('\n');
  return form === 'fixed' ? fixedForm(lines) : freeForm(lines);
}

function fixedForm(lines) {
  const out = [];
  let cur = null; // { text, line, label }
  const flush = () => { if (cur) pushStatement(out, cur.text, cur.line, cur.label); cur = null; };

  lines.forEach((raw, i) => {
    const n = i + 1;
    if (/^[cC*!]/.test(raw) || raw.trim() === '') return; // comment card or blank
    const line = raw.slice(0, 72);
    const labelField = line.slice(0, 5);
    const col6 = line[5] ?? ' ';
    let body = line.slice(6);
    if (labelField.trim().startsWith('!')) return;
    if (!/^[ 0-9]*$/.test(labelField)) {
      throw new ConvertError('fixed form: columns 1-5 may only hold a statement label. Is FORM set correctly?', { line: n, construct: 'fixed-form layout', code: 'SYNTAX_ERROR' });
    }
    const { comment } = scanLine(body);
    if (comment !== -1) body = body.slice(0, comment);
    if (col6 !== ' ' && col6 !== '0') {
      if (!cur) throw new ConvertError('continuation line with nothing to continue', { line: n, code: 'SYNTAX_ERROR' });
      cur.text += body;
      return;
    }
    flush();
    const label = labelField.trim() ? Number(labelField.trim()) : null;
    cur = { text: body, line: n, label };
  });
  flush();
  return out;
}

function freeForm(lines) {
  const out = [];
  let cur = null; // statement being continued: { text, line, label }
  let quote = null; // open quote character when a string continues across '&'

  lines.forEach((raw, i) => {
    const n = i + 1;
    let text = raw;
    if (cur) {
      // A continuation line may start with an optional '&'; inside a string it is required.
      const stripped = text.replace(/^\s*&/, '');
      if (quote && stripped === text) {
        throw new ConvertError('a string continued with & must resume with & on the next line', { line: n, code: 'SYNTAX_ERROR' });
      }
      text = stripped;
    }
    const scan = scanLine(text, quote);
    if (scan.comment !== -1) text = text.slice(0, scan.comment);
    const continues = /&\s*$/.test(text);
    if (continues) text = text.replace(/&\s*$/, '');
    else if (scan.quote) throw new ConvertError('unterminated string', { line: n, code: 'SYNTAX_ERROR' });
    const wasInString = Boolean(quote);
    quote = continues ? scan.quote : null;

    if (cur) {
      cur.text += wasInString ? text : ` ${text}`;
      if (!continues) { pushStatement(out, cur.text, cur.line, cur.label); cur = null; }
      return;
    }
    if (text.trim() === '' && !continues) return;
    const m = /^\s*(\d{1,5})\s+(.*)$/.exec(text);
    const label = m ? Number(m[1]) : null;
    const body = m ? m[2] : text;
    if (continues) cur = { text: body, line: n, label };
    else pushStatement(out, body, n, label);
  });
  if (cur) throw new ConvertError('the last line ends with & but nothing follows', { line: cur.line, code: 'SYNTAX_ERROR' });
  return out;
}
