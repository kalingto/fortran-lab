import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FortranEditor from './components/FortranEditor.jsx';
import Plot2D from './components/Plot2D.jsx';
import AxisPicker from './components/AxisPicker.jsx';
import { api, ApiError } from './api.js';
import { choosePlotSpec, buildSeries } from './plot/series.js';
import { formEvidence } from './sourceForm.js';

const FORM_NAME = { free: 'Free form (F90+)', fixed: 'Fixed form (F77)' };

const STATUS_TEXT = {
  ok: 'DONE',
  runtime_error: 'RUNTIME ERROR',
  output_truncated: 'OUTPUT TRUNCATED',
  killed: 'KILLED (memory limit?)',
};

const ERROR_TEXT = {
  COMPILE_ERROR: 'COMPILE ERROR',
  TIMEOUT: 'TIMED OUT',
  RATE_LIMITED: 'RATE LIMITED',
  BUSY: 'LAB BUSY',
  SOURCE_TOO_LARGE: 'SOURCE TOO LARGE',
  DOCKER_UNAVAILABLE: 'DOCKER UNAVAILABLE',
  SANDBOX_IMAGE_MISSING: 'SANDBOX IMAGE MISSING',
  SERVER_UNREACHABLE: 'SERVER UNREACHABLE',
};

function axisLabels(spec) {
  if (!spec) return { x: '', y: '' };
  if (spec.mode === 'time') return { x: spec.x, y: spec.y.join(', ') };
  return { x: [...new Set(spec.pairs.map((p) => p[0]))].join(', '), y: [...new Set(spec.pairs.map((p) => p[1]))].join(', ') };
}

export default function App() {
  const [presets, setPresets] = useState([]);
  const [presetId, setPresetId] = useState('');
  const [source, setSource] = useState('');
  const [loadedSource, setLoadedSource] = useState('');
  const [form, setForm] = useState('free');
  const [health, setHealth] = useState(null);

  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState(null); // successful /api/run response
  const [error, setError] = useState(null); // ApiError
  const [spec, setSpec] = useState(null);
  const [notice, setNotice] = useState(null); // e.g. "FORM changed, press RUN"
  const runStarted = useRef(0);
  const autoRun = useRef(false);

  const preset = presets.find((p) => p.id === presetId);

  const loadPreset = useCallback(async (id) => {
    const p = await api.preset(id);
    setPresetId(id);
    setSource(p.source);
    setLoadedSource(p.source);
    setForm(p.form);
    setResult(null); // R1.3: a new preset clears the old trace
    setError(null);
    setSpec(null);
    setNotice(null);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    autoRun.current = params.get('run') === '1';
    api.health().then(setHealth).catch((e) => setError(e));
    api.presets()
      .then((list) => {
        setPresets(list);
        const wanted = params.get('preset');
        return loadPreset(list.some((p) => p.id === wanted) ? wanted : list[0].id);
      })
      .catch((e) => setError(e instanceof ApiError ? e : new ApiError('SERVER_UNREACHABLE', e.message)));
  }, [loadPreset]);

  const run = useCallback(async () => {
    if (running || !source.trim()) return;
    setRunning(true);
    setError(null);
    setNotice(null);
    runStarted.current = performance.now();
    setElapsed(0);
    try {
      const res = await api.run(source, form);
      setResult(res);
      setSpec((old) => {
        const keep = old && choosePlotSpec(res.trace.columns, old) === old;
        return keep ? old : choosePlotSpec(res.trace.columns, preset?.plot);
      });
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError('SERVER_UNREACHABLE', e.message));
      if (e.code === 'COMPILE_ERROR') setResult(null);
    } finally {
      setElapsed(performance.now() - runStarted.current);
      setRunning(false);
    }
  }, [running, source, form, preset]);

  // ?preset=threebody&run=1 runs once after loading (used for demos and screenshots)
  useEffect(() => {
    if (autoRun.current && source && !running && !result && !error) { autoRun.current = false; run(); }
  }, [source, running, result, error, run]);

  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => setElapsed(performance.now() - runStarted.current), 100);
    return () => clearInterval(id);
  }, [running]);

  // A compile error from the old FORM setting no longer applies once FORM changes.
  const changeForm = (next) => {
    if (next === form) return;
    setForm(next);
    if (error?.code === 'COMPILE_ERROR') {
      setError(null);
      setNotice(`FORM CHANGED TO ${FORM_NAME[next].toUpperCase()}. PRESS ▶ RUN TO COMPILE AGAIN.`);
    }
  };

  // Warn when the code's layout does not match the FORM setting (never rewrites the code).
  const formHint = useMemo(() => {
    const ev = formEvidence(source);
    const other = form === 'free' ? 'fixed' : 'free';
    // Only warn on clear evidence for the other form and none for the selected one.
    if (ev[other].length && !ev[form].length) return { suggest: other, first: ev[other][0] };
    return null;
  }, [source, form]);

  const series = useMemo(() => (result && spec ? buildSeries(result.trace, spec) : []), [result, spec]);
  const labels = axisLabels(spec);
  const messages = error?.code === 'COMPILE_ERROR' ? error.body.messages : result?.compilerMessages;

  const onPresetChange = (id) => {
    if (source !== loadedSource && !window.confirm('Replace your edits with this preset?')) return;
    loadPreset(id).catch(setError);
  };

  let statusClass = 'idle';
  let statusText = 'READY';
  if (running) { statusClass = 'busy'; statusText = `COMPILING & RUNNING… ${(elapsed / 1000).toFixed(1)} s`; }
  else if (notice) { statusClass = 'busy'; statusText = notice; }
  else if (error) { statusClass = 'bad'; statusText = `${ERROR_TEXT[error.code] ?? error.code}: ${error.message}`; }
  else if (result) {
    statusClass = result.status === 'ok' ? 'good' : 'warn';
    statusText = `${STATUS_TEXT[result.status] ?? result.status}: ${result.trace.rows.length} rows in ${(result.elapsedMs / 1000).toFixed(2)} s`
      + (result.status === 'runtime_error' ? ` (exit ${result.exitCode})` : '');
  }

  return (
    <div className="lab">
      <header className="lab-header">
        <h1>VINTAGE SUPERCOMPUTER LAB</h1>
        <p className="subtitle">FORTRAN · GFORTRAN SANDBOX · LIVE PLOT</p>
      </header>

      {health && !(health.docker && health.image) && (
        <div className="banner bad" role="alert">⚠ {health.message}</div>
      )}

      <div className="toolbar">
        <label>
          PROGRAM
          <select value={presetId} onChange={(e) => onPresetChange(e.target.value)} disabled={!presets.length}>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <label>
          FORM
          <select value={form} onChange={(e) => changeForm(e.target.value)}>
            <option value="free">Free form (F90+)</option>
            <option value="fixed">Fixed form (F77)</option>
          </select>
        </label>
        <button type="button" className="run" onClick={run} disabled={running || !source.trim()} title="Ctrl/Cmd + Enter">
          {running ? 'RUNNING…' : '▶ RUN'}
        </button>
        {source !== loadedSource && (
          <button type="button" onClick={() => { setSource(loadedSource); }} title="Undo all edits">REVERT</button>
        )}
      </div>
      {preset && <p className="description">{preset.description}</p>}
      {formHint && (
        <div className="banner warn" role="status">
          <span>
            This looks like <strong>{FORM_NAME[formHint.suggest]}</strong> code
            (line {formHint.first.line}: {formHint.first.reason}), but FORM is set to {FORM_NAME[form]}.
          </span>
          <button type="button" onClick={() => changeForm(formHint.suggest)}>SWITCH TO {formHint.suggest.toUpperCase()} FORM</button>
        </div>
      )}

      <main className="panes">
        <section className="pane editor-pane" aria-label="Fortran source">
          <FortranEditor value={source} form={form} onChange={setSource} onRun={run} messages={messages} />
        </section>

        <section className="pane plot-pane" aria-label="Plot">
          {result && spec && <AxisPicker columns={result.trace.columns} spec={spec} onChange={setSpec} />}
          {result && spec
            ? <Plot2D series={series} mode={spec.mode} xLabel={labels.x} yLabel={labels.y} />
            : (
              <div className="plot-placeholder">
                {result && !spec ? <p>Output has fewer than 2 columns, so there is nothing to plot.</p>
                  : <p>Press <strong>▶ RUN</strong> to compile and run the program.</p>}
              </div>
            )}
        </section>
      </main>

      <footer className="console" aria-live="polite">
        <div className={`status ${statusClass}`}>{statusText}</div>
        {messages?.length > 0 && (
          <ul className="messages">
            {messages.map((m, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <li key={i} className={m.severity}>{m.line ? `Line ${m.line}${m.column ? `:${m.column}` : ''}: ` : ''}{m.text}</li>
            ))}
          </ul>
        )}
        {error?.code === 'COMPILE_ERROR' && error.body.compilerOutput && !error.body.messages?.length && (
          <pre className="printout">{error.body.compilerOutput}</pre>
        )}
        {result?.trace.warnings.length > 0 && (
          <ul className="messages">
            {result.trace.warnings.slice(0, 10).map((w) => <li key={`${w.line}-${w.code}`} className="warning">{w.message}</li>)}
            {result.trace.warnings.length + result.trace.skippedWarnings > 10 && (
              <li className="warning">…and {result.trace.warnings.length + result.trace.skippedWarnings - 10} more</li>
            )}
          </ul>
        )}
        {result?.stderr && <pre className="printout">{result.stderr}</pre>}
      </footer>
    </div>
  );
}
