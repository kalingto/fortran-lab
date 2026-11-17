// Starts the API server.
//   PORT=3001 HOST=127.0.0.1 node server/src/index.js
import { createApp } from './app.js';
import { createRunner } from './runner.js';
import { loadPresets } from './presets.js';
import { createConverterService, createRulesProvider } from './converters/index.js';
import { createOllamaProvider } from './converters/providers/ollama.js';
import { createBedrockProvider } from './converters/providers/bedrock.js';
import { createPythonValidator } from './converters/validatePython.js';

const env = process.env;
const port = Number(env.PORT ?? 3001);
const host = env.HOST ?? '127.0.0.1'; // local only by default
const trustProxy = env.TRUST_PROXY === undefined ? false
  : /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY;

const runner = createRunner({
  ...(env.SANDBOX_IMAGE && { image: env.SANDBOX_IMAGE }),
  ...(env.RUN_TIMEOUT_MS && { timeoutMs: Number(env.RUN_TIMEOUT_MS) }),
  ...(env.MAX_CONCURRENT_RUNS && { maxConcurrent: Number(env.MAX_CONCURRENT_RUNS) }),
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
const aiPerHour = Number(env.AI_CONVERSIONS_PER_HOUR ?? 10);

const app = createApp({
  runner,
  presets,
  converter,
  aiRate: { capacity: aiPerHour, refillPerSec: aiPerHour / 3600 },
  trustProxy,
  rate: { capacity: Number(env.RUNS_PER_MINUTE ?? 30), refillPerSec: Number(env.RUNS_PER_MINUTE ?? 30) / 60 },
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
