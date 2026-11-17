// API tests with a fake runner (no Docker needed).
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { RunnerError } from '../src/runner.js';
import { loadPresets } from '../src/presets.js';

const okResult = {
  status: 'ok', exitCode: 0, truncated: false, stdout: '# t x\n0 1\n', stderr: '', compilerMessages: [], elapsedMs: 12,
  trace: { columns: ['t', 'x'], rows: [[0, 1]], warnings: [], skippedWarnings: 0 },
};

function fakeRunner({ result = okResult, error = null, health = { docker: true, image: true } } = {}) {
  const calls = [];
  return {
    calls,
    async run(input) { calls.push(input); if (error) throw error; return result; },
    async checkHealth() { return health; },
  };
}

const presets = await loadPresets();
const make = (runnerOpts, appOpts = {}) => {
  const runner = fakeRunner(runnerOpts);
  return { runner, app: createApp({ runner, presets, rate: { capacity: 100, refillPerSec: 100 }, ...appOpts }) };
};

describe('GET /api/health', () => {
  it('is 200 when Docker and the image are ready', async () => {
    const res = await request(make().app).get('/api/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', docker: true, image: true });
  });

  it('is 503 with a message when the image is missing', async () => {
    const { app } = make({ health: { docker: true, image: false, message: 'Sandbox image missing' } });
    const res = await request(app).get('/api/health').expect(503);
    expect(res.body).toMatchObject({ status: 'degraded', image: false, message: 'Sandbox image missing' });
  });
});

describe('presets', () => {
  it('lists the presets without source, FORTRAN 77 first', async () => {
    const res = await request(make().app).get('/api/presets').expect(200);
    expect(res.body.map((p) => p.id)).toEqual(['oscillator77', 'oscillator', 'projectile', 'threebody']);
    for (const p of res.body) {
      expect(p).toEqual({ id: p.id, title: expect.any(String), description: expect.any(String), form: expect.stringMatching(/^(free|fixed)$/), plot: expect.any(Object) });
    }
    expect(res.body[0].form).toBe('fixed'); // the FORTRAN 77 preset is the default
  });

  it('returns one preset with its Fortran source', async () => {
    const res = await request(make().app).get('/api/presets/threebody').expect(200);
    expect(res.body.source).toContain('program threebody');
    expect(res.body.plot.pairs).toHaveLength(3);
  });

  it('is 404 for an unknown preset, including path tricks', async () => {
    for (const id of ['nope', '..%2Fpackage.json', '%2E%2E']) {
      const res = await request(make().app).get(`/api/presets/${id}`).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
  });
});

describe('POST /api/run', () => {
  it('passes source and form to the runner and returns the trace', async () => {
    const { app, runner } = make();
    const res = await request(app).post('/api/run').send({ source: 'end', form: 'fixed' }).expect(200);
    expect(runner.calls).toEqual([{ source: 'end', form: 'fixed' }]);
    expect(res.body).toMatchObject({ status: 'ok', trace: okResult.trace, elapsedMs: 12 });
    expect(res.body.stdout).toBe(okResult.stdout); // raw printout for the Fortran/Python comparison
  });

  it('defaults form to free', async () => {
    const { app, runner } = make();
    await request(app).post('/api/run').send({ source: 'end' }).expect(200);
    expect(runner.calls[0].form).toBe('free');
  });

  it.each([
    ['BAD_REQUEST', 400], ['SOURCE_TOO_LARGE', 413], ['COMPILE_ERROR', 422], ['TIMEOUT', 422],
    ['BUSY', 503], ['DOCKER_UNAVAILABLE', 503], ['SANDBOX_IMAGE_MISSING', 503], ['SANDBOX_ERROR', 500],
  ])('maps %s to HTTP %i with a stable code (R8.3)', async (code, status) => {
    const { app } = make({ error: new RunnerError(code, `msg ${code}`) });
    const res = await request(app).post('/api/run').send({ source: 'end' }).expect(status);
    expect(res.body).toMatchObject({ code, message: `msg ${code}` });
  });

  it('returns compiler messages but no internal fields on COMPILE_ERROR', async () => {
    const err = new RunnerError('COMPILE_ERROR', 'Compilation failed', {
      messages: [{ line: 2, column: 8, severity: 'error', text: 'bad' }], compilerOutput: 'x', secretPath: '/srv',
    });
    const res = await request(make({ error: err }).app).post('/api/run').send({ source: 'x' }).expect(422);
    expect(res.body).toEqual({ code: 'COMPILE_ERROR', message: 'Compilation failed', messages: err.messages, compilerOutput: 'x' });
  });

  it('rejects invalid JSON with 400', async () => {
    const res = await request(make().app).post('/api/run').set('Content-Type', 'application/json').send('{"source":').expect(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });

  it('rejects non-JSON bodies with 415', async () => {
    const { app, runner } = make();
    const res = await request(app).post('/api/run').set('Content-Type', 'text/plain').send('program p\nend').expect(415);
    expect(res.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(runner.calls).toEqual([]);
  });

  it('rejects bodies over 256 KB with 413 before calling the runner', async () => {
    const { app, runner } = make();
    const res = await request(app).post('/api/run').send({ source: 'x'.repeat(300 * 1024) }).expect(413);
    expect(res.body.code).toBe('SOURCE_TOO_LARGE');
    expect(runner.calls).toEqual([]);
  });

  it('rate-limits per client with 429 and Retry-After', async () => {
    const runner = fakeRunner();
    const app = createApp({ runner, presets, rate: { capacity: 2, refillPerSec: 0.5 } });
    await request(app).post('/api/run').send({ source: 'end' }).expect(200);
    await request(app).post('/api/run').send({ source: 'end' }).expect(200);
    const res = await request(app).post('/api/run').send({ source: 'end' }).expect(429);
    expect(res.body.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBe('2');
    expect(runner.calls).toHaveLength(2);
  });

  it('ignores X-Forwarded-For unless trustProxy is set', async () => {
    const runner = fakeRunner();
    const app = createApp({ runner, presets, rate: { capacity: 1, refillPerSec: 0.01 } });
    await request(app).post('/api/run').set('X-Forwarded-For', '1.1.1.1').send({ source: 'end' }).expect(200);
    await request(app).post('/api/run').set('X-Forwarded-For', '2.2.2.2').send({ source: 'end' }).expect(429);
  });

  it('hides unexpected errors behind a generic 500', async () => {
    const logs = [];
    const { app } = make({ error: new Error('disk on fire at /var/secret') }, { log: (e) => logs.push(e) });
    const res = await request(app).post('/api/run').send({ source: 'end' }).expect(500);
    expect(res.body).toEqual({ code: 'INTERNAL', message: 'Internal server error' });
    expect(logs.some((l) => l.event === 'error' && l.message.includes('disk on fire'))).toBe(true);
  });

  it('never logs the program source', async () => {
    const logs = [];
    const { app } = make({}, { log: (e) => logs.push(e) });
    await request(app).post('/api/run').send({ source: 'program SECRET_MARKER\nend' }).expect(200);
    expect(JSON.stringify(logs)).not.toContain('SECRET_MARKER');
  });
});

describe('serving the built page', () => {
  it('serves index.html with a Content-Security-Policy, and long-caches hashed assets', async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'flab-dist-'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>lab</title>');
    mkdirSync(path.join(dir, 'assets/pyodide'), { recursive: true });
    writeFileSync(path.join(dir, 'assets/index-abc123.js'), 'console.log(1)');
    writeFileSync(path.join(dir, 'assets/pyodide/pyodide.mjs'), 'export {}');
    const app = createApp({ runner: fakeRunner(), presets, clientDir: dir });
    const html = await request(app).get('/').expect(200);
    expect(html.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(html.headers['content-security-policy']).toMatch(/'wasm-unsafe-eval'/);
    expect(html.headers['content-security-policy']).not.toMatch(/'unsafe-eval'/);
    expect(html.headers['cache-control']).toBe('no-cache');
    expect((await request(app).get('/assets/index-abc123.js').expect(200)).headers['cache-control']).toMatch(/immutable/);
    expect((await request(app).get('/assets/pyodide/pyodide.mjs').expect(200)).headers['cache-control']).toBe('public, max-age=86400');
    await request(app).get('/api/nope').expect(404); // API 404s are not swallowed by the page
    await request(app).get('/../package.json').expect(404);
  });

  it('serves no page when no client build is configured', async () => {
    await request(make().app).get('/').expect(404);
  });
});

describe('general', () => {
  it('returns JSON 404 for unknown API routes', async () => {
    const res = await request(make().app).get('/api/nope').expect(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('sets security headers and hides Express', async () => {
    const res = await request(make().app).get('/api/presets');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
