// HTTP API for the lab (requirements R2, R8; design "API").
import express from 'express';
import { RunnerError } from './runner.js';
import { createRateLimiter, rateLimitMiddleware } from './rateLimit.js';

/** HTTP status for each stable error code. */
export const STATUS_BY_CODE = Object.freeze({
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  SOURCE_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  COMPILE_ERROR: 422,
  TIMEOUT: 422, // the program ran too long; not 408, which clients may retry automatically
  RATE_LIMITED: 429,
  SANDBOX_ERROR: 500,
  INTERNAL: 500,
  BUSY: 503,
  DOCKER_UNAVAILABLE: 503,
  SANDBOX_IMAGE_MISSING: 503,
});

// Only these RunnerError fields are sent to clients.
const PUBLIC_ERROR_FIELDS = ['messages', 'compilerOutput', 'stage', 'elapsedMs'];

function errorBody(err) {
  const body = { code: err.code, message: err.message };
  for (const f of PUBLIC_ERROR_FIELDS) if (err[f] !== undefined) body[f] = err[f];
  return body;
}

/**
 * @param {{
 *   runner: { run: Function, checkHealth: Function },
 *   presets: object[],
 *   rate?: { capacity: number, refillPerSec: number },
 *   trustProxy?: boolean | number | string,
 *   log?: (entry: object) => void,
 * }} deps
 */
export function createApp({ runner, presets, rate = { capacity: 30, refillPerSec: 0.5 }, trustProxy = false, log = () => {} }) {
  const app = express();
  app.disable('x-powered-by');
  // Only trust X-Forwarded-For when a known proxy is in front; otherwise clients could fake their IP.
  app.set('trust proxy', trustProxy);

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    });
    next();
  });

  // 256 KB leaves room for JSON escaping; the runner enforces the 64 KB source limit.
  app.use('/api', express.json({ limit: '256kb', strict: true }));

  app.get('/api/health', async (req, res) => {
    const h = await runner.checkHealth();
    const ok = h.docker && h.image;
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', ...h });
  });

  app.get('/api/presets', (req, res) => {
    res.json(presets.map(({ id, title, description, form, plot }) => ({ id, title, description, form, plot })));
  });

  app.get('/api/presets/:id', (req, res) => {
    const p = presets.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ code: 'NOT_FOUND', message: 'Unknown preset' });
    return res.json(p);
  });

  const runLimiter = createRateLimiter(rate);
  app.post('/api/run', rateLimitMiddleware(runLimiter), async (req, res) => {
    if (!req.is('application/json')) {
      return res.status(415).json({ code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send JSON with Content-Type: application/json' });
    }
    const { source, form = 'free' } = req.body ?? {};
    const started = Date.now();
    try {
      const result = await runner.run({ source, form });
      log({ event: 'run', ip: req.ip, status: result.status, elapsedMs: result.elapsedMs, rows: result.trace.rows.length });
      return res.json({
        status: result.status,
        exitCode: result.exitCode,
        trace: result.trace,
        truncated: result.truncated,
        stderr: result.stderr,
        compilerMessages: result.compilerMessages,
        elapsedMs: result.elapsedMs,
      });
    } catch (err) {
      if (!(err instanceof RunnerError)) throw err;
      log({ event: 'run', ip: req.ip, status: 'error', code: err.code, elapsedMs: Date.now() - started });
      return res.status(STATUS_BY_CODE[err.code] ?? 500).json(errorBody(err));
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` });
  });

  // Error handler: JSON parse errors, oversized bodies, and unexpected failures.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ code: 'SOURCE_TOO_LARGE', message: 'Request body too large' });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'Request body is not valid JSON' });
    }
    log({ event: 'error', message: err.message, stack: err.stack });
    return res.status(500).json({ code: 'INTERNAL', message: 'Internal server error' });
  });

  return app;
}
