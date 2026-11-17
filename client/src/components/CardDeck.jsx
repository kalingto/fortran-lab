import { useEffect, useMemo, useRef, useState } from 'react';
import PunchCard from './PunchCard.jsx';
import { buildDeck } from '../theme/deck.js';

const KIND_TAG = { comment: 'COMMENT', continuation: 'CONTINUATION', blank: 'BLANK', statement: '' };

/**
 * The program as a deck of 80-column punched cards, one card per source line.
 * Cards are drawn only when they scroll near the view, so long programs stay fast.
 * @param {{ source: string, form: 'fixed'|'free', onSelect?: (line: number) => void }} props
 */
export default function CardDeck({ source, form, onSelect }) {
  const deck = useMemo(() => buildDeck(source, form), [source, form]);
  const trayRef = useRef(null);
  const [visible, setVisible] = useState(() => new Set());

  useEffect(() => {
    const tray = trayRef.current;
    if (!tray) return undefined;
    const io = new IntersectionObserver((entries) => {
      const shown = entries.filter((e) => e.isIntersecting).map((e) => Number(e.target.dataset.n));
      if (shown.length) setVisible((v) => { const next = new Set(v); shown.forEach((n) => next.add(n)); return next; });
    }, { root: tray, rootMargin: '600px 0px' });
    tray.querySelectorAll('.deck-card').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [deck]);

  const counts = deck.cards.reduce((acc, c) => ({ ...acc, [c.kind]: (acc[c.kind] ?? 0) + 1 }), {});
  const overlong = deck.cards.filter((c) => c.overlong).length;

  return (
    <div className="card-deck">
      <div className="deck-header">
        <span>CARD DECK · {deck.cards.length} CARDS</span>
        <span className="dim">
          {counts.statement ?? 0} statement · {counts.comment ?? 0} comment · {counts.continuation ?? 0} continuation
          {overlong ? <span className="bad"> · {overlong} too long</span> : null}
        </span>
      </div>
      {form === 'free' && (
        <p className="deck-note">
          Punched cards were made for fixed-form FORTRAN. These free-form lines are shown as they would be punched;
          switch to the FORTRAN 77 preset to see a classic deck.
        </p>
      )}
      <ol className="deck-tray" ref={trayRef} aria-label="Punched cards, one per source line">
        {deck.cards.map((c) => {
          const tag = c.label ? `LABEL ${c.label}` : KIND_TAG[c.kind];
          return (
            <li key={c.n} className={`deck-card kind-${c.kind}${c.overlong ? ' overlong' : ''}`} data-n={c.n}>
              <button type="button" onClick={() => onSelect?.(c.n)} title={`Card ${c.n}: go to line ${c.n} in the editor`} aria-label={`Card ${c.n}${tag ? `, ${tag.toLowerCase()}` : ''}: ${c.line.trim() || 'blank'}`}>
                {visible.has(c.n) ? <PunchCard text={c.text} reading={false} animate={false} fields /> : <div className="card-placeholder" />}
                <span className="card-tag">
                  <span className="card-number">#{c.n}</span>
                  {tag && <span className={`kind kind-${c.kind}`}>{tag}</span>}
                  {c.note && <span className="bad">{c.note}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
