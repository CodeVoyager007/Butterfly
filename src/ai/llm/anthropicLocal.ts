/**
 * Laptop backend for prompt testing before the Forge demo site works.
 * NOT used inside Forge. Do not import this from src/index.ts or any Forge function.
 *
 * Credentials: the SDK reads ANTHROPIC_API_KEY from the environment (or an `ant auth login`
 * profile). Never put a key in code. Put it in .env (gitignored); `npm run ai:test` loads it.
 *
 * Model: LOCAL_LLM_MODEL env var, default claude-opus-5-5. To match Forge more closely, set it
 * to the model Forge LLM gives you (see `list()` in forgeLlm.ts).
 */
import Anthropic from '@anthropic-ai/sdk';
import { LlmError, parseJsonFromText, type JsonRequest, type LlmClient } from './types';

export function anthropicLocalClient(): LlmClient {
  const client = new Anthropic();
  const model = process.env.LOCAL_LLM_MODEL || 'claude-opus-5-5';
  return {
    name: `anthropic:${model}`,
    async completeJson(req: JsonRequest): Promise<unknown> {
      let response;
      try {
        response = await client.beta.messages.create({
          model,
          max_tokens: req.maxTokens ?? 16000,
          // If a safety check declines the request, the API retries on a fallback model.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: req.system,
          messages: [{ role: 'user', content: req.user }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: req.schema } },
        });
      } catch (err) {
        if (err instanceof Anthropic.AuthenticationError) {
          throw new LlmError(
            'API key missing or wrong. Put ANTHROPIC_API_KEY in .env (npm run ai:test reads it)',
            err,
          );
        }
        if (err instanceof Anthropic.RateLimitError)
          throw new LlmError('Rate limited, try again in a minute', err);
        if (err instanceof Anthropic.APIError)
          throw new LlmError(`API error ${err.status}: ${err.message}`, err);
        throw new LlmError('LLM call failed', err);
      }
      if (response.stop_reason === 'refusal') throw new LlmError('Model declined the request');
      if (response.stop_reason === 'max_tokens')
        throw new LlmError('Reply was cut off (max_tokens)');
      const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      return parseJsonFromText(text);
    },
  };
}
