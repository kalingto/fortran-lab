// Smoke test of the production build (docker compose up): the page loads with its
// Content-Security-Policy, Run and Resurrect work, and nothing violates the CSP.
//   LAB_URL=http://127.0.0.1:8080/ node scripts/prod-check.mjs
import { launch, checker } from './lib/cdp.mjs';

const URL_BASE = process.env.LAB_URL ?? 'http://127.0.0.1:8080/';
const { check, done } = checker();
const b = await launch();
const problems = [];
b.on((m) => {
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(`console: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  if (m.method === 'Runtime.exceptionThrown') problems.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
  if (m.method === 'Log.entryAdded' && /Content Security Policy|CSP/i.test(m.params.entry.text)) problems.push(`csp: ${m.params.entry.text}`);
});
const status = () => b.evaluate("document.querySelector('.status')?.textContent ?? ''");
try {
  await b.send('Runtime.enable');
  await b.send('Log.enable');
  await b.send('Page.enable');
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));" });
  await b.send('Page.navigate', { url: `${URL_BASE}?preset=threebody` });
  await b.waitFor("document.querySelector('.monaco-editor .view-lines')?.textContent.includes('threebody')", 30000);
  check('page and Monaco editor load', true);
  check('production build has no dev hook', !(await b.evaluate('!!window.__labEditor')));

  await b.evaluate("document.querySelector('button.run').click(), true");
  await b.waitFor("document.querySelector('.status').textContent.startsWith('DONE')", 30000);
  check('Run: Fortran runs in the sandbox', /634 rows/.test(await status()), await status());

  const t0 = Date.now();
  await b.evaluate("document.querySelector('button.resurrect').click(), true");
  await b.waitFor("/^(RESURRECTED|DIFFERENT|CANNOT|PYTHON|AI |CODE )/.test(document.querySelector('.status')?.textContent ?? '')", 180000);
  check('Resurrect: Pyodide runs under the CSP and matches Fortran', /byte-identical/.test(await status()), `${await status()} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await b.evaluate("document.querySelector('.rz-skip')?.click(), true");

  await b.evaluate("[...document.querySelectorAll('.plot-pane .tab')].find((x) => x.textContent === 'CARD DECK').click(), true");
  await b.waitFor("document.querySelectorAll('.deck-card .punch-card').length > 0", 5000);
  check('card deck renders', true);
  console.log('      screenshot:', await b.shot('flab-prod'));

  const csp = await b.evaluate('window.__csp');
  check('no Content-Security-Policy violations', csp.length === 0 && !problems.some((p) => p.startsWith('csp')), csp.concat(problems.filter((p) => p.startsWith('csp'))).join(' | '));
  check('no console errors or uncaught exceptions', problems.filter((p) => !p.startsWith('csp')).length === 0, problems.filter((p) => !p.startsWith('csp')).slice(0, 3).join(' | '));
} catch (e) {
  check('production check ran', false, e.message);
} finally {
  await b.close();
}
done();
