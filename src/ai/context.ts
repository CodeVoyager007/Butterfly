/**
 * Helpers that turn timeline events into the small context the prompts need.
 * Pure functions, no LLM, no Jira calls.
 */
import type { IssueSnapshot, TimelineEvent } from '../shared/types';

export type CommentEvent = TimelineEvent & { type: 'comment' | 'page_comment'; text: string };

export interface LabelingSource {
  events: TimelineEvent[];
  initialIssues?: IssueSnapshot[];
}

export function isComment(e: TimelineEvent): e is CommentEvent {
  return (
    (e.type === 'comment' || e.type === 'page_comment') &&
    typeof e.text === 'string' &&
    e.text.trim() !== ''
  );
}

/** "PAY-8" for Jira comments, "page:PAGE_REFUNDS_SPEC" for Confluence comments. */
export function threadKey(e: TimelineEvent): string {
  return e.issueKey ? e.issueKey : `page:${e.pageId ?? 'unknown'}`;
}

export function byTime(a: TimelineEvent, b: TimelineEvent): number {
  return a.time < b.time ? -1 : a.time > b.time ? 1 : 0;
}

export function issueIndex(
  source: LabelingSource,
): Map<string, { summary?: string; linkedPageIds: string[] }> {
  const map = new Map<string, { summary?: string; linkedPageIds: string[] }>();
  for (const i of source.initialIssues ?? []) {
    map.set(i.issueKey, { summary: i.summary, linkedPageIds: i.linkedPageIds ?? [] });
  }
  // Issues created during the release: take the summary from the issue_created event text if present.
  for (const e of source.events) {
    if (e.type === 'issue_created' && e.issueKey && !map.has(e.issueKey)) {
      map.set(e.issueKey, { summary: e.text, linkedPageIds: [] });
    }
  }
  return map;
}

/** Where a comment was posted, in words, e.g. "Jira PAY-8 (Refund approval workflow)". */
export function describeLocation(e: TimelineEvent, issues: ReturnType<typeof issueIndex>): string {
  if (e.issueKey) {
    const summary = issues.get(e.issueKey)?.summary;
    return summary ? `Jira ${e.issueKey} (${summary})` : `Jira ${e.issueKey}`;
  }
  return `Confluence page "${e.pageTitle ?? e.pageId ?? 'unknown'}"`;
}

const ISSUE_KEY_RE = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;

export function findIssueKeys(text: string): string[] {
  return [...new Set(text.match(ISSUE_KEY_RE) ?? [])];
}

export function clip(text: string, max = 600): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
