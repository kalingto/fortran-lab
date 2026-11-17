import { useCallback, useEffect, useRef, useState } from 'react';
import { decimateMinMax, strideReduce } from '../plot/decimate.js';
import { dataBounds, equalAspect, zoomAt, panBy, niceTicks, formatTick } from '../plot/viewport.js';

export const PLOT_COLORS = ['#7dff9a', '#ffb000', '#66ccff', '#ff6f91', '#c39bff', '#f4f4f4'];
const COLORS = PLOT_COLORS;
const MARGIN = { l: 64, r: 16, t: 16, b: 40 };
const BASE_SECONDS = 5; // full animation length at 1x
const SPEEDS = [0.25, 0.5, 1, 2, 4];

// Display styles. The Tektronix 4014 was a monochrome storage tube: series are told apart by
// the line patterns its hardware offered, and PLOT-10 drew tick marks rather than a grid.
const STYLES = {
  phosphor: { bg: '#050b07', grid: '#12301d', zero: '#2f6b45', frame: '#2f6b45', text: '#7fca93', grid_lines: true, mono: null },
  tek4014: { bg: '#06120c', grid: null, zero: '#2c6e45', frame: '#5fb37c', text: '#a6efbd', grid_lines: false, mono: '#d8ffe4' },
};
const TEK_DASHES = [[], [7, 4], [2, 3], [9, 3, 2, 3], [1, 5], [12, 4]];

/**
 * Animated 2D plot on an HTML5 canvas.
 * @param {{ series: {label:string, xs:Float64Array, ys:Float64Array, color?:string, dashed?:boolean}[], mode: 'time'|'xy',
 *           xLabel: string, yLabel: string, animate?: boolean, plotStyle?: 'phosphor'|'tek4014' }} props
 */
export default function Plot2D({ series, mode, xLabel, yLabel, animate: allowAnimation = true, plotStyle = 'phosphor' }) {
  const theme = STYLES[plotStyle] ?? STYLES.phosphor;
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const viewRef = useRef(null);
  const cursorRef = useRef(0);
  const dragRef = useRef(null);
  const frameRef = useRef(0);

  const rows = series[0]?.xs.length ?? 0;
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [cursor, setCursor] = useState(0);
  const [equal, setEqual] = useState(true);
  const [frameMs, setFrameMs] = useState(null);
  const [eraseCount, setEraseCount] = useState(0); // Tektronix "page erase" flash on new data

  const fit = useCallback(() => { viewRef.current = dataBounds(series); }, [series]);

  const effectiveView = useCallback(() => {
    const { w, h } = sizeRef.current;
    const v = viewRef.current ?? dataBounds(series);
    return mode === 'xy' && equal ? equalAspect(v, Math.max(1, w - MARGIN.l - MARGIN.r), Math.max(1, h - MARGIN.t - MARGIN.b)) : v;
  }, [series, mode, equal]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const started = performance.now();
    const { w, h, dpr } = sizeRef.current;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, w, h);

    const pw = w - MARGIN.l - MARGIN.r;
    const ph = h - MARGIN.t - MARGIN.b;
    if (pw < 20 || ph < 20) return;
    const v = effectiveView();
    const X = (x) => MARGIN.l + ((x - v.x0) / (v.x1 - v.x0)) * pw;
    const Y = (y) => MARGIN.t + ph - ((y - v.y0) / (v.y1 - v.y0)) * ph;

    // Grid and ticks
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.lineWidth = 1;
    ctx.fillStyle = theme.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const gridLine = (x0, y0, x1, y1, isZero) => {
      if (!theme.grid_lines && !isZero) return;
      ctx.strokeStyle = isZero ? theme.zero : theme.grid;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    };
    const tick = (x0, y0, x1, y1) => { ctx.strokeStyle = theme.frame; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); };
    for (const t of niceTicks(v.x0, v.x1)) {
      const px = Math.round(X(t)) + 0.5;
      gridLine(px, MARGIN.t, px, MARGIN.t + ph, t === 0);
      if (!theme.grid_lines) { tick(px, MARGIN.t + ph, px, MARGIN.t + ph - 6); tick(px, MARGIN.t, px, MARGIN.t + 6); }
      ctx.fillText(formatTick(t), px, MARGIN.t + ph + 6);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const t of niceTicks(v.y0, v.y1)) {
      const py = Math.round(Y(t)) + 0.5;
      gridLine(MARGIN.l, py, MARGIN.l + pw, py, t === 0);
      if (!theme.grid_lines) { tick(MARGIN.l, py, MARGIN.l + 6, py); tick(MARGIN.l + pw, py, MARGIN.l + pw - 6, py); }
      ctx.fillText(formatTick(t), MARGIN.l - 6, py);
    }
    ctx.strokeStyle = theme.frame;
    ctx.strokeRect(MARGIN.l + 0.5, MARGIN.t + 0.5, pw, ph);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, MARGIN.l + pw / 2, h - 2);
    ctx.save();
    ctx.translate(12, MARGIN.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'top';
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();

    // Series, clipped to the plot area
    const end = Math.min(rows, Math.max(0, Math.round(cursorRef.current)));
    ctx.save();
    ctx.beginPath(); ctx.rect(MARGIN.l, MARGIN.t, pw, ph); ctx.clip();
    series.forEach((s, k) => {
      const color = theme.mono ?? s.color ?? COLORS[k % COLORS.length];
      const dash = theme.mono ? (s.dashed ? [3, 4] : TEK_DASHES[k % TEK_DASHES.length]) : (s.dashed ? [7, 5] : []);
      const pts = mode === 'time'
        ? decimateMinMax(s.xs, s.ys, { end, x0: v.x0, x1: v.x1, width: pw })
        : strideReduce(s.xs, s.ys, { end, maxPoints: 20000 });
      ctx.strokeStyle = color;
      ctx.lineWidth = s.dashed ? 1.8 : 1.6;
      ctx.setLineDash(dash);
      ctx.shadowColor = theme.mono ? '#7dff9a' : color;
      ctx.shadowBlur = theme.mono ? 7 : 4;
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < pts.x.length; i += 1) {
        const x = pts.x[i];
        if (Number.isNaN(x)) { pen = false; continue; }
        const px = X(x); const py = Y(pts.y[i]);
        if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // Beam head while the plot is still being drawn
      if (end > 0 && end < rows) {
        const hx = s.xs[end - 1]; const hy = s.ys[end - 1];
        if (Number.isFinite(hx) && Number.isFinite(hy)) {
          ctx.fillStyle = '#ffffff';
          ctx.shadowColor = color;
          ctx.shadowBlur = 12;
          ctx.beginPath(); ctx.arc(X(hx), Y(hy), 3, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.shadowBlur = 0;
    });
    ctx.restore();

    // Legend, on a dark backing so dense curves do not hide it
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const legendW = 40 + Math.max(0, ...series.map((s) => ctx.measureText(s.label).width));
    ctx.fillStyle = theme.mono ? 'rgba(6, 18, 12, 0.9)' : 'rgba(5, 11, 7, 0.85)';
    ctx.fillRect(MARGIN.l + 4, MARGIN.t + 4, legendW, 8 + series.length * 16);
    series.forEach((s, k) => {
      const y = MARGIN.t + 14 + k * 16;
      const color = theme.mono ?? s.color ?? COLORS[k % COLORS.length];
      const dash = theme.mono ? (s.dashed ? [3, 4] : TEK_DASHES[k % TEK_DASHES.length]) : (s.dashed ? [7, 5] : []);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(MARGIN.l + 10, y); ctx.lineTo(MARGIN.l + 26, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.fillText(s.label, MARGIN.l + 30, y);
    });
    setFrameMs(performance.now() - started);
  }, [series, mode, rows, xLabel, yLabel, effectiveView, theme]);

  // New data: fit the view and start the animation (or show everything with reduced motion).
  useEffect(() => {
    fit();
    const animate = allowAnimation && rows > 1;
    setEraseCount((n) => n + 1);
    cursorRef.current = animate ? 0 : rows;
    setCursor(cursorRef.current);
    setPlaying(animate);
  }, [series, rows, fit, allowAnimation]);

  // Canvas size follows its container; scaled for HiDPI screens.
  useEffect(() => {
    const wrap = wrapRef.current;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { w: width, h: height, dpr };
      const c = canvasRef.current;
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
      draw();
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [draw]);

  // Animation loop
  useEffect(() => {
    if (!playing) { draw(); return undefined; }
    let last = performance.now();
    const tick = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      cursorRef.current = Math.min(rows, cursorRef.current + (rows / BASE_SECONDS) * speed * dt);
      setCursor(cursorRef.current);
      draw();
      if (cursorRef.current >= rows) { setPlaying(false); return; }
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameRef.current);
  }, [playing, speed, rows, draw]);

  // Wheel zoom must be a non-passive listener so the page does not scroll.
  useEffect(() => {
    const c = canvasRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const pw = r.width - MARGIN.l - MARGIN.r; const ph = r.height - MARGIN.t - MARGIN.b;
      const fx = (e.clientX - r.left - MARGIN.l) / pw; const fy = (e.clientY - r.top - MARGIN.t) / ph;
      viewRef.current = zoomAt(effectiveView(), fx, fy, Math.exp(e.deltaY * 0.0015));
      draw();
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, [draw, effectiveView]);

  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const pw = r.width - MARGIN.l - MARGIN.r; const ph = r.height - MARGIN.t - MARGIN.b;
    viewRef.current = panBy(effectiveView(), (e.clientX - dragRef.current.x) / pw, (e.clientY - dragRef.current.y) / ph);
    dragRef.current = { x: e.clientX, y: e.clientY };
    draw();
  };
  const onPointerUp = () => { dragRef.current = null; };
  const zoomButton = (factor) => { viewRef.current = zoomAt(effectiveView(), 0.5, 0.5, factor); draw(); };
  const resetView = () => { fit(); draw(); };

  const scrub = (value) => {
    setPlaying(false);
    cursorRef.current = Number(value);
    setCursor(cursorRef.current);
    draw();
  };
  const togglePlay = () => {
    if (!playing && cursorRef.current >= rows) cursorRef.current = 0;
    setPlaying((p) => !p);
  };

  const hasData = series.some((s) => s.ys.some(Number.isFinite));

  return (
    <div className="plot">
      <div className={`plot-canvas ${plotStyle === 'tek4014' ? 'tek' : ''}`} ref={wrapRef}>
        {plotStyle === 'tek4014' && allowAnimation && eraseCount > 0 && <div key={eraseCount} className="tek-erase" aria-hidden="true" />}
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Plot of ${yLabel} against ${xLabel}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={resetView}
        />
        {!hasData && (
          <div className="plot-empty">
            <p>NO PLOTTABLE DATA</p>
            <p className="hint">Print rows of numbers, for example <code>print *, t, x</code>.<br />
              An optional first line <code># t x</code> names the columns.</p>
          </div>
        )}
      </div>
      <div className="plot-controls">
        <button type="button" onClick={togglePlay} disabled={!hasData} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚ PAUSE' : '▶ PLAY'}
        </button>
        <input
          type="range" min={0} max={rows} step={1} value={Math.round(cursor)}
          onChange={(e) => scrub(e.target.value)} disabled={!hasData} aria-label="Animation position"
        />
        <span className="counter">{Math.round(cursor)}/{rows}</span>
        <label>
          SPEED
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </label>
        <button type="button" onClick={() => zoomButton(0.8)} aria-label="Zoom in">＋</button>
        <button type="button" onClick={() => zoomButton(1.25)} aria-label="Zoom out">－</button>
        <button type="button" onClick={resetView}>FIT</button>
        {mode === 'xy' && (
          <label title="Same scale on both axes, so circles look round">
            <input type="checkbox" checked={equal} onChange={(e) => { setEqual(e.target.checked); }} /> 1:1
          </label>
        )}
        {frameMs !== null && <span className="counter" title="Time to draw the last frame">{frameMs.toFixed(1)} ms</span>}
      </div>
    </div>
  );
}
