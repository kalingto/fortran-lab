// Viewport math for the 2D plot: data bounds, pan, zoom, equal aspect.

/** @typedef {{ x0: number, x1: number, y0: number, y1: number }} View */

/**
 * Bounds of all finite points in the given series, with padding.
 * @param {{ xs: ArrayLike<number>, ys: ArrayLike<number> }[]} series
 * @returns {View}
 */
export function dataBounds(series, pad = 0.05) {
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (const { xs, ys } of series) {
    for (let i = 0; i < xs.length; i += 1) {
      const x = xs[i]; const y = ys[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x0 === Infinity) return { x0: 0, x1: 1, y0: 0, y1: 1 };
  const widen = (a, b) => {
    if (a === b) { const d = Math.abs(a) * 0.1 || 1; return [a - d, b + d]; }
    const d = (b - a) * pad; return [a - d, b + d];
  };
  [x0, x1] = widen(x0, x1);
  [y0, y1] = widen(y0, y1);
  return { x0, x1, y0, y1 };
}

/** Grow the narrower axis so one data unit is the same length on both axes. */
export function equalAspect(view, widthPx, heightPx) {
  const sx = (view.x1 - view.x0) / widthPx;
  const sy = (view.y1 - view.y0) / heightPx;
  const s = Math.max(sx, sy);
  const cx = (view.x0 + view.x1) / 2; const cy = (view.y0 + view.y1) / 2;
  return { x0: cx - (s * widthPx) / 2, x1: cx + (s * widthPx) / 2, y0: cy - (s * heightPx) / 2, y1: cy + (s * heightPx) / 2 };
}

/**
 * Zoom by `factor` (< 1 zooms in) keeping the data point under (fx, fy) fixed.
 * fx, fy are fractions of the plot area (0..1, y measured from the top).
 */
export function zoomAt(view, fx, fy, factor) {
  const px = view.x0 + fx * (view.x1 - view.x0);
  const py = view.y1 - fy * (view.y1 - view.y0);
  return {
    x0: px - (px - view.x0) * factor, x1: px + (view.x1 - px) * factor,
    y0: py - (py - view.y0) * factor, y1: py + (view.y1 - py) * factor,
  };
}

/** Pan by a fraction of the plot size (dragging right moves the data right). */
export function panBy(view, dfx, dfy) {
  const dx = dfx * (view.x1 - view.x0);
  const dy = dfy * (view.y1 - view.y0);
  return { x0: view.x0 - dx, x1: view.x1 - dx, y0: view.y0 + dy, y1: view.y1 + dy };
}

/** About 5 "nice" tick values (1, 2, 5 x 10^n steps) covering [a, b]. */
export function niceTicks(a, b, target = 5) {
  if (!(b > a)) return [a];
  const raw = (b - a) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const err = raw / mag; // 1 <= err < 10; round to the nearest of 1, 2, 5, 10 (geometric midpoints)
  const step = mag * (err >= Math.sqrt(50) ? 10 : err >= Math.sqrt(10) ? 5 : err >= Math.sqrt(2) ? 2 : 1);
  // Past double precision (extreme zoom) a step would not change v; fall back to the ends.
  const scale = Math.max(Math.abs(a), Math.abs(b));
  if (step < scale * 1e-12) return [a, b];
  const ticks = [];
  const first = Math.ceil(a / step);
  for (let k = first; k <= first + 20; k += 1) {
    const v = k * step;
    if (v > b + step * 1e-9) break;
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return ticks.length >= 2 ? ticks : [a, b];
}

/** Short label for a tick value. */
export function formatTick(v) {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(1);
  return String(Number(v.toPrecision(6)));
}
