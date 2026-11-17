import { useEffect, useState } from 'react';
import { ROWS, encodeCard } from '../theme/hollerith.js';

const PUNCH_MS = 35; // per column, roughly a keypunch at full speed
const FEED_MS = 650; // card slides into the reader

/**
 * An IBM 80-column card with the text punched in IBM 029 code.
 * The card is punched column by column; once punching is done and `reading` is false,
 * it feeds into the reader and then calls `onDone`. Without animation it calls `onDone`
 * as soon as `reading` is false.
 * `fields` prints the field markings of IBM's FORTRAN statement card (columns 1-5, 6, 7-72, 73-80).
 * @param {{ text: string, reading: boolean, animate?: boolean, caption?: string, onDone?: () => void,
 *           fields?: boolean, className?: string }} props
 */
export default function PunchCard({ text, reading, animate = true, caption, onDone = () => {}, fields = false, className = '' }) {
  const cols = encodeCard(text);
  const used = Math.max(1, cols.findLastIndex((c) => c.ch !== ' ') + 1);
  const [shown, setShown] = useState(animate ? 0 : 80);
  const [feeding, setFeeding] = useState(false);

  useEffect(() => {
    if (!animate) { setShown(80); return undefined; }
    setShown(0);
    setFeeding(false);
    let n = 0;
    const id = setInterval(() => {
      n += 1;
      setShown(Math.min(n, used));
      if (n >= used) clearInterval(id);
    }, PUNCH_MS);
    return () => clearInterval(id);
  }, [text, animate, used]);

  const punched = shown >= used;
  useEffect(() => {
    if (reading) return undefined;
    if (!animate) { onDone(); return undefined; }
    if (!punched) return undefined;
    setFeeding(true);
    const t = setTimeout(onDone, FEED_MS);
    return () => clearTimeout(t);
  }, [reading, punched, animate, onDone]);

  const W = 7.375; const H = 3.25; // inches, the real card size
  const colW = 0.087; const left = 0.25; const rowH = 0.25; const top = 0.25;
  const state = feeding ? 'feeding' : punched ? 'waiting' : 'punching';
  return (
    <figure className={`punch-card ${animate ? state : ''} ${className}`} aria-label={`Punched card: ${text.trim()}`} data-state={state}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        <title>{`Punched card: ${text.trim()}`}</title>
        <path d={`M0.25 0 H${W} V${H} H0 V0.25 Z`} className="card-body" />
        {/* text printed along the top edge, as the 029 keypunch printed it */}
        {cols.slice(0, shown).map((c, i) => (c.ch !== ' ' ? (
          // eslint-disable-next-line react/no-array-index-key
          <text key={`t${i}`} x={left + i * colW + colW / 2} y={0.16} className="card-print">{c.ch}</text>
        ) : null))}
        {ROWS.slice(2).map((r, ri) => (
          <text key={`r${r}`} x={0.12} y={top + (ri + 2) * rowH + 0.06} className="card-digit">{r}</text>
        ))}
        {cols.map((c, i) => ROWS.map((r, ri) => {
          const hole = i < shown && c.holes.includes(r);
          if (!hole && (ri < 2 || i % 4)) return null; // sparse digit grid keeps the SVG light
          return hole
            ? <rect key={`${i}-${r}`} x={left + i * colW + 0.012} y={top + ri * rowH - 0.07} width={colW - 0.024} height={0.14} className="hole" />
            : <text key={`${i}-${r}`} x={left + i * colW + colW / 2} y={top + ri * rowH + 0.04} className="card-digit faint">{r}</text>;
        }))}
        {animate && !punched && <rect x={left + shown * colW} y={0.02} width={colW} height={H - 0.04} className="punch-head" />}
        {fields ? (
          <g className="card-fields">
            {[5, 6, 72].map((col) => <line key={col} x1={left + col * colW} y1={0.2} x2={left + col * colW} y2={H - 0.12} />)}
            <text x={left + 2.5 * colW} y={H - 0.04}>STMT NO.</text>
            <text x={left + 5.5 * colW} y={H - 0.04}>C</text>
            <text x={left + 39 * colW} y={H - 0.04}>FORTRAN STATEMENT</text>
            <text x={left + 76 * colW} y={H - 0.04}>IDENTIFICATION</text>
          </g>
        ) : <text x={W - 0.15} y={H - 0.08} className="card-brand">FORTRAN STATEMENT</text>}
      </svg>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
