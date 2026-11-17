// Point reduction for plotting large traces (requirement R4.5).
// Pure functions; no DOM access, so they run under Vitest in Node.

/**
 * Min/max decimation for a time series drawn as a line.
 *
 * Points with x inside [x0, x1] are grouped into `width` pixel columns. For each
 * column we keep the first, minimum, maximum and last point, in their original
 * order, so peaks and the line shape survive. One point just outside each edge
 * is kept so lines run to the border. A non-finite y becomes a break (NaN).
 *
 * @param {ArrayLike<number>} xs
 * @param {ArrayLike<number>} ys
 * @param {{ start?: number, end?: number, x0: number, x1: number, width: number }} opts
 *   start/end select rows [start, end) (for progressive animation)
 * @returns {{ x: number[], y: number[] }}
 */
export function decimateMinMax(xs, ys, { start = 0, end = xs.length, x0, x1, width }) {
  const outX = [];
  const outY = [];
  const cols = Math.max(1, Math.floor(width));
  const scale = x1 > x0 ? cols / (x1 - x0) : 0;

  let col = null; // current column state
  let before = -1; // last index left of x0
  let brokeLast = false;

  const emit = (i) => { outX.push(xs[i]); outY.push(ys[i]); brokeLast = false; };
  const emitBreak = () => {
    if (!brokeLast && outX.length > 0) { outX.push(NaN); outY.push(NaN); brokeLast = true; }
  };
  const flush = () => {
    if (!col) return;
    const idx = [col.first, col.min, col.max, col.last].sort((a, b) => a - b);
    let prev = -1;
    for (const i of idx) if (i !== prev) { emit(i); prev = i; }
    col = null;
  };

  for (let i = start; i < end; i += 1) {
    const x = xs[i];
    const y = ys[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) { flush(); emitBreak(); continue; }
    if (x < x0) { flush(); before = i; continue; }
    if (before !== -1) { emit(before); before = -1; }
    if (x > x1) { flush(); emit(i); before = -1; col = null; break; } // first point past the edge
    const c = scale ? Math.min(cols - 1, Math.floor((x - x0) * scale)) : 0;
    if (!col || col.c !== c) {
      flush();
      col = { c, first: i, min: i, max: i, last: i };
    } else {
      if (y < ys[col.min]) col.min = i;
      if (y > ys[col.max]) col.max = i;
      col.last = i;
    }
  }
  flush();
  if (before !== -1 && outX.length === 0) emit(before);
  return { x: outX, y: outY };
}

/**
 * Stride reduction for x-y paths (orbits, trajectories), which are not sorted by x.
 * Keeps every k-th point, plus the last, so at most about `maxPoints` remain.
 * Non-finite points become breaks.
 */
export function strideReduce(xs, ys, { start = 0, end = xs.length, maxPoints = 20000 }) {
  const n = end - start;
  const k = Math.max(1, Math.ceil(n / maxPoints));
  const outX = [];
  const outY = [];
  const push = (i) => {
    if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) { outX.push(xs[i]); outY.push(ys[i]); }
    else if (outX.length && !Number.isNaN(outX.at(-1))) { outX.push(NaN); outY.push(NaN); }
  };
  for (let i = start; i < end; i += k) push(i);
  if (n > 0 && (n - 1) % k !== 0) push(end - 1);
  return { x: outX, y: outY };
}
