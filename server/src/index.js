// Starts the API server.
//   PORT=3001 HOST=127.0.0.1 node server/src/index.js
import { createApp } from './app.js';
import { createRunner } from './runner.js';
import { loadPresets } from './presets.js';
import { createConverterService, createRulesProvider } from './converters/index.js';
import { createOllamaProvider } from './converters/providers/ollama.js';
import { createBedrockProvider } from './converters/providers/bedrock.js';
import { createPythonValidator } from './converters/validatePython.js';

// Settings come from the environment (.env, docker compose). Empty values count as unset,
// because compose passes unset optional variables as empty strings.
const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== '').map(([k, v]) => [k, v.trim()]));
function positiveNumber(name, fallback) {
  if (env[name] === undefined) return fallback;
  const n = Number(env[name]);
  if (!(Number.isFinite(n) && n > 0)) {
    console.error(`Invalid ${name}=${JSON.stringify(env[name])}: must be a positive number`);
    process.exit(2);
  }
  return n;
}
const port = positiveNumber('PORT', 3001);
const host = env.HOST ?? '127.0.0.1'; // local only by default
const trustProxy = env.TRUST_PROXY === undefined ? false
  : /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY;

const runner = createRunner({
  ...(env.SANDBOX_IMAGE && { image: env.SANDBOX_IMAGE }),
  ...(env.RUN_TIMEOUT_MS && { timeoutMs: positiveNumber('RUN_TIMEOUT_MS') }),
  ...(env.MAX_CONCURRENT_RUNS && { maxConcurrent: positiveNumber('MAX_CONCURRENT_RUNS') }),
});
const presets = await loadPresets();
const log = (entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));

// Converter providers: rules always; AI providers only when configured (R5.2, R5.8)
const providers = [createRulesProvider()];
if (env.OLLAMA_MODEL) providers.push(createOllamaProvider({ url: env.OLLAMA_URL, model: env.OLLAMA_MODEL }));
if (env.BEDROCK_MODEL_ID) providers.push(createBedrockProvider({ modelId: env.BEDROCK_MODEL_ID, region: env.AWS_REGION ?? env.AWS_DEFAULT_REGION }));
const converter = createConverterService({
  providers,
  defaultProvider: env.CONVERTER_PROVIDER ?? 'auto',
  validate: createPythonValidator({ image: env.PYTHON_IMAGE }),
  log,
});
const aiPerHour = positiveNumber('AI_CONVERSIONS_PER_HOUR', 10);
const runsPerMinute = positiveNumber('RUNS_PER_MINUTE', 30);

const app = createApp({
  runner,
  presets,
  converter,
  clientDir: env.CLIENT_DIR ?? null,
  aiRate: { capacity: aiPerHour, refillPerSec: aiPerHour / 3600 },
  trustProxy,
  rate: { capacity: runsPerMinute, refillPerSec: runsPerMinute / 60 },
  log,
});
converter.warm(presets).then(() => log({ event: 'converter_ready', providers: providers.map((p) => p.name), cached: converter.cacheSize() }));

const server = app.listen(port, host, async () => {
  console.log(`fortran-lab API listening on http://${host}:${port}`);
  const h = await runner.checkHealth();
  if (!(h.docker && h.image)) console.warn(`Warning: ${h.message}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 15_000).unref(); // let running sandboxes finish
  });
}
