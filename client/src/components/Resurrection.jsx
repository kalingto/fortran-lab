import { useEffect, useRef } from 'react';

const DURATION_MS = 3200;

/**
 * Short "it's alive" sequence after a successful resurrection (R7.4).
 * Skippable with the button, a click anywhere, or Escape; never shown with reduced motion.
 * @param {{ from: string, to: string, verdict: string, onDone: () => void }} props
 */
export default function Resurrection({ from, to, verdict, onDone }) {
  const skipRef = useRef(null);
  useEffect(() => {
    skipRef.current?.focus();
    const t = setTimeout(onDone, DURATION_MS);
    const key = (e) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDone(); } };
    window.addEventListener('keydown', key);
    return () => { clearTimeout(t); window.removeEventListener('keydown', key); };
  }, [onDone]);

  return (
    // The whole overlay is a skip target, so a click anywhere ends it
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className="resurrection" role="dialog" aria-modal="true" aria-label="Resurrection complete" onClick={onDone}>
      <div className="rz-stage" aria-hidden="true">
        <svg viewBox="0 0 200 170" className="rz-scene">
          <ellipse cx="100" cy="158" rx="88" ry="8" className="rz-ground" />
          <g className="rz-stone">
            <path d="M52 156 V70 Q52 32 100 32 Q148 32 148 70 V156 Z" className="rz-stone-body" />
            <text x="100" y="66" className="rz-rip">R.I.P.</text>
            <text x="100" y="88" className="rz-epitaph">{from}</text>
            <text x="100" y="104" className="rz-dates">1957 – ∞</text>
            <path d="M100 34 L94 60 L104 78 L96 100 L106 124 L99 156" className="rz-crack" />
          </g>
          <g className="rz-spirit">
            <path d="M100 118 C78 118 76 88 84 70 C90 56 110 56 116 70 C124 88 122 118 100 118 Z M84 118 l6 10 6 -10 6 10 6 -10 6 10 2 -10" className="rz-ghost" />
            <circle cx="93" cy="80" r="3.2" className="rz-eye" />
            <circle cx="107" cy="80" r="3.2" className="rz-eye" />
          </g>
        </svg>
      </div>
      <p className="rz-title">IT&apos;S ALIVE!</p>
      <p className="rz-sub">{from} resurrected as {to}</p>
      <p className="rz-verdict">{verdict}</p>
      <button type="button" ref={skipRef} className="rz-skip" onClick={(e) => { e.stopPropagation(); onDone(); }}>SKIP ▸</button>
    </div>
  );
}
