// HTTP API for the lab (requirements R2, R8; design "API").
import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { RunnerError } from './runner.js';
import { createRateLimiter, rateLimitMiddleware } from './rateLimit.js';
import { createConverterService, createRulesProvider, ConversionError } from './converters/index.js';

/**
 * Content-Security-Policy for the page. Pyodide compiles WebAssembly ('wasm-unsafe-eval')
 * and fetches the NumPy wheel from its CDN; Monaco injects <style> elements.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** HTTP status for each stable error code. */
export const STATUS_BY_CODE = Object.freeze({
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  UNKNOWN_PROVIDER: 400,
  SOURCE_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  COMPILE_ERROR: 422,
  UNSUPPORTED_CONSTRUCT: 422, // the converter cannot translate this Fortran
  SYNTAX_ERROR: 422,
  INVALID_OUTPUT: 502, // an AI provider returned code that failed the checks
  PROVIDER_ERROR: 502,
  PROVIDER_UNAVAILABLE: 503,
  VALIDATOR_UNAVAILABLE: 503,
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
 *   converter?: ReturnType<typeof createConverterService>,
 *   convertRate?: { capacity: number, refillPerSec: number },
 *   aiRate?: { capacity: number, refillPerSec: number },
 *   trustProxy?: boolean | number | string,
 *   clientDir?: string,           // built client (client/dist) to serve in production
 *   log?: (entry: object) => void,
 * }} deps
 */
export function createApp({
  runner, presets, rate = { capacity: 30, refillPerSec: 0.5 },
  converter = createConverterService({ providers: [createRulesProvider()] }),
  convertRate = { capacity: 60, refillPerSec: 1 },
  aiRate = { capacity: 10, refillPerSec: 10 / 3600 },
  trustProxy = false, clientDir = null, log = () => {},
}) {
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
        stdout: result.stdout, // raw printout, so the browser can check byte-identical Python output (R5.6)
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

  // ---- Fortran -> Python (R5) --------------------------------------------
  app.get('/api/convert/providers', async (req, res) => {
    res.json({ default: converter.defaultProvider, providers: await converter.list() });
  });

  const convertLimiter = createRateLimiter(convertRate);
  const aiLimiter = createRateLimiter(aiRate); // R5.9: AI calls cost money or CPU
  app.post('/api/convert', rateLimitMiddleware(convertLimiter), async (req, res) => {
    if (!req.is('application/json')) {
      return res.status(415).json({ code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send JSON with Content-Type: application/json' });
    }
    const { source, form = 'free', provider } = req.body ?? {};
    if (provider !== undefined && (typeof provider !== 'string' || !/^[a-z]{1,20}$/.test(provider))) {
      return res.status(400).json({ code: 'UNKNOWN_PROVIDER', message: 'provider must be a short lowercase name' });
    }
    const started = Date.now();
    try {
      const out = await converter.convert({
        source, form, provider,
        allowAi: () => { const r = aiLimiter.take(req.ip ?? 'unknown'); return { allowed: r.allowed, retryAfterSec: r.retryAfterSec }; },
      });
      log({ event: 'convert', ip: req.ip, provider: out.provider, cached: out.cached, ms: Date.now() - started });
      return res.json(out);
    } catch (err) {
      if (!(err instanceof ConversionError)) throw err;
      log({ event: 'convert', ip: req.ip, status: 'error', code: err.code, ms: Date.now() - started });
      if (err.details.retryAfterSec) res.set('Retry-After', String(err.details.retryAfterSec));
      return res.status(STATUS_BY_CODE[err.code] ?? 500).json({ code: err.code, message: err.message, ...err.details });
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` });
  });

  // ---- The built page (production) --------------------------------------
  if (clientDir && existsSync(path.join(clientDir, 'index.html'))) {
    app.use(express.static(clientDir, {
      index: 'index.html',
      setHeaders(res, file) {
        const rel = path.relative(clientDir, file).split(path.sep).join('/');
        if (rel === 'index.html') {
          res.set({ 'Cache-Control': 'no-cache', 'Content-Security-Policy': CONTENT_SECURITY_POLICY });
        } else if (rel.startsWith('assets/pyodide/')) {
          res.set('Cache-Control', 'public, max-age=86400'); // not content-hashed
        } else if (rel.startsWith('assets/')) {
          res.set('Cache-Control', 'public, max-age=31536000, immutable'); // content-hashed by Vite
        }
      },
    }));
  }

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
