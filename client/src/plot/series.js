// Turns a Trace plus a plot setting into drawable series.
import { toColumnar } from '@fortran-lab/shared';

/** @typedef {{ mode: 'time', x: string, y: string[] } | { mode: 'xy', pairs: [string, string][] }} PlotSpec */

/**
 * Choose a plot spec. Uses the preset hint when all its columns exist in the trace;
 * otherwise plots every column against the first one.
 * @param {string[]} columns
 * @param {PlotSpec | undefined} hint
 * @returns {PlotSpec | null}
 */
export function choosePlotSpec(columns, hint) {
  if (columns.length < 2) return null;
  const has = (c) => columns.includes(c);
  if (hint?.mode === 'time' && has(hint.x) && hint.y.length && hint.y.every(has)) return hint;
  if (hint?.mode === 'xy' && hint.pairs.length && hint.pairs.flat().every(has)) return hint;
  return { mode: 'time', x: columns[0], y: columns.slice(1) };
}

/**
 * @param {{ columns: string[], rows: number[][] }} trace
 * @param {PlotSpec} spec
 * @returns {{ label: string, xs: Float64Array, ys: Float64Array }[]}
 */
export function buildSeries(trace, spec) {
  const cols = toColumnar(trace);
  if (spec.mode === 'time') {
    return spec.y.filter((c) => cols[c] && cols[spec.x]).map((c) => ({ label: c, xs: cols[spec.x], ys: cols[c] }));
  }
  return spec.pairs.filter(([a, b]) => cols[a] && cols[b]).map(([a, b]) => ({ label: `${b} vs ${a}`, xs: cols[a], ys: cols[b] }));
}
