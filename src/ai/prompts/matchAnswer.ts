/**
 * Prompt + schema for answer matching: given one question and later candidate comments, pick the
 * FIRST comment that answers it, or "none". The enum in the schema means the model can only return
 * a real eventId from the candidates.
 */
export const MATCH_SYSTEM_PROMPT = `You match a question from a software team's Jira or Confluence comments to the comment that answered it.

You get one question and a list of later comments, oldest first. Pick the FIRST later comment that answers it.
A comment answers the question when it gives the information or decision that was asked for, or, for a
request to a person ("can you review this?"), when that person accepts or replies to the request.
The answer can be on a different issue or page than the question.

These do NOT answer it: a comment that repeats or nudges the question, a comment saying work is waiting
on it, a comment that only mentions the topic, or a comment that comes after the real answer.

If no comment answers it, return "none".
score: confidence from 0 to 1. reason: one short sentence.`;

export interface MatchPromptInput {
  question: { eventId: string; postedOn: string; author: string; time: string; text: string };
  candidates: Array<{
    eventId: string;
    postedOn: string;
    author: string;
    time: string;
    text: string;
  }>;
}

export function buildMatchUserMessage(input: MatchPromptInput): string {
  return `Which comment first answered this question?\n\n\`\`\`json\n${JSON.stringify(input, null, 2)}\n\`\`\``;
}

export const NO_ANSWER = 'none';

export function matchOutputSchema(candidateIds: string[]): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['answeredByEventId', 'score', 'reason'],
    properties: {
      answeredByEventId: { type: 'string', enum: [...candidateIds, NO_ANSWER] },
      score: { type: 'number', description: 'Confidence from 0 to 1' },
      reason: { type: 'string' },
    },
  };
}

export function parseMatchOutput(
  raw: unknown,
  candidateIds: string[],
): { answeredByEventId?: string; score: number; reason: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = typeof r.answeredByEventId === 'string' ? r.answeredByEventId : NO_ANSWER;
  if (id !== NO_ANSWER && !candidateIds.includes(id))
    throw new Error(`unknown answeredByEventId ${id}`);
  const score =
    typeof r.score === 'number' && Number.isFinite(r.score)
      ? Math.min(1, Math.max(0, r.score))
      : 0.5;
  return {
    answeredByEventId: id === NO_ANSWER ? undefined : id,
    score,
    reason: typeof r.reason === 'string' ? r.reason.slice(0, 300) : '',
  };
}
