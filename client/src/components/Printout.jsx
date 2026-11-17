/**
 * Program output on green-bar continuous-form paper, as a 1970s line printer produced it.
 * @param {{ text: string, title?: string, maxLines?: number }} props
 */
export default function Printout({ text, title = 'PRINTOUT', maxLines = 2000 }) {
  const lines = String(text ?? '').replace(/\n$/, '').split('\n');
  const shown = lines.slice(0, maxLines);
  return (
    <div className="printout-paper" role="region" aria-label={title}>
      <div className="paper-header">
        <span>{title}</span>
        <span>{lines.length} LINE{lines.length === 1 ? '' : 'S'}</span>
      </div>
      <pre className="paper-body">
        {shown.map((l, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <span key={i} className={Math.floor(i / 3) % 2 ? 'bar' : ''}>{`${String(i + 1).padStart(5, ' ')}  ${l}\n`}</span>
        ))}
        {lines.length > maxLines && <span className="paper-more">{`      … ${lines.length - maxLines} more lines not shown\n`}</span>}
      </pre>
    </div>
  );
}
