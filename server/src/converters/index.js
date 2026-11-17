// Converter service: providers, the "auto" policy, caching and the preset fast path (R5.2, R5.9).
import { createHash } from 'node:crypto';
import { convertFortran, ConvertError } from './fortran/index.js';
import { ProviderError } from './providers/llm.js';

export class ConversionError extends Error {
  /**
   * @param {string} code stable error code
   * @param {string} message
   * @param {object} [details] extra public fields (line, construct, retryAfterSec)
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConversionError';
    this.code = code;
    this.details = details;
  }
}

export const MAX_SOURCE_BYTES = 64 * 1024;

/** The deterministic, offline converter from task 7. */
export function createRulesProvider() {
  return {
    name: 'rules',
    kind: 'rules',
    label: 'Built-in rules (offline, deterministic)',
    async available() { return { ok: true }; },
    async convert({ source, form }) { return convertFortran(source, form); },
  };
}

/**
 * @param {{
 *   providers: object[],          // rules first, then optional AI providers
 *   defaultProvider?: string,     // 'auto' | provider name
 *   validate?: (code: string) => Promise<{ ok: boolean, reason?: string, unavailable?: boolean }>,
 *   cacheSize?: number,
 *   log?: (entry: object) => void,
 * }} opts
 */
export function createConverterService({ providers, defaultProvider = 'auto', validate, cacheSize = 200, log = () => {} }) {
  const byName = new Map(providers.map((p) => [p.name, p]));
  if (!byName.has('rules')) throw new Error('the rules provider is required');
  const aiProviders = providers.filter((p) => p.kind === 'ai');
  const cache = new Map(); // insertion order = LRU order

  const key = (provider, form, source) => `${provider}|${form}|${createHash('sha256').update(source).digest('hex')}`;
  const remember = (k, value) => {
    cache.delete(k);
    cache.set(k, value);
    while (cache.size > cacheSize) cache.delete(cache.keys().next().value);
  };
  const recall = (k) => {
    const v = cache.get(k);
    if (v) { cache.delete(k); cache.set(k, v); }
    return v;
  };

  async function list() {
    return Promise.all(providers.map(async (p) => {
      const a = await p.available();
      return { name: p.name, kind: p.kind, label: p.label, available: a.ok, ...(a.ok ? {} : { reason: a.reason }) };
    }));
  }

  async function runAi(p, input, allowAi) {
    const a = await p.available();
    if (!a.ok) throw new ConversionError('PROVIDER_UNAVAILABLE', `${p.label}: ${a.reason}`);
    const gate = allowAi?.() ?? { allowed: true };
    if (!gate.allowed) throw new ConversionError('RATE_LIMITED', `AI conversions are limited; try again in ${gate.retryAfterSec} s`, { retryAfterSec: gate.retryAfterSec });
    const started = Date.now();
    let out;
    try {
      out = await p.convert(input);
    } catch (e) {
      if (e instanceof ProviderError) throw new ConversionError(e.code, e.message);
      throw e;
    }
    if (!validate) throw new ConversionError('VALIDATOR_UNAVAILABLE', 'AI output cannot be checked, so it is not returned');
    const v = await validate(out.python);
    if (v.unavailable) throw new ConversionError('VALIDATOR_UNAVAILABLE', v.reason);
    if (!v.ok) throw new ConversionError('INVALID_OUTPUT', `${p.label} produced code that was rejected: ${v.reason}`);
    log({ event: 'convert_ai', provider: p.name, ms: Date.now() - started });
    return {
      python: out.python,
      provider: p.name,
      warnings: [`Converted by ${p.label}, an AI model. Compare its output with Fortran before trusting it.`, ...out.warnings],
    };
  }

  /**
   * @param {{ source: string, form: 'free'|'fixed', provider?: string, allowAi?: () => { allowed: boolean, retryAfterSec?: number } }} req
   */
  async function convert({ source, form = 'free', provider = defaultProvider, allowAi }) {
    if (typeof source !== 'string' || !source.trim()) throw new ConversionError('BAD_REQUEST', 'source must be a non-empty string');
    if (Buffer.byteLength(source, 'utf8') > MAX_SOURCE_BYTES) throw new ConversionError('SOURCE_TOO_LARGE', `source exceeds ${MAX_SOURCE_BYTES} bytes`);
    if (form !== 'free' && form !== 'fixed') throw new ConversionError('BAD_REQUEST', 'form must be "free" or "fixed"');
    if (provider !== 'auto' && !byName.has(provider)) throw new ConversionError('UNKNOWN_PROVIDER', `unknown provider "${provider}"; use one of auto, ${[...byName.keys()].join(', ')}`);

    const k = key(provider, form, source);
    const hit = recall(k);
    if (hit) return { ...hit, cached: true };

    let result;
    if (provider === 'rules' || provider === 'auto') {
      try {
        const r = convertFortran(source, form);
        result = { python: r.python, provider: 'rules', warnings: r.warnings };
      } catch (e) {
        if (!(e instanceof ConvertError)) throw e;
        const unsupported = e.code === 'UNSUPPORTED_CONSTRUCT';
        const fallback = provider === 'auto' && unsupported ? await firstAvailableAi() : null;
        if (!fallback) {
          const hint = provider === 'auto' && unsupported && aiProviders.length ? ' No AI provider is available to try instead.' : '';
          throw new ConversionError(e.code, `${e.message}${hint}`, { line: e.line, construct: e.construct });
        }
        result = await runAi(fallback, { source, form }, allowAi);
        result.warnings.unshift(`The built-in converter does not support ${e.construct ?? 'a construct'} (line ${e.line}), so ${fallback.label} was used.`);
      }
    } else {
      result = await runAi(byName.get(provider), { source, form }, allowAi);
    }
    remember(k, result);
    return { ...result, cached: false };
  }

  async function firstAvailableAi() {
    for (const p of aiProviders) if ((await p.available()).ok) return p;
    return null;
  }

  /** Preset fast path: convert the presets once at startup so the Resurrect button answers instantly. */
  async function warm(presets) {
    for (const p of presets) {
      for (const prov of ['rules', 'auto']) {
        try { await convert({ source: p.source, form: p.form, provider: prov }); } catch (e) { log({ event: 'warm_failed', preset: p.id, code: e.code }); }
      }
    }
  }

  return { list, convert, warm, defaultProvider, cacheSize: () => cache.size };
}
