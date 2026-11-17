/**
 * Lets the user choose what to plot.
 * @param {{ columns: string[], spec: import('../plot/series.js').PlotSpec, onChange: (spec) => void }} props
 */
export default function AxisPicker({ columns, spec, onChange }) {
  const setMode = (mode) => {
    if (mode === spec.mode) return;
    if (mode === 'time') onChange({ mode: 'time', x: columns[0], y: columns.slice(1, 3) });
    else onChange({ mode: 'xy', pairs: [[columns[1] ?? columns[0], columns[2] ?? columns[1] ?? columns[0]]] });
  };

  const select = (value, onSelect, label) => (
    <select value={value} onChange={(e) => onSelect(e.target.value)} aria-label={label}>
      {columns.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );

  return (
    <div className="axis-picker">
      <label>
        PLOT
        <select value={spec.mode} onChange={(e) => setMode(e.target.value)}>
          <option value="time">Y against X (time series)</option>
          <option value="xy">Path (x, y pairs)</option>
        </select>
      </label>

      {spec.mode === 'time' && (
        <>
          <label>X {select(spec.x, (x) => onChange({ ...spec, x }), 'X column')}</label>
          <span className="axis-y">
            Y
            {columns.filter((c) => c !== spec.x).map((c) => (
              <label key={c} className="chip">
                <input
                  type="checkbox"
                  checked={spec.y.includes(c)}
                  onChange={(e) => onChange({ ...spec, y: e.target.checked ? [...spec.y, c] : spec.y.filter((y) => y !== c) })}
                />
                {c}
              </label>
            ))}
          </span>
        </>
      )}

      {spec.mode === 'xy' && (
        <span className="axis-pairs">
          {spec.pairs.map(([a, b], i) => (
            // eslint-disable-next-line react/no-array-index-key
            <span key={i} className="pair">
              ({select(a, (v) => onChange({ ...spec, pairs: spec.pairs.map((p, j) => (j === i ? [v, p[1]] : p)) }), `Pair ${i + 1} x`)},
              {select(b, (v) => onChange({ ...spec, pairs: spec.pairs.map((p, j) => (j === i ? [p[0], v] : p)) }), `Pair ${i + 1} y`)})
              {spec.pairs.length > 1 && (
                <button type="button" aria-label={`Remove pair ${i + 1}`} onClick={() => onChange({ ...spec, pairs: spec.pairs.filter((_, j) => j !== i) })}>×</button>
              )}
            </span>
          ))}
          <button type="button" onClick={() => onChange({ ...spec, pairs: [...spec.pairs, [columns[0], columns[1] ?? columns[0]]] })}>+ PAIR</button>
        </span>
      )}
    </div>
  );
}
