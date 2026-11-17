import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { buildDeck, deckName } from '../src/theme/deck.js';

const preset = (f) => readFileSync(new URL(`../../presets/${f}`, import.meta.url), 'utf8');

describe('buildDeck: fixed form (FORTRAN 77)', () => {
  const deck = buildDeck(preset('oscillator77.f'), 'fixed');
  const kinds = (k) => deck.cards.filter((c) => c.kind === k);

  it('one card per source line, each exactly 80 columns', () => {
    expect(deck.cards).toHaveLength(preset('oscillator77.f').trimEnd().split('\n').length);
    expect(deck.cards.every((c) => c.text.length === 80)).toBe(true);
  });

  it('recognises comment, continuation and labelled cards', () => {
    expect(kinds('comment').length).toBeGreaterThan(10);
    expect(kinds('continuation').map((c) => c.line.trim())).toEqual(['&       - C*V']);
    expect(deck.cards.filter((c) => c.label).map((c) => c.label)).toEqual(['10', '100']);
  });

  it('punches a sequence number from the program name in columns 73-80', () => {
    expect(deck.name).toBe('OSC');
    expect(deck.cards[0].text.slice(72)).toBe('OSC00010');
    expect(deck.cards[17].text.slice(72)).toBe('OSC00180');
    expect(deck.cards.some((c) => c.overlong)).toBe(false);
  });

  it('flags code past column 72, which the compiler ignores', () => {
    const d = buildDeck(`      X = 1${' '.repeat(61)}IGNORED`, 'fixed'); // IGNORED starts in column 73
    expect(d.cards[0]).toMatchObject({ overlong: true, note: 'columns 73-80 are ignored by the compiler' });
    expect(d.cards[0].text.slice(72)).toBe('IGNORED '); // their own text stays in 73-80
  });
});

describe('buildDeck: free form', () => {
  it('uses & to find continuation cards and ! for comments', () => {
    const d = buildDeck('program demo\n  ! note\n  x = 1 + &\n      2\n10 continue\nend program', 'free');
    expect(d.cards.map((c) => c.kind)).toEqual(['statement', 'comment', 'statement', 'continuation', 'statement', 'statement']);
    expect(d.cards[4].label).toBe('10');
    expect(d.name).toBe('DEM');
  });

  it('flags lines that do not fit on an 80-column card', () => {
    const d = buildDeck(`x = ${'1 + '.repeat(30)}1`, 'free');
    expect(d.cards[0].overlong).toBe(true);
    expect(d.cards[0].note).toMatch(/does not fit on one card/);
  });

  it('blank lines become blank cards', () => {
    expect(buildDeck('a = 1\n\nb = 2', 'free').cards.map((c) => c.kind)).toEqual(['statement', 'blank', 'statement']);
  });
});

describe('deck properties', () => {
  it('deckName is always 3 characters', () => {
    expect(deckName(['program x'])).toBe('XXX');
    expect(deckName(['no program here'])).toBe('DCK');
    fc.assert(fc.property(fc.array(fc.string({ maxLength: 40 })), (ls) => deckName(ls).length === 3));
  });

  it('every input gives one 80-column card per line with increasing sequence numbers', () => {
    fc.assert(fc.property(fc.array(fc.string({ maxLength: 120 }).map((s) => s.replace(/[\r\n]/g, '')), { minLength: 1, maxLength: 40 }), fc.constantFrom('free', 'fixed'), (ls, form) => {
      const d = buildDeck(ls.join('\n'), form);
      const expected = ls.join('\n').replace(/\n$/, '').split('\n').length;
      return d.cards.length === expected
        && d.cards.every((c, i) => c.text.length === 80 && c.n === i + 1 && c.seq.endsWith(String((i + 1) * 10).padStart(5, '0')));
    }), { numRuns: 400 });
  });
});
