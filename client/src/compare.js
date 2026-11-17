// Fortran vs Python output comparison (requirement R5.6).

export const MATCH_TOLERANCE = 1e-6; // R5.7

function diff(a, b) {
  if (Number.isNaN(a) && Number.isNaN(b)) return { abs: 0, rel: 0 };
  if (Number.isNaN(a) || Number.isNaN(b)) return { abs: Infinity, rel: Infinity };
  if (a === b) return { abs: 0, rel: 0 }; // also equal infinities
  const abs = Math.abs(a - b);
  if (!Number.isFinite(abs)) return { abs: Infinity, rel: Infinity };
  return { abs, rel: abs / Math.max(Math.abs(a), Math.abs(b)) };
}

/**
 * @param {{ columns: string[], rows: number[][] }} fortran
 * @param {{ columns: string[], rows: number[][] }} python
 * @param {{ fortranText?: string, pythonText?: string }} [texts] raw printouts, to detect byte-identical output
 * @returns {{ verdict: 'identical'|'match'|'differs'|'incomparable', reason?: string, worstRel: number,
 *             worst?: { column: string, row: number }, columns: { name: string, maxAbs: number, maxRel: number }[],
 *             rows: { fortran: number, python: number } }}
 */
export function compareTraces(fortran, python, texts = {}) {
  const rows = { fortran: fortran.rows.length, python: python.rows.length };
  const base = { rows, columns: [], worstRel: Infinity };
  if (fortran.columns.join(' ') !== python.columns.join(' ')) {
    return { ...base, verdict: 'incomparable', reason: `columns differ: Fortran has ${fortran.columns.join(', ') || 'none'}, Python has ${python.columns.join(', ') || 'none'}` };
  }
  if (rows.fortran !== rows.python) {
    return { ...base, verdict: 'incomparable', reason: `row counts differ: Fortran printed ${rows.fortran}, Python printed ${rows.python}` };
  }
  if (!rows.fortran) return { ...base, verdict: 'incomparable', reason: 'neither program printed any data rows' };

  let worstRel = 0;
  let worst;
  const columns = fortran.columns.map((name, c) => {
    let maxAbs = 0;
    let maxRel = 0;
    for (let r = 0; r < rows.fortran; r += 1) {
      const d = diff(fortran.rows[r][c], python.rows[r][c]);
      if (d.abs > maxAbs) maxAbs = d.abs;
      if (d.rel > maxRel) maxRel = d.rel;
      if (d.rel > worstRel) { worstRel = d.rel; worst = { column: name, row: r + 1 }; }
    }
    return { name, maxAbs, maxRel };
  });

  let verdict = worstRel <= MATCH_TOLERANCE ? 'match' : 'differs';
  if (texts.fortranText !== undefined && texts.fortranText === texts.pythonText) verdict = 'identical';
  return { verdict, rows, columns, worstRel, ...(worst ? { worst } : {}) };
}

/** Short human summary of a comparison. */
export function describeComparison(c) {
  switch (c.verdict) {
    case 'identical': return 'RESURRECTED: the Python printout is byte-identical to Fortran';
    case 'match': return `RESURRECTED: Python matches Fortran within ${MATCH_TOLERANCE} (largest relative difference ${c.worstRel.toExponential(1)})`;
    case 'differs': return `DIFFERENT: largest relative difference ${Number.isFinite(c.worstRel) ? c.worstRel.toExponential(2) : 'infinite'} in column ${c.worst.column}, row ${c.worst.row}`;
    default: return `CANNOT COMPARE: ${c.reason}`;
  }
}
