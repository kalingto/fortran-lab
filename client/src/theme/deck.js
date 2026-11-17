// Turns Fortran source into a deck of 80-column punched cards, one card per line.
// Columns 73-80 carry a sequence number, as programmers punched them so a dropped
// deck could be put back in order.

/** @typedef {'statement'|'comment'|'continuation'|'blank'} CardKind */

/**
 * @param {string} source
 * @param {'fixed'|'free'} form
 * @returns {{ name: string, cards: { n: number, line: string, text: string, kind: CardKind,
 *             label: string|null, seq: string, overlong: boolean, note: string|null }[] }}
 */
export function buildDeck(source, form) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  const name = deckName(lines);
  let prevContinues = false; // free form: previous code line ended with &
  const cards = lines.map((raw, i) => {
    const n = i + 1;
    const line = raw.replace(/\t/g, '      ');
    const seq = `${name}${String(n * 10).padStart(5, '0')}`;
    let kind;
    let label = null;
    let overlong = false;
    let note = null;
    if (!line.trim()) kind = 'blank';
    else if (form === 'fixed') {
      if (/^[cC*!]/.test(line)) kind = 'comment';
      else if (line.length > 5 && line[5] !== ' ' && line[5] !== '0') kind = 'continuation';
      else kind = 'statement';
      if (kind !== 'comment' && /\d/.test(line.slice(0, 5))) label = line.slice(0, 5).trim();
      if (kind !== 'comment' && line.slice(72).trim()) { overlong = true; note = 'columns 73-80 are ignored by the compiler'; }
    } else {
      const code = line.replace(/!.*$/, '');
      if (/^\s*!/.test(line)) kind = 'comment';
      else kind = prevContinues ? 'continuation' : 'statement';
      const m = /^\s*(\d{1,5})\s/.exec(line);
      if (kind !== 'comment' && m) label = m[1];
      if (kind !== 'comment') prevContinues = /&\s*$/.test(code);
      if (line.length > 80) { overlong = true; note = `${line.length} characters: does not fit on one card`; }
    }
    // A card holds 80 columns; columns 73-80 get the sequence number when they are free
    const body = line.slice(0, 80);
    const text = body.length <= 72 || !body.slice(72).trim() ? `${body.slice(0, 72).padEnd(72)}${seq}` : body.padEnd(80);
    return { n, line, text, kind, label, seq, overlong, note };
  });
  return { name, cards };
}

/** Three letters for columns 73-75, from the PROGRAM name ("THR" for THREEBODY). */
export function deckName(lines) {
  for (const l of lines) {
    const m = /^\s*program\s+([a-z][a-z0-9_]*)/i.exec(l);
    if (m) return m[1].replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
  }
  return 'DCK';
}
