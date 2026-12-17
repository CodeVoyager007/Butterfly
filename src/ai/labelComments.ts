/**
 * labelComments: TimelineEvent comments in, CommentLabel[] out.
 *
 *  1. Label comments in batches (~20) with the LLM, each with where it was posted and the 2 previous
 *     comments in the same issue/page. Invalid JSON: retry once, then label = chat, score 0.
 *  2. matchAnswers: for each question, find the comment that answered it (answeredByEventId, answeredAt).
 *  3. decisionUndocumented (data rule, no LLM): a decision is undocumented when no related Confluence
 *     page got a new version within DOC_WINDOW_DAYS after it. Related pages = pages linked from the
 *     decision's issue, the decision's own page, and the page of the question it answered.
 *     If there is no related page at all, the field is left undefined (nothing to compare with).
 *
 * src/ai never calls Jira/Confluence. The backend passes the Timeline (or the same shape) in.
 */
import type { CommentLabel, TimelineEvent } from '../shared/types';
import {
  byTime,
  clip,
  describeLocation,
  findIssueKeys,
  isComment,
  issueIndex,
  threadKey,
  type CommentEvent,
  type LabelingSource,
} from './context';
import type { LlmClient } from './llm/types';
import { matchAnswers, type MatchOptions } from './matchAnswers';
import {
  LABEL_SYSTEM_PROMPT,
  buildLabelUserMessage,
  labelOutputSchema,
  parseLabelOutput,
  type LabelPromptComment,
  type RawLabel,
} from './prompts/labelComments';

export interface LabelOptions extends MatchOptions {
  batchSize?: number;
  /** Watch mode: label only these comment ids (older comments are still used as context). */
  onlyEventIds?: Set<string>;
  docWindowDays?: number;
  log?: (msg: string) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const DOC_WINDOW_DAYS = 3;

export async function labelComments(
  source: LabelingSource,
  llm: LlmClient,
  opts: LabelOptions = {},
): Promise<CommentLabel[]> {
  const log = opts.log ?? (() => {});
  const batchSize = opts.batchSize ?? 20;
  const issues = issueIndex(source);
  const comments = source.events.filter(isComment).sort(byTime);
  const targets = opts.onlyEventIds
    ? comments.filter((c) => opts.onlyEventIds!.has(c.id))
    : comments;

  // Previous comments per thread, for context.
  const previousOf = new Map<string, Array<{ author: string; text: string }>>();
  const seen = new Map<string, CommentEvent[]>();
  for (const c of comments) {
    const key = threadKey(c);
    const list = seen.get(key) ?? [];
    previousOf.set(
      c.id,
      list.slice(-2).map((p) => ({ author: p.author.displayName, text: clip(p.text, 300) })),
    );
    list.push(c);
    seen.set(key, list);
  }

  const raw = new Map<string, RawLabel>();
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const ids = batch.map((c) => c.id);
    const promptComments: LabelPromptComment[] = batch.map((c) => ({
      eventId: c.id,
      postedOn: describeLocation(c, issues),
      author: c.author.displayName,
      time: c.time,
      text: clip(c.text),
      previous: previousOf.get(c.id) ?? [],
    }));
    const request = {
      name: 'label_comments',
      system: LABEL_SYSTEM_PROMPT,
      user: buildLabelUserMessage(promptComments),
      schema: labelOutputSchema(ids),
      maxTokens: 8000,
    };
    let got: RawLabel[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        got = parseLabelOutput(await llm.completeJson(request), ids);
        if (got.length === ids.length) break;
        log(
          `labelComments: batch ${i / batchSize + 1} returned ${got.length}/${ids.length} labels (attempt ${attempt})`,
        );
      } catch (err) {
        log(
          `labelComments: batch ${i / batchSize + 1} attempt ${attempt} failed: ${(err as Error).message}`,
        );
      }
    }
    for (const r of got) if (!raw.has(r.eventId)) raw.set(r.eventId, r);
  }

  let labels: CommentLabel[] = targets.map((c) => {
    const r = raw.get(c.id);
    if (!r) return { eventId: c.id, label: 'chat', score: 0, reason: 'LLM failed, default label' };
    const keys = new Set(
      [...r.mentionsIssueKeys, ...findIssueKeys(c.text)].filter((k) =>
        /^[A-Z][A-Z0-9]+-\d+$/.test(k),
      ),
    );
    if (c.issueKey) keys.delete(c.issueKey);
    const label: CommentLabel = { eventId: c.id, label: r.label, score: r.score, reason: r.reason };
    if (keys.size > 0) label.mentionsIssueKeys = [...keys];
    return label;
  });

  labels = await matchAnswers(labels, comments, source, llm, opts);
  return markUndocumentedDecisions(labels, source, opts.docWindowDays ?? DOC_WINDOW_DAYS);
}

export function markUndocumentedDecisions(
  labels: CommentLabel[],
  source: LabelingSource,
  windowDays = DOC_WINDOW_DAYS,
): CommentLabel[] {
  const issues = issueIndex(source);
  const byId = new Map(source.events.map((e) => [e.id, e]));
  const pageEdits = source.events.filter((e) => e.type === 'page_edit' && e.pageId);
  // decision eventId -> page of the question it answered
  const answeredQuestionPage = new Map<string, string>();
  for (const l of labels) {
    const q = byId.get(l.eventId);
    if (l.label === 'question' && l.answeredByEventId && q?.pageId)
      answeredQuestionPage.set(l.answeredByEventId, q.pageId);
  }

  return labels.map((l) => {
    if (l.label !== 'decision') return l;
    const e = byId.get(l.eventId);
    if (!e) return l;
    const pages = new Set<string>();
    if (e.pageId) pages.add(e.pageId);
    if (e.issueKey) for (const p of issues.get(e.issueKey)?.linkedPageIds ?? []) pages.add(p);
    const qPage = answeredQuestionPage.get(l.eventId);
    if (qPage) pages.add(qPage);
    if (pages.size === 0) return l;
    const t = Date.parse(e.time);
    const documented = pageEdits.some((p: TimelineEvent) => {
      const pt = Date.parse(p.time);
      return pages.has(p.pageId!) && pt >= t && pt - t <= windowDays * DAY_MS;
    });
    return { ...l, decisionUndocumented: !documented };
  });
}
