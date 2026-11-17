/**
 * Resurrect icon: a tombstone with an arrow rising out of it ("brought back to life").
 * Inline SVG so it looks the same in every font, unlike the coffin/urn symbols.
 */
export default function ResurrectIcon({ size = 16 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3 15V8.5a5 5 0 0 1 10 0V15Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M8 13V5.2M5.4 7.6 8 5l2.6 2.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M1 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
