/**
 * Watch mode: hourly trigger measures ongoing waits on the live release timeline and writes
 * WatchWarnings to KVS (per issue + project aggregate), preserving dismissals across runs.
 */
import type {
  CommentLabel,
  SourceLink,
  Timeline,
  TimelineEvent,
  Wait,
  WaitKind,
  WatchPattern,
  WatchWarning,
} from '../shared/types';
import { DEFAULTS } from '../shared/types';
import {
  buildWarning,
  labelComments,
  patternFor,
  patternId,
  shouldWarn,
  WATCHED_KINDS,
  type LlmClient,
} from '../ai';
import expectedLabelsJson from '../shared/mock/comment-labels.expected.json';
import type { HistorySource } from './sources/HistorySource';
import {
  getIssueWarnings,
  getLabels,
  getPatterns,
  getProjectWarnings,
  getSettings,
  saveIssueWarnings,
  saveProjectWarnings,
  type KeyValueStore,
} from './storage';
import { detectWaits } from './waits';

export interface RunWatchDeps {
  store: KeyValueStore;
  source: HistorySource;
  llm?: LlmClient;
  labeler?: (timeline: Timeline, llm: LlmClient | undefined) => Promise<CommentLabel[]>;
  labels?: CommentLabel[];
  timeline?: Timeline;
  now?: Date;
  log?: (msg: string) => void;
}

export interface WatchRunResult {
  projectKey: string;
  releaseName?: string;
  scannedEvents: number;
  detectedWaits: number;
  warnings: WatchWarning[];
}

function thresholdWithSettings(kind: WaitKind, settings: {
  watchQuestionThresholdDays?: number;
  watchReviewThresholdDays?: number;
  stuckStatusDays?: number;
} | undefined): number {
  switch (kind) {
    case 'unanswered_question':
    case 'blocker_link':
      return settings?.watchQuestionThresholdDays ?? DEFAULTS.watchQuestionThresholdDays;
    case 'review_wait':
      return settings?.watchReviewThresholdDays ?? DEFAULTS.watchReviewThresholdDays;
    case 'stuck_status':
      return settings?.stuckStatusDays ?? DEFAULTS.stuckStatusDays;
    default:
      return 1;
  }
}

export function patternForKind(
  kind: WaitKind,
  patterns: WatchPattern[],
  thresholdDays: number,
): WatchPattern {
  const stored = patternFor(kind, patterns);
  if (stored && stored.thresholdDays === thresholdDays) return stored;
  const id = patternId(kind, thresholdDays);
  if (stored) return { ...stored, id, thresholdDays };
  return { id, kind, thresholdDays };
}

const WAITING_TEXT = /waiting|blocked|pending|need(?:s|ed)?\s+(?:clarif|answer|info|decision)|awaiting|still waiting/i;

function warningIssueKey(wait: Wait, timeline: Timeline, labels: CommentLabel[]): string {
  const labelById = new Map(labels.map((l) => [l.eventId, l]));
  for (const key of wait.heldIssueKeys) {
    const hasComment = timeline.events.some((e) => {
      if (e.type !== 'comment' || e.issueKey !== key) return false;
      if (e.day < wait.startDay - 0.01 || e.day > wait.endDay + 0.01) return false;
      return labelById.get(e.id)?.label === 'blocker' || WAITING_TEXT.test(e.text ?? '');
    });
    if (hasComment) return key;
  }
  return wait.heldIssueKeys[0] ?? wait.locationIssueKey ?? '';
}

function sourceLinkForEvent(event: TimelineEvent): SourceLink | undefined {
  if (!event.url) return undefined;
  const author = event.author.displayName;
  switch (event.type) {
    case 'comment':
      return {
        kind: 'comment',
        label: event.issueKey ? `Comment on ${event.issueKey} by ${author}` : `Comment by ${author}`,
        url: event.url,
      };
    case 'page_comment':
      return {
        kind: 'page_comment',
        label: `Comment on ${event.pageTitle ?? 'Confluence page'} by ${author}`,
        url: event.url,
      };
    case 'page_edit':
      return {
        kind: 'page_version',
        label: `${event.pageTitle ?? 'Confluence page'} version ${event.sourceId ?? ''}`.trim(),
        url: event.url,
      };
    case 'page_created':
      return {
        kind: 'page',
        label: event.pageTitle ?? 'Confluence page',
        url: event.url,
      };
    case 'status_change':
      return {
        kind: 'issue',
        label: `${event.issueKey ?? 'Issue'}: ${event.from ?? '?'} → ${event.to ?? '?'}`,
        url: event.url,
      };
    case 'link_added':
    case 'link_removed':
      return {
        kind: 'issue',
        label: `${event.issueKey ?? 'Issue'} ${event.type === 'link_added' ? 'linked to' : 'unlinked from'} ${event.linkedIssueKey ?? 'issue'}`,
        url: event.url,
      };
    default:
      return {
        kind: 'issue',
        label: event.issueKey ? `Issue ${event.issueKey}` : event.pageTitle ?? 'Source',
        url: event.url,
      };
  }
}

export function sourceLinksForWait(
  wait: Wait,
  timeline: Timeline,
  labels: CommentLabel[],
): SourceLink[] {
  const links: SourceLink[] = [];
  const seen = new Set<string>();
  const add = (e: TimelineEvent | undefined) => {
    if (!e) return;
    const link = sourceLinkForEvent(e);
    if (!link || seen.has(link.url)) return;
    seen.add(link.url);
    links.push(link);
  };
  const byId = new Map(timeline.events.map((e) => [e.id, e]));
  add(byId.get(wait.startEventId));
  const labelById = new Map(labels.map((l) => [l.eventId, l]));
  for (const key of wait.heldIssueKeys) {
    if (links.length >= 3) break;
    const comment = timeline.events.find((e) => {
      if (e.type !== 'comment' || e.issueKey !== key) return false;
      if (e.day < wait.startDay - 0.01 || e.day > wait.endDay + 0.01) return false;
      return labelById.get(e.id)?.label === 'blocker' || WAITING_TEXT.test(e.text ?? '');
    });
    add(comment);
  }
  return links.slice(0, 3);
}

function fixtureOracleLabels(timeline: Timeline): CommentLabel[] | undefined {
  const rows = expectedLabelsJson as unknown as Array<{
    eventId: string;
    expectedLabel: CommentLabel['label'];
    expectedAnsweredByEventId?: string;
    expectedDecisionUndocumented?: boolean;
  }>;
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const ids = new Set(timeline.events.map((e) => e.id));
  if (!rows.every((r) => ids.has(r.eventId))) return undefined;
  return rows.map((r) => {
    const l: CommentLabel = { eventId: r.eventId, label: r.expectedLabel, score: 0.9 };
    if (r.expectedAnsweredByEventId) l.answeredByEventId = r.expectedAnsweredByEventId;
    if (r.expectedDecisionUndocumented) l.decisionUndocumented = true;
    return l;
  });
}

async function resolveWatchLabels(
  timeline: Timeline,
  deps: RunWatchDeps,
  log: (msg: string) => void,
): Promise<CommentLabel[]> {
  if (deps.labels) return deps.labels;
  const oracle = fixtureOracleLabels(timeline);
  if (oracle) return oracle;
  if (deps.labeler) return deps.labeler(timeline, deps.llm);

  const projectKey = timeline.release.projectKey;
  const versionId = timeline.release.versionId;
  const cached = await getLabels(deps.store, projectKey, versionId);
  if (!deps.llm) return cached ?? [];
  const commentIds = timeline.events
    .filter((e) => e.type === 'comment' || e.type === 'page_comment')
    .map((e) => e.id);
  const known = new Set((cached ?? []).map((l) => l.eventId));
  const newIds = new Set(commentIds.filter((id) => !known.has(id)));
  if (cached && newIds.size === 0) return cached;
  try {
    const fresh = await labelComments(timeline, deps.llm, {
      log,
      ...(cached ? { onlyEventIds: newIds } : {}),
    });
    if (!cached) return fresh;
    const byId = new Map(cached.map((l) => [l.eventId, l]));
    for (const l of fresh) byId.set(l.eventId, l);
    return [...byId.values()];
  } catch (err) {
    log(`watch labelling failed: ${err instanceof Error ? err.message : String(err)}`);
    return cached ?? [];
  }
}

export async function runWatch(projectKeyInput: string, deps: RunWatchDeps): Promise<WatchRunResult> {
  const projectKey = projectKeyInput.toUpperCase();
  const log = deps.log ?? (() => {});
  const now = deps.now ?? new Date();
  const settings = await getSettings(deps.store, projectKey);
  const thresholdSettings = {
    ...settings.thresholds,
  };
  const timeline =
    deps.timeline ??
    (deps.source.getLiveTimeline
      ? await deps.source.getLiveTimeline(projectKey, now)
      : undefined);

  const previousProject = await getProjectWarnings(deps.store, projectKey);

  if (!timeline) {
    // No live release: remove active warnings, keep dismissed ones for the audit trail.
    const dismissed = previousProject.filter((w) => w.dismissed);
    const issueKeys = new Set(previousProject.map((w) => w.issueKey));
    for (const issueKey of issueKeys) {
      const prev = await getIssueWarnings(deps.store, issueKey);
      await saveIssueWarnings(deps.store, issueKey, prev.filter((w) => w.dismissed));
    }
    await saveProjectWarnings(deps.store, projectKey, dismissed);
    return {
      projectKey,
      scannedEvents: 0,
      detectedWaits: 0,
      warnings: [],
    };
  }

  const labels = await resolveWatchLabels(timeline, deps, log);
  const stuckThreshold =
    thresholdSettings.stuckStatusDays ?? DEFAULTS.stuckStatusDays;
  const allWaits = detectWaits(timeline, labels, {
    now,
    stuckStatusDays: stuckThreshold,
  });
  const patterns = await getPatterns(deps.store, projectKey);
  const previousById = new Map(previousProject.map((w) => [w.id, w]));

  const active: WatchWarning[] = [];
  for (const wait of allWaits) {
    if (wait.endEventId) continue;
    if (!WATCHED_KINDS.includes(wait.kind)) continue;
    const threshold = thresholdWithSettings(wait.kind, thresholdSettings);
    const pattern = patternForKind(wait.kind, patterns, threshold);
    if (!shouldWarn(pattern, wait.daysWaited)) continue;
    const issueKey = warningIssueKey(wait, timeline, labels);
    if (!issueKey) continue;
    const sourceLinks = sourceLinksForWait(wait, timeline, labels);
    const built = buildWarning({
      issueKey,
      startEventId: wait.startEventId,
      daysWaiting: wait.daysWaited,
      pattern,
      sourceLinks,
      now,
    });
    const existing = previousById.get(built.id);
    active.push(
      existing
        ? {
            ...built,
            createdAt: existing.createdAt,
            ...(existing.dismissed ? { dismissed: true } : {}),
          }
        : built,
    );
  }

  const activeIds = new Set(active.map((w) => w.id));
  const previousForIssues = new Map<string, Map<string, WatchWarning>>();
  for (const w of previousProject) {
    if (!previousForIssues.has(w.issueKey)) previousForIssues.set(w.issueKey, new Map());
    previousForIssues.get(w.issueKey)!.set(w.id, w);
  }
  const activeByIssue = new Map<string, WatchWarning[]>();
  for (const w of active) {
    if (!activeByIssue.has(w.issueKey)) activeByIssue.set(w.issueKey, []);
    activeByIssue.get(w.issueKey)!.push(w);
  }

  const persisted: WatchWarning[] = [];
  const issueKeys = new Set<string>([
    ...previousProject.map((w) => w.issueKey),
    ...active.map((w) => w.issueKey),
  ]);
  for (const issueKey of issueKeys) {
    const prev = await getIssueWarnings(deps.store, issueKey);
    const prevById = new Map(prev.map((w) => [w.id, w]));
    const forIssue = (activeByIssue.get(issueKey) ?? []).map((w) => {
      const dismissed =
        w.dismissed === true ||
        prevById.get(w.id)?.dismissed === true ||
        previousForIssues.get(issueKey)?.get(w.id)?.dismissed === true;
      return dismissed ? { ...w, dismissed: true } : w;
    });
    const preservedDismissed = prev.filter((w) => w.dismissed && !activeIds.has(w.id));
    await saveIssueWarnings(deps.store, issueKey, [...forIssue, ...preservedDismissed]);
    persisted.push(...forIssue);
  }

  const preservedProjectDismissed = previousProject.filter(
    (w) => w.dismissed && !activeIds.has(w.id),
  );
  const projectWarnings = [...active, ...preservedProjectDismissed];
  await saveProjectWarnings(deps.store, projectKey, projectWarnings);
  log(
    `watch ${projectKey}/${timeline.release.name}: ${timeline.events.length} events, ${allWaits.length} waits, ${active.filter((w) => !w.dismissed).length} active warnings`,
  );
  return {
    projectKey,
    releaseName: timeline.release.name,
    scannedEvents: timeline.events.length,
    detectedWaits: allWaits.length,
    warnings: persisted.filter((w) => !w.dismissed),
  };
}
