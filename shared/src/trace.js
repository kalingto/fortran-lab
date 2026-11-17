// Trace parsing and formatting shared by the server (Fortran output) and the
// browser (Pyodide output). See requirements R3.

/** Maximum number of individual warnings kept; the rest are only counted. */
export const MAX_WARNINGS = 100;

const DECIMAL = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)`;
// 1.0, 1.0E+2, 1.0D-3, 1.0Q5 (D and Q are Fortran double/quad exponents)
const WITH_LETTER = new RegExp(`^(${DECIMAL})(?:[eEdDqQ]([+-]?\\d+))?$`);
// Fortran drops the exponent letter for 3-digit exponents: 0.1234-100
const NO_LETTER = new RegExp(`^(${DECIMAL})([+-]\\d+)$`);
const NAN = /^[+-]?nan$/i;
const INF = /^([+-]?)inf(?:inity)?$/i;
const SEPARATOR = /[\s,]+/;
const COLUMN_NAME = /^[^\s,]+$/;

/**
 * Parse one Fortran or Python number token.
 * @param {string} token
 * @returns {number | null} the value, or null if the token is not a number
 */
export function parseFortranNumber(token) {
  let m = WITH_LETTER.exec(token);
  if (m) return Number(m[2] === undefined ? m[1] : `${m[1]}e${m[2]}`);
  m = NO_LETTER.exec(token);
  if (m) return Number(`${m[1]}e${m[2]}`);
  if (NAN.test(token)) return NaN;
  m = INF.exec(token);
  if (m) return m[1] === '-' ? -Infinity : Infinity;
  return null;
}

function splitTokens(text) {
  const trimmed = text.trim();
  return trimmed === '' ? [] : trimmed.split(SEPARATOR).filter(Boolean);
}

/**
 * Parse program stdout into a Trace.
 *
 * - If the first non-blank line starts with `#`, its tokens are the column names.
 *   Otherwise columns are named c0, c1, ... from the first data line.
 * - Blank lines and lines starting with `!` or `#` are ignored.
 * - Lines with a non-numeric token or a wrong column count are skipped with a warning.
 * - NaN and Infinity values are kept in the row and reported as warnings.
 *
 * Never throws.
 *
 * @param {string} text
 * @returns {{ columns: string[], rows: number[][], warnings: {line:number, code:string, message:string}[], skippedWarnings: number }}
 */
export function parseTrace(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const rows = [];
  const warnings = [];
  let skippedWarnings = 0;
  let columns = null;
  let seenContent = false;

  const warn = (line, code, message) => {
    if (warnings.length < MAX_WARNINGS) warnings.push({ line, code, message });
    else skippedWarnings += 1;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const raw = lines[i].trim();
    if (splitTokens(raw).length === 0) continue; // blank or separators only, e.g. ","

    if (raw.startsWith('#') || raw.startsWith('!')) {
      if (!seenContent && raw.startsWith('#')) {
        const names = splitTokens(raw.slice(1));
        if (names.length > 0) columns = names;
      }
      seenContent = true;
      continue;
    }
    seenContent = true;

    const tokens = splitTokens(raw);
    const values = tokens.map(parseFortranNumber);
    const bad = values.indexOf(null);
    if (bad !== -1) {
      warn(lineNo, 'NOT_NUMERIC', `Line ${lineNo}: "${tokens[bad].slice(0, 40)}" is not a number; line skipped`);
      continue;
    }

    if (columns === null) columns = values.map((_, k) => `c${k}`);
    if (values.length !== columns.length) {
      warn(lineNo, 'COLUMN_COUNT', `Line ${lineNo}: expected ${columns.length} values, got ${values.length}; line skipped`);
      continue;
    }

    if (values.some((v) => !Number.isFinite(v))) {
      warn(lineNo, 'NON_FINITE', `Line ${lineNo}: contains NaN or Infinity; excluded from plotting`);
    }
    rows.push(values);
  }

  return { columns: columns ?? [], rows, warnings, skippedWarnings };
}

function formatNumber(n) {
  if (Object.is(n, -0)) return '-0';
  return String(n); // shortest string that round-trips; also NaN, Infinity, -Infinity
}

/**
 * Format a Trace as text that `parseTrace` reads back to an equal Trace.
 * @param {{ columns: string[], rows: number[][] }} trace
 * @returns {string}
 */
export function formatTrace({ columns, rows }) {
  for (const name of columns) {
    if (!COLUMN_NAME.test(name)) throw new TypeError(`Invalid column name: ${JSON.stringify(name)}`);
  }
  const lines = [`# ${columns.join(' ')}`];
  for (const row of rows) {
    if (row.length !== columns.length) {
      throw new TypeError(`Row has ${row.length} values, expected ${columns.length}`);
    }
    lines.push(row.map(formatNumber).join(' '));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Convert row-major rows into one Float64Array per column for plotting.
 * @param {{ columns: string[], rows: number[][] }} trace
 * @returns {Record<string, Float64Array>}
 */
export function toColumnar({ columns, rows }) {
  const out = {};
  columns.forEach((name, k) => {
    const col = new Float64Array(rows.length);
    for (let r = 0; r < rows.length; r += 1) col[r] = rows[r][k];
    out[name] = col;
  });
  return out;
}
