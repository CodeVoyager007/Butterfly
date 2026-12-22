/**
 * Scoring + findings:
 *   1. detect waits
 *   2. rebuild schedule and compute what-if days saved for every wait (chain included)
 *   3. build waiting map + critical path
 *   4. rank findings, mark red herrings, confidence, evidence links
 *   5. explain findings through src/ai (template fallback)
 */
import type {
  AnalysisResult,
  CommentLabel,
  Confidence,
  Finding,
  SourceLink,
  Timeline,
  TimelineEvent,
  Wait,
  WhatIfResult,
} from '../shared/types';
import { ALGORITHM_VERSION, DEFAULTS } from '../shared/types';
import { explainFinding, thresholdFor, type LlmClient } from '../ai';
import { buildWaitingMap } from './waitingMap';
import { computeAllWhatIfs, buildSchedule, type ScheduleModel } from './whatIf';
import { detectWaits } from './waits';

export interface AnalyzeOptions {
  now?: Date;
  llm?: LlmClient;
  log?: (msg: string) => void;
}

export interface AnalysisPayload {
  analysis: AnalysisResult;
  whatIfs: Record<string, WhatIfResult>;
}

function clip(text: string, max = 600): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function childWaitIds(waits: Wait[], rootId: string): string[] {
  const out: string[] = [];
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const w of waits) {
      if (w.parentWaitId === id && !out.includes(w.id)) {
        out.push(w.id);
        queue.push(w.id);
      }
    }
  }
  return out;
}

function eventLink(e: TimelineEvent, label?: string, kind?: SourceLink['kind']): SourceLink {
  const k: SourceLink['kind'] =
    kind ??
    (e.type === 'page_comment'
      ? 'page_comment'
      : e.type === 'page_edit' || e.type === 'page_created'
        ? 'page_version'
        : e.type === 'comment'
          ? 'comment'
          : 'issue');
  const where = e.pageTitle ?? e.issueKey ?? 'release';
  return {
    kind: k,
    label: label ?? `${e.author.displayName} on ${where}`,
    url: e.url,
  };
}

function commentsDuring(
  wait: Wait,
  timeline: Timeline,
  labels: CommentLabel[],
): Array<{ event: TimelineEvent; label?: CommentLabel['label'] }> {
  const labelMap = new Map(labels.map((l) => [l.eventId, l.label]));
  const held = new Set(wait.heldIssueKeys);
  return timeline.events
    .filter((e) => {
      if (e.type !== 'comment' && e.type !== 'page_comment') return false;
      if (e.day < wait.startDay - 0.01 || e.day > wait.endDay + 0.01) return false;
      if (e.issueKey && held.has(e.issueKey)) return true;
      if (wait.locationPageId && e.pageId === wait.locationPageId) return true;
      return false;
    })
    .map((event) => ({ event, label: labelMap.get(event.id) }));
}

function openCommentOnHeldIssue(wait: Wait, timeline: Timeline): TimelineEvent | undefined {
  const held = new Set(wait.heldIssueKeys);
  return timeline.events.find(
    (e) =>
      e.type === 'comment' &&
      e.issueKey !== undefined &&
      held.has(e.issueKey) &&
      e.day >= wait.startDay &&
      e.day <= wait.endDay + 0.01 &&
      /reopen|never mentions|missing|spec/i.test(e.text ?? ''),
  );
}

function buildSourceLinks(
  wait: Wait,
  timeline: Timeline,
  labels: CommentLabel[],
  childWaits: Wait[],
): SourceLink[] {
  const byId = new Map(timeline.events.map((e) => [e.id, e]));
  const start = byId.get(wait.startEventId);
  const end = wait.endEventId ? byId.get(wait.endEventId) : undefined;
  const links: SourceLink[] = [];
  const add = (link: SourceLink | undefined) => {
    if (!link || !link.url) return;
    if (links.some((l) => l.url === link.url && l.label === link.label)) return;
    links.push(link);
  };

  const waitComments = commentsDuring(wait, timeline, labels);
  const evidenceComment =
    waitComments.find((c) => c.label === 'blocker' || c.label === 'question')?.event ??
    (wait.kind === 'review_wait' ? waitComments[0]?.event : undefined);

  if (wait.kind === 'review_wait') {
    if (evidenceComment) {
      add(
        eventLink(
          evidenceComment,
          `${evidenceComment.author.displayName}: "${clip(evidenceComment.text ?? '', 70)}"`,
          'comment',
        ),
      );
    } else if (start) {
      add(eventLink(start, `${wait.heldIssueKeys[0]} entered review (${start.to ?? 'In Review'})`, 'issue'));
    }
    if (end) add(eventLink(end, `${wait.heldIssueKeys[0]} left review (${end.to ?? 'Done'})`, 'issue'));
  } else if (wait.kind === 'unanswered_question') {
    if (start) {
      const where = start.pageTitle ?? start.issueKey ?? 'release';
      add(
        eventLink(
          start,
          `${start.author.displayName}'s question on ${start.pageId ? `"${where}"` : where}`,
          start.pageId ? 'page_comment' : 'comment',
        ),
      );
    }
    if (end) {
      const where = end.issueKey ?? end.pageTitle ?? 'release';
      add(eventLink(end, `${end.author.displayName}'s answer on ${where}`, 'comment'));
    }
    for (const c of waitComments) {
      if (c.label === 'blocker') {
        add(eventLink(c.event, `${c.event.issueKey ?? 'Issue'}: ${clip(c.event.text ?? 'waiting', 70)}`));
      }
    }
  } else if (wait.kind === 'undocumented_decision') {
    if (start) {
      add(
        eventLink(
          start,
          `${start.author.displayName}'s undocumented decision on ${start.issueKey ?? start.pageTitle ?? 'release'}`,
          'comment',
        ),
      );
    }
    const reopen = openCommentOnHeldIssue(wait, timeline);
    if (reopen) {
      add(eventLink(reopen, `${reopen.issueKey} reopened: ${clip(reopen.text ?? '', 70)}`));
    }
    if (end) add(eventLink(end, `${wait.heldIssueKeys[0]} completed after rework`, 'issue'));
  } else {
    if (start) add(eventLink(start, undefined, start.issueKey ? 'issue' : undefined));
    if (end) add(eventLink(end));
  }

  // Child waits in the chain: show the rework evidence too.
  for (const child of childWaits) {
    const reopen = openCommentOnHeldIssue(child, timeline);
    if (reopen) {
      add(eventLink(reopen, `${reopen.issueKey} reworked: ${clip(reopen.text ?? '', 70)}`));
    } else if (child.locationIssueKey) {
      const issueEvent = timeline.events.find((e) => e.issueKey === child.locationIssueKey);
      if (issueEvent) add(eventLink(issueEvent, `${child.locationIssueKey} reworked after the decision`, 'issue'));
    }
  }

  if (links.length === 0) {
    const issueKey = wait.heldIssueKeys[0];
    const e = timeline.events.find((x) => x.issueKey === issueKey);
    if (e) add(eventLink(e, issueKey ?? 'Issue', 'issue'));
  }
  return links.slice(0, 5);
}

function looksGuilty(wait: Wait, timeline: Timeline, labels: CommentLabel[]): boolean {
  const threshold = thresholdFor(wait.kind);
  if (threshold !== undefined && wait.daysWaited >= threshold) return true;
  const comments = commentsDuring(wait, timeline, labels).length;
  if (comments >= 4) return true;
  const mentioned = timeline.events.some(
    (e) =>
      e.day >= wait.startDay &&
      e.day <= wait.endDay &&
      /\bP1\b|highest/i.test(e.text ?? ''),
  );
  return mentioned;
}

function isOnCriticalPath(waitId: string, criticalPath: AnalysisResult['waitingMap']['criticalPath']) {
  return criticalPath.some((node) => node.type === 'wait' && node.id === waitId);
}

export async function analyzeTimeline(
  timeline: Timeline,
  labels: CommentLabel[],
  opts: AnalyzeOptions = {},
): Promise<AnalysisPayload> {
  const log = opts.log ?? (() => {});
  const waits = detectWaits(timeline, labels, { now: opts.now });
  const schedule: ScheduleModel = buildSchedule(timeline, waits, opts.now);
  const whatIfs = computeAllWhatIfs(timeline, waits, schedule, opts.now);
  const waitingMap = buildWaitingMap(timeline, waits, schedule);

  const waitById = new Map(waits.map((w) => [w.id, w]));
  const isChild = (w: Wait) => !!w.parentWaitId && waitById.has(w.parentWaitId);

  interface Candidate {
    wait: Wait;
    daysSaved: number;
    chain: string[];
    redHerring: boolean;
    onPath: boolean;
  }

  const candidates: Candidate[] = [];
  for (const wait of waits) {
    if (isChild(wait)) continue;
    const daysSaved = whatIfs[wait.id]?.daysSaved ?? 0;
    const onPath = isOnCriticalPath(wait.id, waitingMap.criticalPath);
    if (daysSaved >= DEFAULTS.minFindingDays - 0.001) {
      candidates.push({
        wait,
        daysSaved,
        chain: childWaitIds(waits, wait.id),
        redHerring: false,
        onPath,
      });
    } else if (looksGuilty(wait, timeline, labels)) {
      candidates.push({
        wait,
        daysSaved,
        chain: childWaitIds(waits, wait.id),
        redHerring: true,
        onPath,
      });
    }
  }

  const real = candidates
    .filter((c) => !c.redHerring)
    .sort(
      (a, b) =>
        b.daysSaved - a.daysSaved ||
        b.wait.daysWaited - a.wait.daysWaited ||
        b.wait.heldIssueKeys.length - a.wait.heldIssueKeys.length ||
        a.wait.id.localeCompare(b.wait.id),
    )
    .slice(0, DEFAULTS.maxFindingsShown);
  const red = candidates
    .filter((c) => c.redHerring)
    .sort(
      (a, b) =>
        b.wait.daysWaited - a.wait.daysWaited ||
        b.wait.heldIssueKeys.length - a.wait.heldIssueKeys.length ||
        a.wait.id.localeCompare(b.wait.id),
    )
    .slice(0, 3);
  const ordered = [...real, ...red];

  const findings: Finding[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const c = ordered[i];
    const wait = c.wait;
    const confidence: Confidence =
      wait.origin === 'data' && c.onPath && !c.redHerring ? 'confirmed' : 'likely';
    const childWaits = c.chain.map((id) => waitById.get(id)).filter((w): w is Wait => !!w);
    const sourceLinks = buildSourceLinks(wait, timeline, labels, childWaits);
    const startEvent = timeline.events.find((e) => e.id === wait.startEventId);
    const where = startEvent?.pageTitle ?? startEvent?.issueKey ?? wait.locationPageId ?? wait.locationIssueKey;
    const ctx = {
      evidence: sourceLinks.map((l) => ({ label: l.label })),
      extraFacts: {
        ...(startEvent?.author.displayName && wait.kind === 'unanswered_question'
          ? { who: startEvent.author.displayName }
          : {}),
        ...(where ? { where } : {}),
        daysWaited: wait.daysWaited,
        heldCount: wait.heldIssueKeys.length,
        releaseName: timeline.release.name,
      },
    };
    const findingShape = {
      waitId: wait.id,
      kind: wait.kind,
      day: Math.floor(wait.startDay),
      daysAdded: c.daysSaved,
      daysSavedIfFixed: c.daysSaved,
      heldIssueKeys: wait.heldIssueKeys,
      confidence,
      ...(c.redHerring ? { redHerring: true } : {}),
    };
    const explained = await explainFinding(
      findingShape,
      opts.llm,
      ctx,
      (m) => log(m),
    );
    const finding: Finding = {
      ...findingShape,
      rank: i + 1,
      headline: explained.headline,
      explanation: explained.explanation,
      ...(c.chain.length > 0 ? { chainWaitIds: c.chain } : {}),
      sourceLinks,
    };
    findings.push(finding);
  }

  const analysis: AnalysisResult = {
    release: timeline.release,
    waitingMap,
    findings,
    analyzedAt: (opts.now ?? new Date()).toISOString(),
    algorithmVersion: ALGORITHM_VERSION,
  };
  return { analysis, whatIfs };
}
