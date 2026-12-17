/**
 * One small interface for every LLM call in src/ai.
 *
 * - Inside Forge: forgeLlm.ts (uses @forge/llm).
 * - On a laptop:  anthropicLocal.ts (uses @anthropic-ai/sdk, key from env). Never imported by Forge code.
 * - In tests:     mockLlm.ts (no network).
 *
 * Every call asks for JSON that matches a JSON schema. The caller still validates the result,
 * because not every backend can force the schema.
 */
export interface JsonRequest {
  /** Short name for logs and for the tool name in Forge LLM, e.g. "label_comments". */
  name: string;
  system: string;
  user: string;
  /** JSON schema (draft 2020-12 subset: object, array, string, number, boolean, enum). */
  schema: Record<string, unknown>;
  maxTokens?: number;
}

export interface LlmClient {
  /** Human-readable name for reports, e.g. "forge-llm:claude-..." or "mock:keywords". */
  readonly name: string;
  completeJson(req: JsonRequest): Promise<unknown>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

/** Pull the first JSON object out of a text reply (for backends that answer in plain text). */
export function parseJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      // fall through
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1));
  }
  throw new LlmError('Reply was not JSON');
}
