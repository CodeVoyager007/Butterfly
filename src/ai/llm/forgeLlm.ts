/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Forge LLM backend. Only works inside a deployed / tunnelled Forge function.
 *
 * Forge LLM has no "JSON mode", so we pass the schema as a function tool and ask the model to call it.
 * We use tool_choice "auto" (not a forced tool) because the newest Claude models reject forced tool
 * choice. If the model answers in text instead, we parse JSON from the text.
 *
 * Model: set env var FORGE_LLM_MODEL (`forge variables set FORGE_LLM_MODEL <id>`), otherwise we
 * pick the first active model from list(), preferring sonnet, then haiku, then anything active.
 * Check the manifest LLM module against the Forge docs (architecture.md §2, gate G0).
 */
import { LlmError, parseJsonFromText, type JsonRequest, type LlmClient } from './types';

let cachedModel: string | undefined;

async function forgeLlm() {
  return import('@forge/llm');
}

async function pickModel(): Promise<string> {
  if (process.env.FORGE_LLM_MODEL) return process.env.FORGE_LLM_MODEL;
  if (cachedModel) return cachedModel;
  const { list } = await forgeLlm();
  const { models } = await list();
  const active = models.filter((m) => m.status === 'active');
  const byClass = (c: string) => active.find((m) => m.class === c);
  const chosen = byClass('sonnet') ?? byClass('haiku') ?? active[0];
  if (!chosen) throw new LlmError('Forge LLM returned no active models');
  cachedModel = chosen.model;
  return cachedModel;
}

export function forgeLlmClient(): LlmClient {
  return {
    name: 'forge-llm',
    async completeJson(req: JsonRequest): Promise<unknown> {
      const model = await pickModel();
      const { chat } = await forgeLlm();
      let response;
      try {
        response = await chat({
          model,
          max_completion_tokens: req.maxTokens ?? 4000,
          messages: [
            {
              role: 'system',
              content: `${req.system}\n\nAnswer only by calling the ${req.name} tool, exactly once.`,
            },
            { role: 'user', content: req.user },
          ],
          tools: [
            {
              type: 'function',
              function: {
                name: req.name,
                description: 'Return the result. Always call this exactly once.',
                parameters: req.schema,
              },
            },
          ],
          tool_choice: 'auto',
        });
      } catch (err) {
        throw new LlmError(`Forge LLM call failed (${model})`, err);
      }
      const message = response.choices?.[0]?.message as any;
      // Accept the tool call even if the name differs slightly (one tool only).
      const calls: any[] = message?.tool_calls ?? [];
      const call = calls.find((c) => c?.function?.name === req.name) ?? calls[0];
      if (call) {
        const args = call.function?.arguments ?? call.arguments ?? call.input;
        return typeof args === 'string' ? parseJsonFromText(args) : args;
      }
      const content = message?.content;
      const parts: any[] = typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []);
      // Some replies put the tool call inside content as a tool_use part.
      const toolPart = parts.find((p) => p?.type === 'tool_use' || p?.type === 'tool_call');
      if (toolPart) {
        const args = toolPart.input ?? toolPart.arguments ?? toolPart.function?.arguments;
        return typeof args === 'string' ? parseJsonFromText(args) : args;
      }
      const text = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
      try {
        return parseJsonFromText(text);
      } catch (err) {
        const raw = JSON.stringify(response?.choices?.[0] ?? response).slice(0, 600);
        throw new LlmError(`Reply was not JSON (model ${model}). Raw: ${raw}`, err);
      }
    },
  };
}
