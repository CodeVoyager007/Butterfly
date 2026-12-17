/**
 * For each question label, find the later comment that answered it.
 * Candidates (pure data): later comments on the same issue/page, replies to it, comments on issues
 * linked to the question's page (and the reverse), and comments that mention the question's issue key.
 * The LLM then picks the first real answer from those candidates, or none.
 */
import type { CommentLabel } from '../shared/types';
import {
  clip,
  describeLocation,
  findIssueKeys,
  issueIndex,
  threadKey,
  type CommentEvent,
  type LabelingSource,
} from './context';
import type { LlmClient } from './llm/types';
import {
  MATCH_SYSTEM_PROMPT,
  buildMatchUserMessage,
  matchOutputSchema,
  parseMatchOutput,
} from './prompts/matchAnswer';

export interface MatchOptions {
  /** Only look this many days after the question. */
  maxDaysAfter?: number;
  maxCandidates?: number;
  log?: (msg: string) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function answerCandidates(
  question: CommentEvent,
  comments: CommentEvent[],
  source: LabelingSource,
  opts: MatchOptions = {},
): CommentEvent[] {
  const maxDays = opts.maxDaysAfter ?? 21;
  const max = opts.maxCandidates ?? 15;
  const issues = issueIndex(source);
  const qTime = Date.parse(question.time);
  const qThread = threadKey(question);
  const qIssue = question.issueKey;
  const qPage = question.pageId;
  const qIssuePages = qIssue ? (issues.get(qIssue)?.linkedPageIds ?? []) : [];

  const related = (c: CommentEvent): boolean => {
    if (threadKey(c) === qThread) return true;
    if (c.replyToEventId === question.id) return true;
    if (qPage && c.issueKey && (issues.get(c.issueKey)?.linkedPageIds ?? []).includes(qPage))
      return true;
    if (qIssue && c.pageId && qIssuePages.includes(c.pageId)) return true;
    if (qIssue && findIssueKeys(c.text).includes(qIssue)) return true;
    return false;
  };

  return comments
    .filter((c) => c.id !== question.id)
    .filter((c) => {
      const t = Date.parse(c.time);
      return t > qTime && t - qTime <= maxDays * DAY_MS;
    })
    .filter(related)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(0, max);
}

export async function matchAnswers(
  labels: CommentLabel[],
  comments: CommentEvent[],
  source: LabelingSource,
  llm: LlmClient,
  opts: MatchOptions = {},
): Promise<CommentLabel[]> {
  const log = opts.log ?? (() => {});
  const issues = issueIndex(source);
  const byId = new Map(comments.map((c) => [c.id, c]));
  const out: CommentLabel[] = [];

  for (const label of labels) {
    if (label.label !== 'question') {
      out.push(label);
      continue;
    }
    const q = byId.get(label.eventId);
    if (!q) {
      out.push(label);
      continue;
    }
    const candidates = answerCandidates(q, comments, source, opts);
    if (candidates.length === 0) {
      out.push(label);
      continue;
    }
    const ids = candidates.map((c) => c.id);
    const toPrompt = (c: CommentEvent) => ({
      eventId: c.id,
      postedOn: describeLocation(c, issues),
      author: c.author.displayName,
      time: c.time,
      text: clip(c.text),
    });
    const request = {
      name: 'match_answer',
      system: MATCH_SYSTEM_PROMPT,
      user: buildMatchUserMessage({ question: toPrompt(q), candidates: candidates.map(toPrompt) }),
      schema: matchOutputSchema(ids),
      maxTokens: 1000,
    };

    let match: ReturnType<typeof parseMatchOutput> | undefined;
    for (let attempt = 1; attempt <= 2 && !match; attempt++) {
      try {
        match = parseMatchOutput(await llm.completeJson(request), ids);
      } catch (err) {
        log(`matchAnswers: attempt ${attempt} failed for ${q.id}: ${(err as Error).message}`);
      }
    }
    if (match?.answeredByEventId) {
      const answer = byId.get(match.answeredByEventId)!;
      out.push({ ...label, answeredByEventId: answer.id, answeredAt: answer.time });
    } else {
      out.push(label);
    }
  }
  return out;
}
