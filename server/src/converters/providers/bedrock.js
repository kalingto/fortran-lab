// Cloud AI provider: Amazon Bedrock Converse API (R5.8). Optional; costs money per call.
// Credentials come from the AWS default chain (environment, ~/.aws profile, SSO); nothing is stored here.
import { SYSTEM_PROMPT, userPrompt, extractPython, ProviderError } from './llm.js';

/**
 * @param {{ modelId: string, region: string, timeoutMs?: number, clientFactory?: Function }} opts
 *   clientFactory(region) -> { send(command) } ; injected in tests
 */
export function createBedrockProvider({ modelId, region, timeoutMs = 120000, clientFactory }) {
  let sdk;
  let client;
  const load = async () => {
    if (client) return;
    if (clientFactory) { client = clientFactory(region); return; }
    sdk = await import('@aws-sdk/client-bedrock-runtime');
    client = new sdk.BedrockRuntimeClient({ region, requestHandler: { requestTimeout: timeoutMs } });
  };

  return {
    name: 'bedrock',
    kind: 'ai',
    label: `Amazon Bedrock (${modelId}, ${region})`,

    async available() {
      if (!modelId || !region) return { ok: false, reason: 'set BEDROCK_MODEL_ID and AWS_REGION' };
      return { ok: true };
    },

    async convert({ source, form }) {
      await load();
      const input = {
        modelId,
        system: [{ text: SYSTEM_PROMPT }],
        messages: [{ role: 'user', content: [{ text: userPrompt(source, form) }] }],
        inferenceConfig: { maxTokens: 8192, temperature: 0 },
      };
      let out;
      try {
        out = await client.send(sdk ? new sdk.ConverseCommand(input) : { input });
      } catch (e) {
        // Do not pass AWS error details (account IDs, ARNs) to the browser
        const known = { AccessDeniedException: 'access denied (check IAM permissions and model access)', ThrottlingException: 'throttled by Bedrock, try again later', ValidationException: 'Bedrock rejected the request (check BEDROCK_MODEL_ID)', ResourceNotFoundException: 'model not found in this region' };
        throw new ProviderError('PROVIDER_ERROR', `Bedrock: ${known[e.name] ?? 'the request failed'}`);
      }
      const text = (out?.output?.message?.content ?? []).map((c) => c.text ?? '').join('');
      const python = extractPython(text);
      if (!python) throw new ProviderError('INVALID_OUTPUT', 'Bedrock returned no code');
      const usage = out?.usage ? [`Bedrock used ${out.usage.inputTokens} input and ${out.usage.outputTokens} output tokens.`] : [];
      return { python, warnings: usage };
    },
  };
}
