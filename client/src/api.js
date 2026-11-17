// Small client for the lab API. Every failure becomes an ApiError with a stable `code`.

export class ApiError extends Error {
  constructor(code, message, body = {}, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    throw new ApiError('SERVER_UNREACHABLE', 'Cannot reach the lab server. Is "npm run dev" running?');
  }
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON body */ }
  if (!res.ok) {
    if (!body?.code && (res.status === 502 || res.status === 504 || res.status === 500)) {
      throw new ApiError('SERVER_UNREACHABLE', 'The lab server is not responding. Is it running on port 3001?', {}, res.status);
    }
    throw new ApiError(body?.code ?? 'HTTP_ERROR', body?.message ?? `HTTP ${res.status}`, body ?? {}, res.status);
  }
  return body;
}

export const api = {
  health: () => request('/api/health').catch((e) => (e.status === 503 ? e.body : Promise.reject(e))),
  presets: () => request('/api/presets'),
  preset: (id) => request(`/api/presets/${encodeURIComponent(id)}`),
  convertProviders: () => request('/api/convert/providers'),
  convert: (source, form, provider) => request('/api/convert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, form, ...(provider ? { provider } : {}) }),
  }),
  run: (source, form, signal) => request('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, form }),
    signal,
  }),
};
