/**
 * Prompt + schema for the finding text (headline + explanation). The numbers come from the math
 * (backend). The model only puts them into words. explain.ts checks every number in the reply.
 */
export const EXPLAIN_SYSTEM_PROMPT = `You write the text for one finding in a tool that explains why a software release was late.

You get the finding's facts and the evidence comments. Write:
- headline: one plain sentence, under 30 words, starting with "Day <day>:". Say what happened and who
  or what waited, using names and short quotes from the evidence.
- explanation: one or two plain sentences on why it mattered (for example the answer went somewhere the
  team did not look, or it caused rework). If redHerring is true, say it looked serious but did not
  move the release date.

Rules:
- Use ONLY numbers that appear in the facts or evidence. Never compute, round, add or guess a number.
- Do not invent people, tickets, pages or events.
- Simple, everyday English. No dashes as punctuation. No markdown.`;

export interface ExplainPromptInput {
  facts: Record<string, string | number | boolean | string[]>;
  evidence: Array<{ label: string; text?: string }>;
}

export function buildExplainUserMessage(input: ExplainPromptInput): string {
  return `Write the headline and explanation for this finding.\n\n\`\`\`json\n${JSON.stringify(input, null, 2)}\n\`\`\``;
}

export const EXPLAIN_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'explanation'],
  properties: {
    headline: { type: 'string' },
    explanation: { type: 'string' },
  },
};
