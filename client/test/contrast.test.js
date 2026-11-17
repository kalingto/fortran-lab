// WCAG 2.x contrast checks for the theme colours (requirement R7.3: AA or better).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const root = /:root\s*{([^}]*)}/.exec(css)[1];
const vars = Object.fromEntries([...root.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));

/** Value of a CSS custom property or a literal colour. */
const c = (v) => (v.startsWith('#') ? v : vars[v] ?? (() => { throw new Error(`unknown colour ${v}`); })());

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a, b) => {
  const [l1, l2] = [luminance(c(a)), luminance(c(b))].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

describe('theme contrast (WCAG AA)', () => {
  it('reads the theme variables from styles.css', () => {
    expect(Object.keys(vars)).toEqual(expect.arrayContaining(['bg', 'panel', 'text', 'dim', 'accent', 'amber', 'bad', 'edge']));
  });

  it('the calculation matches known values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  // [foreground, background, where it is used]
  const TEXT = [
    ['text', 'bg', 'body text'], ['text', 'panel', 'panels'],
    ['dim', 'bg', 'labels'], ['dim', 'panel', 'hints and captions'],
    ['accent', 'panel', 'headings, OK status'], ['amber', 'panel', 'warnings, busy status'], ['bad', 'panel', 'errors'],
    ['bg', 'accent', 'RUN button and active tab'], ['bg', 'amber', 'RESURRECT button'],
    ['#7fca93', '#050b07', 'plot tick labels (phosphor)'], ['#a6efbd', '#06120c', 'plot tick labels (Tektronix)'],
    ['#2b3140', '#ebe2c6', 'text printed on the punched card'],
    ['#1d2a1f', '#f3f6ec', 'printout ink on paper'], ['#1d2a1f', '#cfe5cf', 'printout ink on a green bar'], ['#3b4f3d', '#f3f6ec', 'printout header'],
    ['#c8d6cc', '#34433a', 'tombstone lettering'],
    ['#8fc3ff', 'panel', 'COMMENT tag in the card deck'], ['#2b3140', '#d6e4f0', 'print on a comment card'], ['#2b3140', '#f1d9cf', 'print on a continuation card'], ['dim', '#08130c', 'resurrection verdict'],
  ];
  it.each(TEXT)('%s on %s (%s) is at least 4.5:1', (fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('borders of controls are at least 3:1 against the panel (WCAG 1.4.11)', () => {
    expect(contrast('edge', 'panel')).toBeGreaterThanOrEqual(3); // button, select and tab borders
    expect(contrast('edge', 'bg')).toBeGreaterThanOrEqual(3);
    expect(contrast('accent', 'panel')).toBeGreaterThanOrEqual(3); // focus/hover border
    expect(contrast('amber', 'panel')).toBeGreaterThanOrEqual(3); // keyboard focus outline
  });
});
