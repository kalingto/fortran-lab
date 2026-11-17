// Local AI provider: Ollama (https://ollama.com) chat API, no cloud account needed.
import { SYSTEM_PROMPT, userPrompt, extractPython, ProviderError } from './llm.js';

/**
 * @param {{ url?: string, model: string, timeoutMs?: number, fetchImpl?: typeof fetch }} opts
 */
export function createOllamaProvider({ url = 'http://127.0.0.1:11434', model, timeoutMs = 180000, fetchImpl = fetch }) {
  const base = url.replace(/\/+$/, '');
  return {
    name: 'ollama',
    kind: 'ai',
    label: `Ollama (${model}, local)`,

    async available() {
      try {
        const res = await fetchImpl(`${base}/api/tags`, { signal: AbortSignal.timeout(2000) });
        if (!res.ok) return { ok: false, reason: `Ollama answered HTTP ${res.status}` };
        const { models = [] } = await res.json();
        const names = models.map((m) => m.name);
        if (!names.some((n) => n === model || n === `${model}:latest`)) {
          return { ok: false, reason: `model ${model} is not pulled (run "ollama pull ${model}")` };
        }
        return { ok: true };
      } catch {
        return { ok: false, reason: `Ollama is not reachable at ${base}` };
      }
    },

    async convert({ source, form }) {
      let res;
      try {
        res = await fetchImpl(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            stream: false,
            options: { temperature: 0, num_ctx: 16384 },
            messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userPrompt(source, form) }],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        throw new ProviderError(e.name === 'TimeoutError' ? 'PROVIDER_ERROR' : 'PROVIDER_UNAVAILABLE', e.name === 'TimeoutError' ? `Ollama did not answer within ${timeoutMs / 1000} s` : 'Ollama is not reachable');
      }
      if (!res.ok) throw new ProviderError('PROVIDER_ERROR', `Ollama answered HTTP ${res.status}`);
      const body = await res.json().catch(() => null);
      const python = extractPython(body?.message?.content);
      if (!python) throw new ProviderError('INVALID_OUTPUT', 'Ollama returned no code');
      return { python, warnings: [] };
    },
  };
}
