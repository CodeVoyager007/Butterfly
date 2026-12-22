/**
 * Detect waits from a normalised Timeline and AI CommentLabel[].
 *
 * Waits:
 *   unanswered_question    AI question with late/no answer (holds issues)
 *   review_wait            time in review beyond the team's normal review time
 *   blocker_link           "is blocked by" link added while blocker is open
 *   undocumented_decision  undocumented decision followed by rework
 *   stuck_status           in-progress issue with no activity for N days (open issues)
 */
import type {
  CommentLabel,
  IssueSnapshot,
  Person,
  Timeline,
  TimelineEvent,
  Wait,
} from '../shared/types';
import { DEFAULTS } from '../shared/types';
import {
  d1,
  dayOf,
  isDoneStatus,
  isInProgressStatus,
  isReviewStatus,
  round,
  sortTimelineEvents,
} from './timeline';

export interface DetectOptions {
  now?: Date;
  minWaitDays?: number;
  stuckStatusDays?: number;
}

export interface ReviewInterval {
  entry: TimelineEvent;
  exit?: TimelineEvent;
  startDay: number;
  endDay: number;
  duration: number;
}

export interface IssueFlow {
  key: string;
  deps: string[];
  linkedPages: string[];
  assignee?: Person;
  actualStart: number;
  actualDone: number;
  firstDone?: number;
  firstReviewStart?: number;
  workDays: number;
  hasReview: boolean;
  ownReviewDays: number;
  firstReviewDuration?: number;
  reviewIntervals: ReviewInterval[];
  createdDay?: number;
  events: TimelineEvent[];
  finalStatus?: string;
}

export interface FlowModel {
  flows: Map<string, IssueFlow>;
  medianReviewDays: number;
  releaseEndDay: number;
  issueKeys: string[];
}

function releaseEndDayOf(timeline: Timeline, now?: Date): number {
  const start = timeline.release.startDate;
  if (timeline.release.actualEndDate) return dayOf(start, timeline.release.actualEndDate);
  if (now) return dayOf(start, now.toISOString());
  return Math.max(0, ...timeline.events.map((e) => e.day));
}

function endTimeOf(timeline: Timeline, now?: Date): string {
  if (timeline.release.actualEndDate) return timeline.release.actualEndDate;
  if (now) return now.toISOString();
  const last = sortTimelineEvents(timeline.events).at(-1);
  return last?.time ?? timeline.release.startDate;
}

function median(nums: number[]): number {
  const sorted = nums.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) return 1;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function allIssueKeys(timeline: Timeline): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const add = (k: string | undefined) => {
    if (k && !seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  };
  for (const k of timeline.release.issueKeys) add(k);
  for (const i of timeline.initialIssues) add(i.issueKey);
  for (const e of timeline.events) add(e.issueKey);
  return keys;
}

/** Per-issue flow facts derived from the timeline (used by wait detection and what-if). */
export function buildFlows(timeline: Timeline, now?: Date): FlowModel {
  const events = sortTimelineEvents(timeline.events);
  const issueKeys = allIssueKeys(timeline);
  const initial = new Map(timeline.initialIssues.map((i) => [i.issueKey, i]));
  const releaseEndDay = releaseEndDayOf(timeline, now);

  const byIssue = new Map<string, TimelineEvent[]>();
  for (const e of events) {
    if (!e.issueKey) continue;
    const list = byIssue.get(e.issueKey) ?? [];
    list.push(e);
    byIssue.set(e.issueKey, list);
  }

  // Dependencies: snapshot blockedBy plus "is blocked by" link_added events.
  const deps = new Map<string, string[]>();
  for (const k of issueKeys) deps.set(k, []);
  for (const i of timeline.initialIssues) {
    if (i.blockedBy?.length) deps.set(i.issueKey, [...new Set(i.blockedBy)]);
  }
  for (const e of events) {
    if (e.type === 'link_added' && e.issueKey && e.linkedIssueKey && /block/i.test(e.linkType ?? '')) {
      const list = deps.get(e.issueKey) ?? [];
      if (!list.includes(e.linkedIssueKey)) list.push(e.linkedIssueKey);
      deps.set(e.issueKey, list);
    }
  }

  const linkedPages = new Map<string, string[]>();
  for (const i of timeline.initialIssues) linkedPages.set(i.issueKey, i.linkedPageIds ?? []);
  for (const k of issueKeys) if (!linkedPages.has(k)) linkedPages.set(k, []);

  const flows = new Map<string, IssueFlow>();

  for (const key of issueKeys) {
    const evs = byIssue.get(key) ?? [];
    const statusEvents = evs.filter((e) => e.type === 'status_change');
    const doneEvents = statusEvents.filter((e) => isDoneStatus(e.to));
    const startEvent = statusEvents.find((e) => isInProgressStatus(e.to));
    const created = evs.find((e) => e.type === 'issue_created');

    const firstDoneEvent = doneEvents[0];
    const finalDoneEvent = doneEvents.at(-1);
    const actualStart = startEvent?.day ?? created?.day ?? releaseEndDay;
    const actualDone = finalDoneEvent?.day ?? releaseEndDay;

    // Review intervals: from entering review until the next status change that leaves review.
    const reviewIntervals: ReviewInterval[] = [];
    for (let i = 0; i < statusEvents.length; i++) {
      const entry = statusEvents[i];
      if (!isReviewStatus(entry.to)) continue;
      const exit = statusEvents.slice(i + 1).find((e) => !isReviewStatus(e.to));
      const endDay = exit?.day ?? releaseEndDay;
      if (endDay >= entry.day) {
        reviewIntervals.push({
          entry,
          exit,
          startDay: entry.day,
          endDay,
          duration: endDay - entry.day,
        });
      }
    }

    const firstReview = reviewIntervals[0];
    const workEnd = firstReview?.startDay ?? firstDoneEvent?.day ?? actualDone;
    const workDays = Math.max(0, workEnd - actualStart);

    const snap: IssueSnapshot | undefined = initial.get(key);
    const statusChangeEvents = statusEvents;
    const lastStatus =
      statusChangeEvents.at(-1)?.to ??
      snap?.status ??
      evs.find((e) => e.type === 'issue_created' && e.text)?.text;

    flows.set(key, {
      key,
      deps: deps.get(key) ?? [],
      linkedPages: linkedPages.get(key) ?? [],
      assignee: snap?.assignee,
      actualStart,
      actualDone,
      firstDone: firstDoneEvent?.day,
      firstReviewStart: firstReview?.startDay,
      workDays,
      hasReview: reviewIntervals.length > 0,
      ownReviewDays: 0,
      firstReviewDuration: firstReview?.duration,
      reviewIntervals,
      createdDay: created?.day,
      events: evs,
      finalStatus: lastStatus,
    });
  }

  const durations = [...flows.values()].flatMap((f) => f.reviewIntervals.map((r) => r.duration));
  const medianReviewDays = median(durations);
  for (const f of flows.values()) {
    if (f.firstReviewDuration !== undefined) {
      f.ownReviewDays = Math.min(f.firstReviewDuration, medianReviewDays);
    }
  }

  return { flows, medianReviewDays, releaseEndDay, issueKeys };
}

function eventById(timeline: Timeline): Map<string, TimelineEvent> {
  return new Map(timeline.events.map((e) => [e.id, e]));
}

function isWaitingText(text: string | undefined): boolean {
  return !!text && /wait|block|question|approval|spec|asked/i.test(text);
}

function heldForQuestion(
  timeline: Timeline,
  model: FlowModel,
  question: TimelineEvent,
  endDay: number,
  labels: CommentLabel[],
  labelByEvent: Map<string, CommentLabel>,
  events: TimelineEvent[],
  answerEvent: TimelineEvent | undefined,
): string[] {
  const held = new Set<string>();
  const { flows, issueKeys } = model;
  const pageId = question.pageId;
  const linkedToPage = (key: string) => !!pageId && (flows.get(key)?.linkedPages ?? []).includes(pageId);
  const depsReadyByEnd = (key: string): boolean => {
    const flow = flows.get(key);
    if (!flow) return false;
    return flow.deps.every((d) => {
      const dep = flows.get(d);
      return dep ? dep.actualDone <= endDay + 0.25 : false;
    });
  };

  if (pageId) {
    // Issues linked to the page that could not start until the wait ended.
    for (const key of issueKeys) {
      const flow = flows.get(key);
      if (!flow || !linkedToPage(key)) continue;
      if (flow.actualStart >= endDay - 0.25 && depsReadyByEnd(key)) held.add(key);
    }
    // Blocker comments during the wait on page-linked issues.
    for (const e of events) {
      if (e.type !== 'comment' || !e.issueKey || !linkedToPage(e.issueKey)) continue;
      if (e.day < question.day - 0.01 || e.day > endDay + 0.01) continue;
      if (labelByEvent.get(e.id)?.label === 'blocker' || isWaitingText(e.text)) {
        const flow = flows.get(e.issueKey);
        if (flow && flow.actualStart >= question.day) held.add(e.issueKey);
      }
    }
    // The issue where the late answer landed (e.g. PAY-8) is part of the chain.
    if (answerEvent?.issueKey && linkedToPage(answerEvent.issueKey)) {
      const flow = flows.get(answerEvent.issueKey);
      if (flow && flow.actualStart >= endDay - 0.25) held.add(answerEvent.issueKey);
    }
    // Propagate through dependencies, but not through unrelated late blockers.
    let changed = true;
    while (changed) {
      changed = false;
      for (const key of issueKeys) {
        if (held.has(key)) continue;
        const flow = flows.get(key);
        if (!flow || !linkedToPage(key)) continue;
        if (flow.actualStart < endDay - 0.25) continue;
        const deps = flow.deps;
        if (deps.length === 0) continue;
        if (!deps.some((d) => held.has(d))) continue;
        const othersReady = deps.every((d) => {
          if (held.has(d)) return true;
          const dep = flows.get(d);
          return dep ? dep.actualDone <= endDay + 0.25 : false;
        });
        if (othersReady) {
          held.add(key);
          changed = true;
        }
      }
    }
  } else {
    // Question posted on a Jira issue.
    const rootIssue = question.issueKey;
    if (rootIssue) {
      const flow = flows.get(rootIssue);
      if (flow && flow.actualStart >= endDay - 0.25) held.add(rootIssue);
    }
    const label = labelByEvent.get(question.id);
    for (const k of label?.mentionsIssueKeys ?? []) {
      const flow = flows.get(k);
      if (flow && flow.actualStart >= endDay - 0.25 && depsReadyByEnd(k)) held.add(k);
    }
    // Blocker comments on the issue during the wait.
    for (const e of events) {
      const key = e.issueKey;
      if (e.type !== 'comment' || !key || key !== rootIssue) continue;
      if (e.day < question.day - 0.01 || e.day > endDay + 0.01) continue;
      if (labelByEvent.get(e.id)?.label === 'blocker' || isWaitingText(e.text)) {
        const flow = flows.get(key);
        if (flow && (flow.actualStart >= question.day || held.has(key))) held.add(key);
      }
    }
  }

  // Keep held issues in release order for stable output.
  return issueKeys.filter((k) => held.has(k));
}

export function detectWaits(
  timelineInput: Timeline,
  labels: CommentLabel[],
  opts: DetectOptions = {},
): Wait[] {
  const timeline = { ...timelineInput, events: sortTimelineEvents(timelineInput.events) };
  const startDate = timeline.release.startDate;
  const endTime = endTimeOf(timeline, opts.now);
  const minWait = opts.minWaitDays ?? DEFAULTS.minFindingDays;
  const stuckDays = opts.stuckStatusDays ?? DEFAULTS.stuckStatusDays;
  const model = buildFlows(timeline, opts.now);
  const { flows, medianReviewDays, releaseEndDay, issueKeys } = model;
  const events = timeline.events;
  const byId = eventById(timeline);
  const labelByEvent = new Map(labels.map((l) => [l.eventId, l]));
  const idDays = (day: number) => round(day, 1);
  const startIso = (day: number) => {
    const ms = Date.parse(startDate) + day * 24 * 60 * 60 * 1000;
    return new Date(Math.round(ms / 60000) * 60000).toISOString().replace('.000Z', 'Z');
  };

  const waits: Wait[] = [];

  // ------------------------------------------------------------------ review waits
  for (const key of issueKeys) {
    const flow = flows.get(key);
    if (!flow) continue;
    for (const r of flow.reviewIntervals) {
      const startDay = r.startDay + medianReviewDays;
      const endDay = r.endDay;
      const extra = d1(endDay - startDay);
      if (extra < minWait - 0.001) continue;
      waits.push({
        id: `wait:review_wait:${r.entry.id}`,
        kind: 'review_wait',
        origin: 'data',
        startEventId: r.entry.id,
        ...(r.exit ? { endEventId: r.exit.id } : {}),
        startTime: startIso(startDay),
        endTime: r.exit?.time ?? endTime,
        startDay: idDays(startDay),
        endDay: idDays(endDay),
        daysWaited: extra,
        heldIssueKeys: [key],
        extraDays: extra,
        locationIssueKey: key,
      });
    }
  }

  // ------------------------------------------------------------------ questions
  const questionWaits = new Map<string, Wait>();
  for (const label of labels) {
    if (label.label !== 'question') continue;
    const question = byId.get(label.eventId);
    if (!question) continue;
    // Replies/nudges in an existing question thread are not separate waits.
    if (question.replyToEventId) {
      const parent = byId.get(question.replyToEventId);
      if (parent && labelByEvent.get(parent.id)?.label === 'question') continue;
    }
    const answerEvent = label.answeredByEventId ? byId.get(label.answeredByEventId) : undefined;
    const endDay = answerEvent ? answerEvent.day : releaseEndDay;
    const days = d1(endDay - question.day);
    if (days < minWait - 0.001) continue;
    const held = heldForQuestion(
      timeline,
      model,
      question,
      endDay,
      labels,
      labelByEvent,
      events,
      answerEvent,
    );
    if (held.length === 0) continue;
    const wait: Wait = {
      id: `wait:unanswered_question:${question.id}`,
      kind: 'unanswered_question',
      origin: 'ai',
      startEventId: question.id,
      ...(answerEvent ? { endEventId: answerEvent.id } : {}),
      startTime: question.time,
      endTime: answerEvent?.time ?? endTime,
      startDay: idDays(question.day),
      endDay: idDays(endDay),
      daysWaited: days,
      heldIssueKeys: held,
      ...(question.pageId
        ? { locationPageId: question.pageId }
        : question.issueKey
          ? { locationIssueKey: question.issueKey }
          : {}),
    };
    questionWaits.set(wait.id, wait);
    waits.push(wait);
  }

  // ------------------------------------------------------------------ undocumented decisions
  for (const label of labels) {
    if (label.label !== 'decision' || !label.decisionUndocumented) continue;
    const decision = byId.get(label.eventId);
    if (!decision) continue;
    const parentLabel = labels.find(
      (l) => l.label === 'question' && l.answeredByEventId === decision.id,
    );
    const parentQuestion = parentLabel ? byId.get(parentLabel.eventId) : undefined;
    const parentWaitId =
      parentQuestion && questionWaits.has(`wait:unanswered_question:${parentQuestion.id}`)
        ? `wait:unanswered_question:${parentQuestion.id}`
        : undefined;

    const relatedPages = new Set<string>();
    if (decision.pageId) relatedPages.add(decision.pageId);
    if (parentQuestion?.pageId) relatedPages.add(parentQuestion.pageId);
    if (decision.issueKey) {
      for (const p of flows.get(decision.issueKey)?.linkedPages ?? []) relatedPages.add(p);
    }

    for (const key of issueKeys) {
      const flow = flows.get(key);
      if (!flow) continue;
      const doneEvents = flow.events.filter(
        (e) => e.type === 'status_change' && isDoneStatus(e.to),
      );
      // Find the first Done followed by a later status change back to work.
      let firstDoneBefore: TimelineEvent | undefined;
      let finalDoneEvent: TimelineEvent | undefined;
      for (let i = 0; i < doneEvents.length - 1; i++) {
        const done = doneEvents[i];
        if (Date.parse(done.time) < Date.parse(decision.time)) continue;
        const reopened = flow.events.find(
          (e) =>
            e.type === 'status_change' &&
            e.day > done.day &&
            !isDoneStatus(e.to) &&
            e.day < (doneEvents.at(-1)?.day ?? Number.POSITIVE_INFINITY),
        );
        if (reopened && doneEvents.length > i + 1) {
          firstDoneBefore = done;
          finalDoneEvent = doneEvents.at(-1);
          break;
        }
      }
      if (!firstDoneBefore || !finalDoneEvent) continue;
      const related =
        flow.linkedPages.some((p) => relatedPages.has(p)) ||
        flow.events.some((e) => {
          if (e.type !== 'comment' || e.day < decision.day) return false;
          if (e.day > finalDoneEvent!.day + 0.01) return false;
          const mentionsDecisionIssue = decision.issueKey && e.text?.includes(decision.issueKey);
          return !!mentionsDecisionIssue || isWaitingText(e.text);
        });
      if (!related) continue;
      const startDay = firstDoneBefore.day;
      const endDay = finalDoneEvent.day;
      const extra = d1(endDay - startDay);
      if (extra < minWait - 0.001) continue;
      const id = `wait:undocumented_decision:${decision.id}`;
      if (waits.some((w) => w.id === id)) continue;
      waits.push({
        id,
        kind: 'undocumented_decision',
        origin: 'ai',
        startEventId: decision.id,
        endEventId: finalDoneEvent.id,
        startTime: firstDoneBefore.time,
        endTime: finalDoneEvent.time,
        startDay: idDays(startDay),
        endDay: idDays(endDay),
        daysWaited: extra,
        heldIssueKeys: [key],
        ...(parentWaitId ? { parentWaitId } : {}),
        extraDays: extra,
        locationIssueKey: key,
      });
    }
  }

  // ------------------------------------------------------------------ blocker links (added during release)
  const blockerLinkWaits = new Map<string, Wait>();
  for (const e of events) {
    if (e.type !== 'link_added' || !e.issueKey || !e.linkedIssueKey) continue;
    if (!/block/i.test(e.linkType ?? '')) continue;
    const blocker = flows.get(e.linkedIssueKey);
    const blockerDoneEvent = blocker?.events
      .filter((x) => x.type === 'status_change' && isDoneStatus(x.to))
      .at(-1);
    const removed = events.find(
      (x) =>
        x.type === 'link_removed' &&
        x.issueKey === e.issueKey &&
        x.linkedIssueKey === e.linkedIssueKey &&
        x.day >= e.day,
    );
    const endCandidates = [
      blockerDoneEvent?.day,
      removed?.day,
      releaseEndDay,
    ].filter((n): n is number => typeof n === 'number');
    const endDay = Math.min(...endCandidates);
    const days = d1(endDay - e.day);
    if (days < minWait - 0.001) continue;
    const wait: Wait = {
      id: `wait:blocker_link:${e.id}`,
      kind: 'blocker_link',
      origin: 'data',
      startEventId: e.id,
      ...(removed ? { endEventId: removed.id } : blockerDoneEvent ? { endEventId: blockerDoneEvent.id } : {}),
      startTime: e.time,
      endTime: removed?.time ?? blockerDoneEvent?.time ?? endTime,
      startDay: idDays(e.day),
      endDay: idDays(endDay),
      daysWaited: days,
      heldIssueKeys: [e.issueKey],
      locationIssueKey: e.issueKey,
    };
    blockerLinkWaits.set(wait.id, wait);
    waits.push(wait);
  }

  // ------------------------------------------------------------------ stuck in-progress (open issues)
  for (const key of issueKeys) {
    const flow = flows.get(key);
    if (!flow) continue;
    const statusEvents = flow.events.filter((e) => e.type === 'status_change');
    const lastStatusEvent = statusEvents.at(-1);
    const currentInProgress = lastStatusEvent
      ? isInProgressStatus(lastStatusEvent.to)
      : !!flow.finalStatus && isInProgressStatus(flow.finalStatus);
    if (!currentInProgress) continue;
    const lastEvent = flow.events.at(-1);
    if (!lastEvent) continue;
    const days = d1(releaseEndDay - lastEvent.day);
    if (days < stuckDays - 0.001) continue;
    waits.push({
      id: `wait:stuck_status:${lastEvent.id}`,
      kind: 'stuck_status',
      origin: 'data',
      startEventId: lastEvent.id,
      startTime: lastEvent.time,
      endTime,
      startDay: idDays(lastEvent.day),
      endDay: idDays(releaseEndDay),
      daysWaited: days,
      heldIssueKeys: [key],
      locationIssueKey: key,
    });
  }

  const priority: Record<Wait['kind'], number> = {
    unanswered_question: 0,
    undocumented_decision: 1,
    blocker_link: 2,
    review_wait: 3,
    stuck_status: 4,
  };
  waits.sort(
    (a, b) =>
      priority[a.kind] - priority[b.kind] ||
      a.startDay - b.startDay ||
      a.heldIssueKeys[0].localeCompare(b.heldIssueKeys[0]) ||
      a.id.localeCompare(b.id),
  );
  return waits;
}
