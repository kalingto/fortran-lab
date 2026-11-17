// IBM 029 keypunch (Hollerith) codes for 80-column punched cards.
// A card has 12 rows, top to bottom: 12, 11, 0, 1, 2, ..., 9.

export const ROWS = [12, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

const SPECIAL = {
  ' ': [],
  '&': [12], '-': [11], '/': [0, 1],
  '.': [12, 3, 8], '<': [12, 4, 8], '(': [12, 5, 8], '+': [12, 6, 8], '|': [12, 7, 8],
  '!': [11, 2, 8], '$': [11, 3, 8], '*': [11, 4, 8], ')': [11, 5, 8], ';': [11, 6, 8], '¬': [11, 7, 8],
  ',': [0, 3, 8], '%': [0, 4, 8], '_': [0, 5, 8], '>': [0, 6, 8], '?': [0, 7, 8],
  ':': [2, 8], '#': [3, 8], '@': [4, 8], "'": [5, 8], '=': [6, 8], '"': [7, 8],
};

/**
 * Rows punched for one character, or null if the 029 keypunch cannot type it.
 * Lower-case letters are punched as capitals, as on a real keypunch.
 * @returns {number[] | null}
 */
export function holesFor(ch) {
  const c = ch.toUpperCase();
  if (c >= '0' && c <= '9') return [Number(c)];
  if (c >= 'A' && c <= 'I') return [12, c.charCodeAt(0) - 64];
  if (c >= 'J' && c <= 'R') return [11, c.charCodeAt(0) - 73];
  if (c >= 'S' && c <= 'Z') return [0, c.charCodeAt(0) - 81];
  return SPECIAL[c] ?? null;
}

/**
 * Encode up to 80 characters as card columns.
 * @returns {{ ch: string, holes: number[] }[]} exactly 80 columns
 */
export function encodeCard(text) {
  const cols = [];
  for (const ch of String(text).replace(/\t/g, ' ').slice(0, 80)) {
    const holes = holesFor(ch);
    cols.push(holes ? { ch: ch.toUpperCase(), holes } : { ch: '?', holes: SPECIAL['?'] });
  }
  while (cols.length < 80) cols.push({ ch: ' ', holes: [] });
  return cols;
}

/** The statement a programmer would see on the first card: first non-comment, non-blank line. */
export function firstCard(source, form) {
  const lines = String(source).split(/\r?\n/);
  const isComment = (l) => (form === 'fixed' ? /^[cC*!]/.test(l) : /^\s*!/.test(l));
  return lines.find((l) => l.trim() && !isComment(l)) ?? '';
}
