import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseTrace } from '@fortran-lab/shared';
import FortranEditor from './components/FortranEditor.jsx';
import CodeView from './components/CodeView.jsx';
import Plot2D, { PLOT_COLORS } from './components/Plot2D.jsx';
import AxisPicker from './components/AxisPicker.jsx';
import { api, ApiError } from './api.js';
import { choosePlotSpec, buildSeries } from './plot/series.js';
import { formEvidence } from './sourceForm.js';
import { createPythonRunner } from './python/pythonRunner.js';
import { compareTraces, describeComparison } from './compare.js';
import { useSettings } from './theme/settings.js';
import { firstCard } from './theme/hollerith.js';
import PunchCard from './components/PunchCard.jsx';
import Printout from './components/Printout.jsx';
import Resurrection from './components/Resurrection.jsx';
import ResurrectIcon from './components/ResurrectIcon.jsx';
import CardDeck from './components/CardDeck.jsx';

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
  UNSUPPORTED_CONSTRUCT: 'CANNOT RESURRECT',
  SYNTAX_ERROR: 'CANNOT RESURRECT',
  INVALID_OUTPUT: 'AI CODE REJECTED',
  PROVIDER_ERROR: 'AI PROVIDER FAILED',
  PROVIDER_UNAVAILABLE: 'AI PROVIDER UNAVAILABLE',
  VALIDATOR_UNAVAILABLE: 'CODE CHECKER UNAVAILABLE',
};

const PY_STATUS_TEXT = { error: 'PYTHON ERROR', timeout: 'PYTHON TIMED OUT', output_truncated: 'PYTHON OUTPUT TRUNCATED' };

const keyOf = (source, form) => `${form}\n${source}`;
const fmt = (x) => (x === 0 ? '0' : Number.isFinite(x) ? x.toExponential(2) : '∞');

function axisLabels(spec) {
  if (!spec) return { x: '', y: '' };
  if (spec.mode === 'time') return { x: spec.x, y: spec.y.join(', ') };
  return { x: [...new Set(spec.pairs.map((p) => p[0]))].join(', '), y: [...new Set(spec.pairs.map((p) => p[1]))].join(', ') };
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/x-python' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const settings = useSettings();
  const [presets, setPresets] = useState([]);
  const [presetId, setPresetId] = useState('');
  const [source, setSource] = useState('');
  const [loadedSource, setLoadedSource] = useState('');
  const [form, setForm] = useState('free');
  const [health, setHealth] = useState(null);

  // Fortran run
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState(null); // /api/run response
  const [resultKey, setResultKey] = useState(null); // source+form that produced `result`
  const [error, setError] = useState(null);
  const [spec, setSpec] = useState(null);
  const [notice, setNotice] = useState(null);

  // Resurrection (Fortran -> Python in the browser)
  const [python, setPython] = useState(null); // { python, provider, warnings, cached, key }
  const [pyResult, setPyResult] = useState(null); // { status, exitCode, stdout, stderr, elapsedMs, trace, key }
  const [phase, setPhase] = useState(null); // null | 'converting' | 'loading' | 'running'
  const [pyLoading, setPyLoading] = useState('');
  const [pyInfo, setPyInfo] = useState(null);
  const [convertError, setConvertError] = useState(null);
  const [leftTab, setLeftTab] = useState('fortran');
  const [view, setView] = useState('fortran');
  const [celebrate, setCelebrate] = useState(null); // comparison to show in the resurrection sequence
  const [cardText, setCardText] = useState(null); // punched card shown while the deck is read
  const justResurrected = useRef(false);

  const runStarted = useRef(0);
  const editorRef = useRef(null);
  const goToLine = useCallback((n) => {
    setLeftTab('fortran');
    const ed = editorRef.current;
    if (!ed) return;
    ed.revealLineInCenter(n);
    ed.setPosition({ lineNumber: n, column: 1 });
    ed.focus();
  }, []);
  const autoRun = useRef(false);
  const runnerRef = useRef(null);
  const getRunner = () => {
    runnerRef.current ??= createPythonRunner({
      onStatus: (s) => {
        if (s.status === 'loading') setPyLoading(s.detail ?? '');
        if (s.status === 'ready') { setPyInfo(s); setPhase((p) => (p === 'loading' ? 'running' : p)); }
      },
    });
    return runnerRef.current;
  };
  useEffect(() => () => runnerRef.current?.terminate(), []);

  const preset = presets.find((p) => p.id === presetId);
  const currentKey = keyOf(source, form);

  const loadPreset = useCallback(async (id) => {
    const p = await api.preset(id);
    setPresetId(id);
    setSource(p.source);
    setLoadedSource(p.source);
    setForm(p.form);
    setResult(null); // R1.3: a new preset clears the old trace
    setResultKey(null);
    setError(null);
    setSpec(null);
    setNotice(null);
    setPython(null);
    setPyResult(null);
    setConvertError(null);
    setLeftTab('fortran');
    setView('fortran');
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    autoRun.current = params.get('run') === '1' ? 'run' : params.get('resurrect') === '1' ? 'resurrect' : false;
    api.health().then(setHealth).catch((e) => setError(e));
    api.presets()
      .then((list) => {
        setPresets(list);
        const wanted = params.get('preset');
        return loadPreset(list.some((p) => p.id === wanted) ? wanted : list[0].id);
      })
      .catch((e) => setError(e instanceof ApiError ? e : new ApiError('SERVER_UNREACHABLE', e.message)));
  }, [loadPreset]);

  /** Run the Fortran in the server sandbox; returns the response or null on error. */
  const runFortran = useCallback(async (src, frm) => {
    setRunning(true);
    setError(null);
    setNotice(null);
    runStarted.current = performance.now();
    setElapsed(0);
    try {
      const res = await api.run(src, frm);
      setResult(res);
      setResultKey(keyOf(src, frm));
      setSpec((old) => {
        const keep = old && choosePlotSpec(res.trace.columns, old) === old;
        return keep ? old : choosePlotSpec(res.trace.columns, preset?.plot);
      });
      return res;
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError('SERVER_UNREACHABLE', e.message));
      if (e.code === 'COMPILE_ERROR') { setResult(null); setResultKey(null); }
      return null;
    } finally {
      setElapsed(performance.now() - runStarted.current);
      setRunning(false);
    }
  }, [preset]);

  const busy = running || phase !== null;

  const run = useCallback(async () => {
    if (busy || !source.trim()) return;
    setConvertError(null);
    setView('fortran');
    await runFortran(source, form);
  }, [busy, source, form, runFortran]);

  const resurrect = useCallback(async () => {
    if (busy || !source.trim()) return;
    const k = keyOf(source, form);
    const runner = getRunner();
    setConvertError(null);
    setPyResult(null);
    setNotice(null);
    setPhase('converting');
    runner.preload().catch(() => {}); // start loading Python while the server converts
    const fortranDone = result && resultKey === k ? Promise.resolve(result) : runFortran(source, form);

    let conv;
    try {
      conv = await api.convert(source, form);
    } catch (e) {
      setConvertError(e instanceof ApiError ? e : new ApiError('SERVER_UNREACHABLE', e.message));
      setPhase(null);
      await fortranDone;
      return;
    }
    setPython({ ...conv, key: k });
    setLeftTab('python');
    setPhase(runner.isReady() ? 'running' : 'loading');

    let out;
    try {
      out = await runner.run(conv.python);
    } catch (e) {
      out = { status: 'error', exitCode: null, stdout: '', stderr: `Python could not start: ${e.message}`, elapsedMs: 0 };
    }
    setPyResult({ ...out, trace: parseTrace(out.stdout), key: k });
    await fortranDone;
    setPhase(null);
    setView('compare');
    justResurrected.current = true;
  }, [busy, source, form, result, resultKey, runFortran]);

  // ?preset=threebody&run=1 or &resurrect=1 runs once after loading (demos, screenshots, browser checks)
  useEffect(() => {
    if (autoRun.current && source && !busy && !result && !error && !python) {
      const what = autoRun.current;
      autoRun.current = false;
      if (what === 'resurrect') resurrect(); else run();
    }
  }, [source, busy, result, error, python, run, resurrect]);

  useEffect(() => {
    if (!running && phase === null) return undefined;
    const id = setInterval(() => setElapsed(performance.now() - runStarted.current), 100);
    return () => clearInterval(id);
  }, [running, phase]);
  useEffect(() => { if (phase === 'converting') runStarted.current = performance.now(); }, [phase]);

  // Warn when the code's layout does not match the FORM setting (never rewrites the code).
  const formHint = useMemo(() => {
    const ev = formEvidence(source);
    const other = form === 'free' ? 'fixed' : 'free';
    if (ev[other].length && !ev[form].length) return { suggest: other, first: ev[other][0] };
    return null;
  }, [source, form]);

  // A compile error from the old FORM setting no longer applies once FORM changes.
  const changeForm = (next) => {
    if (next === form) return;
    setForm(next);
    if (error?.code === 'COMPILE_ERROR') {
      setError(null);
      setNotice(`FORM CHANGED TO ${FORM_NAME[next].toUpperCase()}. PRESS ▶ RUN TO COMPILE AGAIN.`);
    }
  };

  const fortranCurrent = result && resultKey === currentKey;
  const comparison = useMemo(() => {
    if (!result || !pyResult || resultKey !== pyResult.key || pyResult.status !== 'ok') return null;
    return compareTraces(result.trace, pyResult.trace, { fortranText: result.stdout, pythonText: pyResult.stdout });
  }, [result, pyResult, resultKey]);

  // R7.4: a short, skippable sequence after a successful resurrection (never with reduced motion)
  useEffect(() => {
    if (!justResurrected.current || !comparison) return;
    justResurrected.current = false;
    if (!settings.reducedMotion && (comparison.verdict === 'identical' || comparison.verdict === 'match')) setCelebrate(comparison);
  }, [comparison, settings.reducedMotion]);

  const pySpec = useMemo(() => {
    if (!pyResult) return null;
    return spec && choosePlotSpec(pyResult.trace.columns, spec) === spec ? spec : choosePlotSpec(pyResult.trace.columns, preset?.plot);
  }, [pyResult, spec, preset]);

  const series = useMemo(() => {
    const color = (list) => list.map((s, i) => ({ ...s, color: PLOT_COLORS[i % PLOT_COLORS.length] }));
    if (view === 'python') return pyResult && pySpec ? color(buildSeries(pyResult.trace, pySpec)) : [];
    const f = result && spec ? color(buildSeries(result.trace, spec)) : []; // also used for 'fortran' and 'printout'
    if (view === 'compare' && pyResult && spec && comparison && comparison.verdict !== 'incomparable') {
      const p = color(buildSeries(pyResult.trace, spec)).map((s) => ({ ...s, label: `${s.label} (Python)`, dashed: true }));
      return [...f.map((s) => ({ ...s, label: `${s.label} (Fortran)` })), ...p];
    }
    return f;
  }, [view, result, spec, pyResult, pySpec, comparison]);

  const plotSpec = view === 'python' ? pySpec : spec;
  const labels = axisLabels(plotSpec);
  const compileMessages = error?.code === 'COMPILE_ERROR' ? error.body.messages : result?.compilerMessages;
  const convertMarker = convertError?.body?.line ? [{ line: convertError.body.line, column: 1, severity: 'error', text: convertError.message }] : [];
  const messages = [...(compileMessages ?? []), ...convertMarker];

  const onPresetChange = (id) => {
    if (source !== loadedSource && !window.confirm('Replace your edits with this preset?')) return;
    loadPreset(id).catch(setError);
  };

  // ---- status line
  let statusClass = 'idle';
  let statusText = 'READY';
  const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
  if (phase === 'converting') { statusClass = 'busy'; statusText = `RESURRECTING: CONVERTING FORTRAN TO PYTHON… ${secs(elapsed)}`; }
  else if (phase === 'loading') { statusClass = 'busy'; statusText = `RESURRECTING: LOADING PYTHON IN YOUR BROWSER (first time only)${pyLoading ? ` · ${pyLoading}` : ''}… ${secs(elapsed)}`; }
  else if (phase === 'running') { statusClass = 'busy'; statusText = `RESURRECTING: RUNNING PYTHON IN YOUR BROWSER… ${secs(elapsed)}`; }
  else if (running) { statusClass = 'busy'; statusText = `COMPILING & RUNNING… ${secs(elapsed)}`; }
  else if (notice) { statusClass = 'busy'; statusText = notice; }
  else if (convertError) { statusClass = 'bad'; statusText = `${ERROR_TEXT[convertError.code] ?? convertError.code}: ${convertError.message}`; }
  else if (error) { statusClass = 'bad'; statusText = `${ERROR_TEXT[error.code] ?? error.code}: ${error.message}`; }
  else if (pyResult && pyResult.status !== 'ok' && pyResult.key === currentKey) {
    statusClass = 'bad'; statusText = `${PY_STATUS_TEXT[pyResult.status] ?? 'PYTHON FAILED'}${pyResult.exitCode !== null ? ` (exit ${pyResult.exitCode})` : ''}`;
  } else if (comparison && pyResult?.key === currentKey) {
    statusClass = { identical: 'good', match: 'good', differs: 'warn', incomparable: 'warn' }[comparison.verdict];
    statusText = describeComparison(comparison);
  } else if (result) {
    statusClass = result.status === 'ok' ? 'good' : 'warn';
    statusText = `${STATUS_TEXT[result.status] ?? result.status}: ${result.trace.rows.length} rows in ${(result.elapsedMs / 1000).toFixed(2)} s`
      + (result.status === 'runtime_error' ? ` (exit ${result.exitCode})` : '');
  }

  const pythonStale = python && python.key !== currentKey;
  const viewButton = (v, label, enabled = true) => (
    <button type="button" className={`tab ${view === v ? 'active' : ''}`} onClick={() => setView(v)} disabled={!enabled} aria-pressed={view === v}>{label}</button>
  );

  // The card appears when work starts and stays until it has been punched and fed into the reader.
  const reading = running || phase === 'converting';
  useEffect(() => { if (reading) setCardText((t) => t ?? firstCard(source, form)); }, [reading, source, form]);
  const hideCard = useCallback(() => setCardText(null), []);
  return (
    <div className={`lab${settings.crt ? ' crt' : ''}${settings.reducedMotion ? ' motion-reduced' : ' motion-full'}`}>
      {celebrate && (
        <Resurrection
          from={form === 'fixed' ? 'FORTRAN 77' : 'FORTRAN 90'}
          to={pyInfo?.info?.split(',')[0]?.toUpperCase() ?? 'PYTHON'}
          verdict={describeComparison(celebrate)}
          onDone={() => setCelebrate(null)}
        />
      )}
      <header className="lab-header">
        <h1>VINTAGE SUPERCOMPUTER LAB</h1>
        <p className="subtitle">FORTRAN · GFORTRAN SANDBOX · LIVE PLOT · RESURRECTED IN PYTHON</p>
      </header>

      {health && !(health.docker && health.image) && (
        <div className="banner bad" role="alert">⚠ {health.message}</div>
      )}

      <div className="toolbar">
        <label>
          PROGRAM
          <select value={presetId} onChange={(e) => onPresetChange(e.target.value)} disabled={!presets.length || busy}>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <label>
          FORM
          <select value={form} onChange={(e) => changeForm(e.target.value)} disabled={busy}>
            <option value="free">{FORM_NAME.free}</option>
            <option value="fixed">{FORM_NAME.fixed}</option>
          </select>
        </label>
        <button type="button" className="run" onClick={run} disabled={busy || !source.trim()} title="Ctrl/Cmd + Enter">
          {running && !phase ? 'RUNNING…' : '▶ RUN'}
        </button>
        <button type="button" className="resurrect" onClick={resurrect} disabled={busy || !source.trim()} title="Convert the Fortran to Python/NumPy, run it in your browser, and compare the results">
          <ResurrectIcon /> {phase ? 'RESURRECTING…' : 'RESURRECT AS PYTHON'}
        </button>
        {source !== loadedSource && (
          <button type="button" onClick={() => { setSource(loadedSource); }} title="Undo all edits" disabled={busy}>REVERT</button>
        )}
        <span className="settings" aria-label="Display settings">
          <label title="Animations, flicker and the resurrection sequence">
            MOTION
            <select value={settings.motion} onChange={(e) => settings.update({ motion: e.target.value })}>
              <option value="system">System ({settings.systemReduced ? 'reduced' : 'full'})</option>
              <option value="full">Full</option>
              <option value="reduced">Reduced</option>
            </select>
          </label>
          <label title="Scanlines and screen vignette">
            <input type="checkbox" checked={settings.crt} onChange={(e) => settings.update({ crt: e.target.checked })} /> CRT
          </label>
          <label>
            SCOPE
            <select value={settings.plotStyle} onChange={(e) => settings.update({ plotStyle: e.target.value })}>
              <option value="phosphor">Phosphor colour</option>
              <option value="tek4014">Tektronix 4014</option>
            </select>
          </label>
        </span>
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
        <section className="pane editor-pane" aria-label="Source code">
          {python && (
            <div className="tabs" role="tablist">
              <button type="button" role="tab" aria-selected={leftTab === 'fortran'} className={`tab ${leftTab === 'fortran' ? 'active' : ''}`} onClick={() => setLeftTab('fortran')}>FORTRAN</button>
              <button type="button" role="tab" aria-selected={leftTab === 'python'} className={`tab ${leftTab === 'python' ? 'active' : ''}`} onClick={() => setLeftTab('python')}>PYTHON (RESURRECTED)</button>
            </div>
          )}
          <div className={`editor-host ${leftTab === 'fortran' ? '' : 'hidden'}`}>
            <FortranEditor value={source} form={form} onChange={setSource} onRun={run} messages={messages} onEditorReady={(ed) => { editorRef.current = ed; }} />
          </div>
          {python && leftTab === 'python' && (
            <div className="python-view">
              <div className="python-bar">
                <span className={`badge ${python.provider === 'rules' ? 'good' : 'warn'}`} title={python.provider === 'rules' ? 'Deterministic built-in converter' : 'Converted by an AI model'}>
                  {python.provider === 'rules' ? 'BUILT-IN CONVERTER' : `AI: ${python.provider.toUpperCase()}`}
                </span>
                {pyInfo && <span className="dim">runs in your browser · {pyInfo.info} · Pyodide {pyInfo.pyodide}</span>}
                <span className="spacer" />
                <button type="button" onClick={() => navigator.clipboard?.writeText(python.python)}>COPY</button>
                <button type="button" onClick={() => download(`${presetId || 'program'}.py`, python.python)}>DOWNLOAD .PY</button>
              </div>
              {pythonStale && <div className="banner warn">The Fortran has changed since this conversion. Press RESURRECT again to update it.</div>}
              {python.warnings.length > 0 && (
                <ul className="messages python-warnings">{python.warnings.map((w) => <li key={w} className="warning">{w}</li>)}</ul>
              )}
              <div className="editor-host"><CodeView value={python.python} /></div>
            </div>
          )}
        </section>

        <section className="pane plot-pane" aria-label="Plot">
          {source && (
            <div className="tabs" role="tablist" aria-label="Plot view">
              {viewButton('fortran', 'FORTRAN', true)}
              {viewButton('printout', 'PRINTOUT', Boolean(result))}
              {viewButton('deck', 'CARD DECK', true)}
              {pyResult && viewButton('python', 'PYTHON', pyResult.status === 'ok' || pyResult.trace.rows.length > 0)}
              {pyResult && viewButton('compare', 'COMPARE', Boolean(comparison && comparison.verdict !== 'incomparable'))}
            </div>
          )}
          {cardText !== null && (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
            <div className="punch-overlay" aria-live="polite" onClick={hideCard} title="Click to skip">
              <PunchCard
                text={cardText}
                reading={reading}
                animate={!settings.reducedMotion}
                onDone={hideCard}
                caption={`${phase ? 'READING CARD DECK · CONVERTING TO PYTHON' : 'READING CARD DECK · GFORTRAN -O2'}${settings.reducedMotion ? '' : ' · click to skip'}`}
              />
            </div>
          )}
          {view === 'deck' && <CardDeck source={source} form={form} onSelect={goToLine} />}
          {view === 'deck' ? null : view === 'printout' && result
            ? <Printout text={result.stdout} title={`LINE PRINTER · ${(preset?.title ?? 'PROGRAM').toUpperCase()}`} />
            : (
              <>
                {plotSpec && (view === 'python' ? pyResult : result) && (
                  <AxisPicker columns={(view === 'python' ? pyResult : result).trace.columns} spec={plotSpec} onChange={setSpec} />
                )}
                {plotSpec && (view === 'python' ? pyResult : result)
                  ? <Plot2D series={series} mode={plotSpec.mode} xLabel={labels.x} yLabel={labels.y} animate={!settings.reducedMotion} plotStyle={settings.plotStyle} />
                  : (
                    <div className="plot-placeholder">
                      {result && !spec ? <p>Output has fewer than 2 columns, so there is nothing to plot.</p>
                        : <p>Press <strong>▶ RUN</strong> to run the Fortran, or <strong><ResurrectIcon size={13} /> RESURRECT AS PYTHON</strong> to bring it back as Python and compare.</p>}
                    </div>
                  )}
              </>
            )}
        </section>
      </main>

      <footer className="console" aria-live="polite">
        <div className={`status ${statusClass}`}>{statusText}</div>
        {comparison && comparison.verdict !== 'incomparable' && pyResult?.key === currentKey && (
          <table className="compare-table">
            <caption>
              {comparison.rows.fortran} rows · Fortran {fortranCurrent ? `${(result.elapsedMs / 1000).toFixed(2)} s in the gfortran sandbox` : '(stale)'} · Python {(pyResult.elapsedMs / 1000).toFixed(2)} s in your browser
            </caption>
            <thead><tr><th>column</th>{comparison.columns.map((c) => <th key={c.name}>{c.name}</th>)}</tr></thead>
            <tbody>
              <tr><th>max |Fortran − Python|</th>{comparison.columns.map((c) => <td key={c.name}>{fmt(c.maxAbs)}</td>)}</tr>
              <tr><th>max relative difference</th>{comparison.columns.map((c) => <td key={c.name} className={c.maxRel > 1e-6 ? 'bad' : ''}>{fmt(c.maxRel)}</td>)}</tr>
            </tbody>
          </table>
        )}
        {messages.length > 0 && (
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
        {result?.trace.warnings.length > 0 && view !== 'python' && (
          <ul className="messages">
            {result.trace.warnings.slice(0, 10).map((w) => <li key={`${w.line}-${w.code}`} className="warning">{w.message}</li>)}
            {result.trace.warnings.length + result.trace.skippedWarnings > 10 && (
              <li className="warning">…and {result.trace.warnings.length + result.trace.skippedWarnings - 10} more</li>
            )}
          </ul>
        )}
        {result?.stderr && <pre className="printout">{result.stderr}</pre>}
        {pyResult?.stderr && <pre className="printout bad">Python: {pyResult.stderr}</pre>}
      </footer>
    </div>
  );
}
