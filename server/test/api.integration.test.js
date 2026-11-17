// End-to-end API tests with the real Docker runner.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createRunner } from '../src/runner.js';
import { loadPresets } from '../src/presets.js';

const ready = (() => {
  try { execFileSync('docker', ['image', 'inspect', 'fortran-lab-sandbox:latest'], { stdio: 'ignore' }); return true; } catch { return false; }
})();

describe.skipIf(!ready)('API with real sandbox', async () => {
  const presets = await loadPresets();
  const app = createApp({ runner: createRunner(), presets });

  it('health reports ok', async () => {
    await request(app).get('/api/health').expect(200, { status: 'ok', docker: true, image: true });
  });

  it.each(presets.map((p) => [p.id, p]))('runs preset %s and returns the plot columns', async (id, p) => {
    const res = await request(app).post('/api/run').send({ source: p.source, form: p.form }).expect(200);
    expect(res.body.status).toBe('ok');
    const needed = p.plot.mode === 'time' ? [p.plot.x, ...p.plot.y] : p.plot.pairs.flat();
    for (const c of needed) expect(res.body.trace.columns).toContain(c);
    expect(res.body.trace.rows.length).toBeGreaterThan(100);
  });

  it('returns 422 COMPILE_ERROR with line numbers', async () => {
    const res = await request(app).post('/api/run').send({ source: 'program bad\n  x = = 1\nend program\n' }).expect(422);
    expect(res.body.code).toBe('COMPILE_ERROR');
    expect(res.body.messages[0]).toMatchObject({ line: 2, severity: 'error' });
  });

  it('returns 503 SANDBOX_IMAGE_MISSING and degraded health when the image is gone', async () => {
    const broken = createApp({ runner: createRunner({ image: 'fortran-lab-sandbox:missing' }), presets });
    await request(broken).post('/api/run').send({ source: 'end' }).expect(503);
    const h = await request(broken).get('/api/health').expect(503);
    expect(h.body).toMatchObject({ status: 'degraded', docker: true, image: false });
  });
});
