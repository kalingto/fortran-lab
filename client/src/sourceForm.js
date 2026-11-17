// Guesses whether Fortran source is written in fixed form (F77 punched-card layout)
// or free form (F90+), so the UI can warn when the FORM setting does not match.
// It only looks for layout that is valid in one form and wrong in the other.

const FIXED_COMMENT = /^[cC*]/;

/**
 * Collect evidence for each form.
 * @param {string} source
 * @returns {{ free: {line:number, reason:string}[], fixed: {line:number, reason:string}[] }}
 */
export function formEvidence(source) {
  const lines = String(source ?? '').split(/\r?\n/);
  const free = [];
  const fixed = [];
  let prevCode = null; // previous non-comment, non-blank line (as written)

  lines.forEach((line, i) => {
    const n = i + 1;
    if (line.trim() === '') return;
    const first = line[0];

    // Free-form comment lines are also fine in fixed form (gfortran accepts ! anywhere except column 6).
    if (/^\s*!/.test(line)) return;

    if (first === '*') {
      // "*" in column 1 is only a comment in fixed form; free form rejects it.
      fixed.push({ line: n, reason: '"*" in column 1 (fixed-form comment card)' });
      return;
    }
    if (first === 'c' || first === 'C') {
      // "C     text" or "C-----" is a comment card in fixed form and a syntax error in free form.
      // Skip things like "c = 1", "c(2) = 0", "call", "character" which are free-form code.
      if (line.length === 1 || /^[cC](?:\s+(?![=(%\s]*[=(%])|[^\w\s=(%&])/.test(line)) {
        fixed.push({ line: n, reason: 'comment card starting with "C" in column 1' });
        return;
      }
    }

    const label = line.slice(0, 5);
    const col6 = line[5] ?? ' ';
    if (/[A-Za-z_]/.test(label)) {
      // Fixed form only allows a numeric label (or blanks) in columns 1-5.
      if (!(FIXED_COMMENT.test(first))) free.push({ line: n, reason: 'statement starts before column 7' });
    } else if (label.trim() === '' && col6 !== ' ' && col6 !== '0' && col6 !== '\t' && prevCode !== null
      && !/&\s*(!.*)?$/.test(prevCode)) {
      // Continuation character in column 6 with no free-form "&" at the end of the previous line.
      fixed.push({ line: n, reason: 'continuation character in column 6' });
    }

    const code = line.replace(/!.*$/, '');
    if (code.length > 72 && code.slice(72).trim() !== '') {
      free.push({ line: n, reason: 'code past column 72 (fixed form would silently ignore it)' });
    }
    prevCode = line;
  });

  return { free, fixed };
}

/**
 * @param {string} source
 * @returns {'free' | 'fixed' | null} null when there is no clear evidence either way
 */
export function detectForm(source) {
  const { free, fixed } = formEvidence(source);
  if (free.length && !fixed.length) return 'free';
  if (fixed.length && !free.length) return 'fixed';
  return null;
}
