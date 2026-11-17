// Browser smoke test: drives headless Chrome over the DevTools protocol (no extra packages).
//   npm run dev            (in another terminal)
//   node scripts/browser-check.mjs
// Checks: compile errors show as editor squiggles + console messages, and a
// 100,000-row trace draws without long frames (R4.5).
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL_BASE = process.env.LAB_URL ?? 'http://127.0.0.1:5173/';
const OUT = process.env.SHOT_DIR ?? tmpdir();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'flab-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--window-size=1400,850', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((resolve, reject) => {
  let err = '';
  chrome.stderr.on('data', (c) => { err += c; const m = /DevTools listening on (ws:\S+)/.exec(err); if (m) resolve(m[1]); });
  setTimeout(() => reject(new Error('Chrome did not start')), 10000);
});
const port = new URL(wsUrl).port;
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));

let nextId = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expression, ms = 20000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await evaluate(expression)) return; await sleep(100); }
  throw new Error(`Timed out waiting for: ${expression}`);
};
const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
};
// Replace the editor text through Monaco's API (dev builds expose window.__labEditor).
// Chrome's DevTools input events cannot type into Monaco's EditContext input.
const setSource = async (text) => {
  await waitFor('!!window.__labEditor');
  await evaluate(`window.__labEditor.setValue(${JSON.stringify(text)}), true`);
  await sleep(100);
  const got = await evaluate('window.__labEditor.getValue()');
  if (got !== text) throw new Error('editor did not accept the new source');
};
const setSelectValue = (sel, v) => evaluate(`(() => { const s = ${sel}; s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const clickRun = () => evaluate("document.querySelector('button.run').click(), true");
const status = () => evaluate("document.querySelector('.status').textContent");

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

try {
  await send('Page.enable');

  // 0. Default page: FORTRAN 77 preset in fixed form; wrong FORM shows a hint
  await send('Page.navigate', { url: URL_BASE });
  await waitFor("!!window.__labEditor && window.__labEditor.getValue().includes('PROGRAM OSC77')");
  const formSelect = "[...document.querySelectorAll('.toolbar select')][1]";
  check('default preset is FORTRAN 77 with FORM = fixed', await evaluate(`${formSelect}.value`) === 'fixed');
  check('no form hint when FORM matches', !(await evaluate("!!document.querySelector('.banner.warn')")));
  await clickRun();
  await waitFor("document.querySelector('.status').textContent.startsWith('DONE')");
  check('F77 preset runs', /401 rows/.test(await status()), await status());
  await evaluate(`(() => { const s = ${formSelect}; s.value = 'free'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await waitFor("!!document.querySelector('.banner.warn')", 3000);
  const hint = await evaluate("document.querySelector('.banner.warn').textContent");
  check('wrong FORM shows a hint', /Fixed form \(F77\)/.test(hint), hint.replace(/\s+/g, ' ').slice(0, 110));
  await clickRun();
  await waitFor("document.querySelector('.status').textContent.startsWith('COMPILE ERROR')");
  console.log('      screenshot:', await shot('flab-form-hint'));
  await evaluate("document.querySelector('.banner.warn button').click(), true");
  await sleep(300);
  check('hint button switches FORM back', await evaluate(`${formSelect}.value`) === 'fixed'
    && !(await evaluate("!!document.querySelector('.banner.warn')")));
  const afterSwitch = await status();
  check('switching FORM clears the stale compile error', !afterSwitch.startsWith('COMPILE ERROR')
    && /PRESS ▶ RUN/.test(afterSwitch)
    && (await evaluate("document.querySelectorAll('.messages li').length")) === 0
    && (await evaluate("document.querySelectorAll('.monaco-editor .squiggly-error').length")) === 0, afterSwitch);
  await clickRun();
  await waitFor("document.querySelector('.status').textContent.startsWith('DONE')");
  check('run after switching succeeds', /401 rows/.test(await status()), await status());

  await send('Page.navigate', { url: `${URL_BASE}?preset=oscillator` });
  // Wait until the preset source has loaded into the editor (READY appears before that).
  await waitFor("!!window.__labEditor && window.__labEditor.getValue().includes('program oscillator')");

  // 1. Compile error
  await setSource('program bad\n  implicit none\n  x = = 1\nend program\n');
  await clickRun();
  await waitFor("document.querySelector('.status').textContent.startsWith('COMPILE ERROR')");
  await sleep(300);
  const squiggles = await evaluate("document.querySelectorAll('.monaco-editor .squiggly-error').length");
  const msgText = await evaluate("[...document.querySelectorAll('.messages li')].map(li => li.textContent).join(' | ')");
  check('compile error shown in status bar', (await status()).startsWith('COMPILE ERROR'));
  check('compiler message names line 3', /Line 3/.test(msgText), msgText.slice(0, 120));
  check('error squiggle drawn in editor', squiggles > 0, `${squiggles} squiggle(s)`);
  console.log('      screenshot:', await shot('flab-compile-error'));

  // 2. 100,000 rows
  await setSource([
    'program big', '  implicit none', '  integer :: i', '  double precision :: t',
    "  print '(a)', '# t x y'", '  do i = 0, 99999', '    t = i*0.001d0',
    "    print '(3es13.5)', t, sin(5*t)*exp(-0.02d0*t), cos(3*t)", '  end do', 'end program', '',
  ].join('\n'));
  await evaluate(`window.__frames = []; (function loop(last) { requestAnimationFrame((now) => {
    window.__frames.push(now - last); if (window.__frames.length < 100000) loop(now); }); })(performance.now()); true`);
  await clickRun();
  await waitFor("document.querySelector('.status').textContent.startsWith('DONE')", 30000);
  const done = await status();
  await waitFor("(() => { const c = document.querySelector('.plot-controls .counter')?.textContent; return c === '100000/100000'; })()", 20000);
  const frames = await evaluate('window.__frames.slice(1)');
  if (process.env.DEBUG_FRAMES) console.log('      slow frames [index, ms]:', JSON.stringify(frames.map((f, i) => [i, Math.round(f)]).filter(([, f]) => f > 50)));
  const drawMs = await evaluate("[...document.querySelectorAll('.plot-controls .counter')].at(-1).textContent");
  const sorted = [...frames].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const worst = sorted.at(-1);
  check('100,000-row run completes', /100000 rows/.test(done), done);
  check('animation frames: worst < 100 ms (R4.5)', worst < 100, `${frames.length} frames, p95 ${p95.toFixed(1)} ms, worst ${worst.toFixed(1)} ms, last draw ${drawMs}`);
  console.log('      screenshot:', await shot('flab-100k'));

  // 3. Resurrect: Fortran -> Python in the browser (Pyodide), compared with gfortran
  const t0 = Date.now();
  await send('Page.navigate', { url: `${URL_BASE}?preset=threebody&resurrect=1` });
  await waitFor("/^(RESURRECTED|DIFFERENT|CANNOT|PYTHON|AI |CODE )/.test(document.querySelector('.status')?.textContent ?? '')", 180000);
  const coldMs = Date.now() - t0;
  const verdict = await status();
  check('three-body: resurrected Python is byte-identical to Fortran', /byte-identical/.test(verdict), `${verdict} · ${(coldMs / 1000).toFixed(1)} s incl. first Pyodide + NumPy load`);
  const cells = await evaluate("[...document.querySelectorAll('.compare-table td')].map(td => td.textContent)");
  check('compare table: every column differs by 0', cells.length > 0 && cells.every((c) => c === '0'), `${cells.length} cells`);
  check('Python tab shows the converted code', await evaluate("document.querySelector('.tab.active')?.textContent.includes('PYTHON') && document.querySelector('.python-view')?.textContent.includes('BUILT-IN CONVERTER')"));
  const folded = await waitFor("[...document.querySelectorAll('.python-view .view-line')].slice(0, 16).some((l) => l.textContent.replace(/\u00a0/g, ' ').startsWith('def main'))", 5000).then(() => true, () => false);
  check('helpers are folded so the program is visible first', folded);
  check('plot shows Fortran and Python overlaid', await evaluate("document.querySelector('.plot-pane .tab.active')?.textContent === 'COMPARE'"));
  console.log('      screenshot:', await shot('flab-resurrect'));

  // 4. A second resurrection reuses the loaded Python, so it is fast
  await setSelectValue("[...document.querySelectorAll('.toolbar select')][0]", 'oscillator77');
  await waitFor("window.__labEditor && window.__labEditor.getValue().includes('PROGRAM OSC77')");
  const t1 = Date.now();
  await evaluate("document.querySelector('button.resurrect').click(), true");
  await waitFor("/^(RESURRECTED|DIFFERENT|CANNOT|PYTHON)/.test(document.querySelector('.status')?.textContent ?? '')", 60000);
  const warmMs = Date.now() - t1;
  check('F77 oscillator: resurrected and byte-identical', /byte-identical/.test(await status()), await status());
  check('second resurrection is fast (Python already loaded)', warmMs < 8000, `${(warmMs / 1000).toFixed(1)} s`);

  // 5. Editing the Fortran marks the Python as stale
  await setSource(`${await evaluate('window.__labEditor.getValue()')}C     EDITED\n`);
  await sleep(200);
  check('editing the Fortran marks the Python as stale', await evaluate("document.querySelector('.python-view')?.textContent.includes('has changed since this conversion') ?? false"));

  // 6. Card deck: the program as punched cards
  await send('Page.navigate', { url: `${URL_BASE}?preset=oscillator77` });
  await waitFor("!!window.__labEditor && window.__labEditor.getValue().includes('PROGRAM OSC77')");
  await evaluate("[...document.querySelectorAll('.plot-pane .tab')].find(b => b.textContent === 'CARD DECK').click(), true");
  await waitFor("document.querySelectorAll('.deck-card .punch-card').length > 3", 5000);
  const deck = await evaluate(`({
    cards: document.querySelectorAll('.deck-card').length,
    lines: window.__labEditor.getModel().getLineCount() - (window.__labEditor.getValue().endsWith('\\n') ? 1 : 0),
    comments: document.querySelectorAll('.deck-card.kind-comment').length,
    continuation: document.querySelectorAll('.deck-card.kind-continuation').length,
    labels: [...document.querySelectorAll('.card-tag .kind')].map(k => k.textContent).filter(t => t.startsWith('LABEL')),
    header: document.querySelector('.deck-header').textContent,
    drawn: document.querySelectorAll('.deck-card .punch-card').length,
  })`);
  check('one card per source line', deck.cards === deck.lines, `${deck.cards} cards for ${deck.lines} lines; ${deck.header}`);
  check('comment, continuation and labelled cards are marked', deck.comments > 10 && deck.continuation === 1 && deck.labels.join(',') === 'LABEL 10,LABEL 100', `${deck.comments} comment, ${deck.continuation} continuation, ${deck.labels.join(', ')}`);
  check('only nearby cards are drawn (lazy)', deck.drawn < deck.cards || deck.cards < 25, `${deck.drawn} of ${deck.cards} drawn`);
  console.log('      screenshot:', await shot('flab-deck'));
  await evaluate("document.querySelector('.deck-card[data-n=\"31\"] button').scrollIntoView(), document.querySelector('.deck-card[data-n=\"31\"] button').click(), true");
  await sleep(200);
  check('clicking a card jumps the editor to that line', await evaluate('window.__labEditor.getPosition().lineNumber') === 31);
  await send('Page.navigate', { url: `${URL_BASE}?preset=threebody` });
  await waitFor("!!window.__labEditor && window.__labEditor.getValue().includes('program threebody')");
  await evaluate("[...document.querySelectorAll('.plot-pane .tab')].find(b => b.textContent === 'CARD DECK').click(), true");
  await sleep(300);
  check('free-form code explains that cards were made for fixed form', /made for fixed-form FORTRAN/.test(await evaluate("document.querySelector('.deck-note')?.textContent ?? ''")));

  // 7. Theme (task 10)
  await evaluate("localStorage.removeItem('fortran-lab.settings.v1'), true");
  await send('Page.navigate', { url: `${URL_BASE}?preset=threebody` });
  await waitFor("!!window.__labEditor && window.__labEditor.getValue().includes('program threebody')");
  check('Resurrect button uses the inline SVG icon and a plain label', await evaluate("!!document.querySelector('button.resurrect svg.icon') && document.querySelector('button.resurrect').textContent.trim() === 'RESURRECT AS PYTHON'"));
  await evaluate(`window.__sawCard = false; new MutationObserver(() => { const c = document.querySelector('.punch-card'); if (c && /program threebody/i.test(c.getAttribute('aria-label') ?? '')) { window.__sawCard ||= performance.now(); window.__cardStates = [...new Set([...(window.__cardStates ?? []), c.dataset.state])]; } if (!c && window.__sawCard && !window.__cardGone) window.__cardGone = performance.now(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state'] }); true`);
  await clickRun();
  await waitFor("document.querySelector('.status').textContent.startsWith('DONE')", 30000);
  await waitFor('!!window.__cardGone', 10000).catch(() => {});
  const card = await evaluate("({ shown: Boolean(window.__sawCard), ms: Math.round((window.__cardGone ?? performance.now()) - window.__sawCard), states: (window.__cardStates ?? []).join(' > ') })");
  check('punch card with the first statement is shown while Fortran runs', card.shown, card.states);
  check('the card stays long enough to see it punched and fed (>= 1 s)', card.ms >= 1000 && card.states.includes('feeding'), `${card.ms} ms`);
  await evaluate("[...document.querySelectorAll('.plot-pane .tab')].find(b => b.textContent === 'PRINTOUT').click(), true");
  await sleep(200);
  const paper = await evaluate("document.querySelector('.printout-paper .paper-header')?.textContent ?? ''");
  check('PRINTOUT shows the raw output on green-bar paper', /636 LINES|635 LINES/.test(paper) && await evaluate("document.querySelectorAll('.paper-body span.bar').length > 100"), paper);
  console.log('      screenshot:', await shot('flab-printout'));
  check('CRT effects and flicker are on by default', await evaluate("document.querySelector('.lab').classList.contains('crt') && getComputedStyle(document.querySelector('.lab-header h1')).animationName === 'phosphor-flicker'"));

  await evaluate("document.querySelector('button.resurrect').click(), true");
  await waitFor("!!document.querySelector('.resurrection')", 30000);
  check('resurrection sequence appears after a successful resurrect', /IT'S ALIVE!/.test(await evaluate("document.querySelector('.resurrection').textContent")));
  await sleep(1500);
  console.log('      screenshot:', await shot('flab-alive'));
  await evaluate("document.querySelector('.rz-skip').click(), true");
  await sleep(100);
  check('SKIP closes the sequence', !(await evaluate("!!document.querySelector('.resurrection')")));

  await setSelectValue("[...document.querySelectorAll('.settings select')][1]", 'tek4014');
  await evaluate("[...document.querySelectorAll('.plot-pane .tab')].find(b => b.textContent === 'FORTRAN').click(), true");
  await sleep(600);
  check('Tektronix 4014 style draws the plot', await evaluate("!!document.querySelector('.plot-canvas.tek canvas')"));
  console.log('      screenshot:', await shot('flab-tek'));

  await setSelectValue("[...document.querySelectorAll('.settings select')][0]", 'reduced');
  await sleep(100);
  check('reduced motion turns animations off', await evaluate("document.querySelector('.lab').classList.contains('motion-reduced') && getComputedStyle(document.querySelector('.lab-header h1')).animationName === 'none'"));
  await setSource(`${await evaluate('window.__labEditor.getValue()')}\n`);
  await evaluate("document.querySelector('button.resurrect').click(), true");
  await waitFor("/^RESURRECTED/.test(document.querySelector('.status').textContent)", 60000);
  await sleep(300);
  check('reduced motion: no resurrection sequence', !(await evaluate("!!document.querySelector('.resurrection')")));
  check('settings are remembered', /"motion":"reduced"/.test(await evaluate("localStorage.getItem('fortran-lab.settings.v1')")));
  await evaluate("localStorage.removeItem('fortran-lab.settings.v1'), true");
} catch (e) {
  check('browser check ran', false, e.message);
  try { console.log('      status:', await status()); console.log('      editor first line:', await evaluate("document.querySelector('.view-line')?.textContent")); console.log('      screenshot:', await shot('flab-debug')); } catch {}
} finally {
  ws.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
