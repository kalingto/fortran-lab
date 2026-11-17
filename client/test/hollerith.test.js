import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { holesFor, encodeCard, firstCard, ROWS } from '../src/theme/hollerith.js';

describe('IBM 029 Hollerith codes', () => {
  it.each([
    ['0', [0]], ['7', [7]],
    ['A', [12, 1]], ['I', [12, 9]], ['J', [11, 1]], ['R', [11, 9]], ['S', [0, 2]], ['Z', [0, 9]],
    ['/', [0, 1]], ['&', [12]], ['-', [11]], [' ', []],
    ['.', [12, 3, 8]], ['(', [12, 5, 8]], [')', [11, 5, 8]], ['*', [11, 4, 8]], ['+', [12, 6, 8]],
    [',', [0, 3, 8]], ['=', [6, 8]], ["'", [5, 8]], ['$', [11, 3, 8]],
  ])('%s', (ch, holes) => { expect(holesFor(ch)).toEqual(holes); });

  it('punches lower case as capitals', () => { expect(holesFor('k')).toEqual(holesFor('K')); });

  it('every printable character the keypunch knows has a unique code', () => {
    const chars = [...' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ&-/.<(+|!$*);,%_>?:#@\'="'];
    const codes = chars.map((c) => holesFor(c).join(','));
    expect(new Set(codes).size).toBe(chars.length);
  });

  it('property: a card always has 80 columns, holes only in valid rows, at most 3 per column', () => {
    fc.assert(fc.property(fc.string({ maxLength: 120 }), (s) => {
      const card = encodeCard(s);
      return card.length === 80 && card.every((c) => c.holes.length <= 3 && c.holes.every((r) => ROWS.includes(r)));
    }), { numRuns: 500 });
  });

  it('characters the keypunch cannot type become ?', () => {
    expect(encodeCard('x{y')[1]).toEqual({ ch: '?', holes: [0, 7, 8] });
  });

  it('first card skips comments', () => {
    expect(firstCard('C     COMMENT\n      PROGRAM OSC77\n', 'fixed')).toBe('      PROGRAM OSC77');
    expect(firstCard('! comment\n\nprogram p\n', 'free')).toBe('program p');
  });
});
