/**
 * Prompt + JSON schema for comment labelling. Output maps 1:1 onto CommentLabel
 * (eventId, label, score, reason, mentionsIssueKeys). answeredByEventId / answeredAt come from
 * matchAnswers, decisionUndocumented from a data rule (see labelComments.ts).
 *
 * Keep the examples here DIFFERENT from comment-labels.expected.json, so the test set stays a fair test.
 */
import type { CommentLabelKind } from '../../shared/types';

export const LABEL_KINDS: CommentLabelKind[] = ['question', 'decision', 'blocker', 'chat'];

export const LABEL_SYSTEM_PROMPT = `You label comments from a software team's Jira issues and Confluence pages.
The labels feed a tool that finds what slowed a release down, so be precise.

Give every comment exactly one label:

question
  The comment asks another person for something and needs a reply before that person's input is known:
  information, a decision, a review, or a status update.
  Includes follow-up nudges ("any news on the pricing question?") and direct requests to a named person
  ("Sam, could you check the migration?").
  Not a question: a rhetorical question, or a question the author answers in the same comment.

decision
  The comment settles something others should now follow: answers a question with a rule or a yes/no,
  agrees an approach, sets scope, or confirms a requirement ("Yes, cap uploads at 10 MB", "We'll skip
  dark mode for this release", "Agreed, the token expires after an hour").

blocker
  The comment says work cannot go on or has stopped: waiting on an answer or another task, a person who
  is needed is away or unavailable, a bug that breaks a feature or puts the release at risk, or work
  reopened because something is wrong.

chat
  Everything else: progress updates, "done", "ready for review", "merged", thanks, short acknowledgements
  ("will do", "looking at it later today"), technical notes and fixes that do not stop anyone.

Tie-breaks:
- Reports being stuck AND points to a question asked somewhere else -> blocker.
- Asks a person directly for input, even if work is waiting on it -> question.
- Says the needed person is away/out/off until some date -> blocker, even if it promises to do it later.
- A plain acknowledgement or promise with no absence ("sure, tomorrow") -> chat.
- "Ready for review" or "done" announcements -> chat (review waits are measured from data, not comments).
- A reply that gives the answer someone asked for -> decision, if it states what will happen or a rule.

score: your confidence from 0 to 1. Use 0.9 or more only when the label is clear. Use below 0.6 when unsure.
reason: one short sentence, plain English, for debugging.
mentionsIssueKeys: Jira issue keys written in the comment text (like "ABC-12"), excluding the issue it was
posted on. Empty list if none. Never invent keys.

Use the "previous" comments only as context. Label only the comments in "comments".
Return one entry per comment, same eventId values, nothing else.`;

export interface LabelPromptComment {
  eventId: string;
  postedOn: string;
  author: string;
  time: string;
  text: string;
  /** Up to 2 earlier comments in the same issue/page, oldest first. */
  previous: Array<{ author: string; text: string }>;
}

export function buildLabelUserMessage(comments: LabelPromptComment[]): string {
  return `Label these comments.\n\n\`\`\`json\n${JSON.stringify({ comments }, null, 2)}\n\`\`\``;
}

export function labelOutputSchema(eventIds: string[]): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['labels'],
    properties: {
      labels: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['eventId', 'label', 'score', 'reason', 'mentionsIssueKeys'],
          properties: {
            eventId: { type: 'string', enum: eventIds },
            label: { type: 'string', enum: LABEL_KINDS },
            score: { type: 'number', description: 'Confidence from 0 to 1' },
            reason: { type: 'string' },
            mentionsIssueKeys: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  };
}

export interface RawLabel {
  eventId: string;
  label: CommentLabelKind;
  score: number;
  reason: string;
  mentionsIssueKeys: string[];
}

/** Validate the model output. Returns only well-formed entries for known ids. */
export function parseLabelOutput(raw: unknown, eventIds: string[]): RawLabel[] {
  const known = new Set(eventIds);
  const list = (raw as { labels?: unknown })?.labels;
  if (!Array.isArray(list)) throw new Error('labels is not an array');
  const out: RawLabel[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.eventId !== 'string' || !known.has(r.eventId)) continue;
    if (typeof r.label !== 'string' || !LABEL_KINDS.includes(r.label as CommentLabelKind)) continue;
    const score =
      typeof r.score === 'number' && Number.isFinite(r.score)
        ? Math.min(1, Math.max(0, r.score))
        : 0.5;
    out.push({
      eventId: r.eventId,
      label: r.label as CommentLabelKind,
      score,
      reason: typeof r.reason === 'string' ? r.reason.slice(0, 300) : '',
      mentionsIssueKeys: Array.isArray(r.mentionsIssueKeys)
        ? r.mentionsIssueKeys.filter((k): k is string => typeof k === 'string')
        : [],
    });
  }
  return out;
}
