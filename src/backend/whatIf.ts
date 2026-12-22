/**
 * What-if simulation: remove a wait (plus its whole chain) and recompute the release schedule.
 * The schedule is rebuilt from history: each issue's own working time + normal review,
 * dependencies, external start floors, anchored bugs and the effect of each active wait.
 */
import type { Timeline, Wait, WaitEdge, WhatIfResult } from '../shared/types';
import { buildFlows, type FlowModel } from './waits';
import { d1, isoAt } from './timeline';

export type HoldKind = 'unanswered_question' | 'blocker_link';

export interface ScheduledIssue {
  key: string;
  start: number;
  reviewStart: number;
  firstDone: number;
  done: number;
  extraReview: number;
  rework: number;
  floor: number;
  anchor?: { key: string; offset: number };
}

export interface ScheduleModel {
  flows: FlowModel;
  waits: Wait[];
  baseline: {
    issues: Map<string, ScheduledIssue>;
    endDay: number;
  };
  simulate(removedWaitIds: Iterable<string>): {
    issues: Map<string, ScheduledIssue>;
    endDay: number;
    removed: Set<string>;
  };
}

const HOLD_KINDS = new Set<Wait['kind']>(['unanswered_question', 'blocker_link']);

export function waitClosure(waits: Wait[], waitId: string): Set<string> {
  const removed = new Set<string>([waitId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of waits) {
      if (w.parentWaitId && removed.has(w.parentWaitId) && !removed.has(w.id)) {
        removed.add(w.id);
        changed = true;
      }
    }
  }
  return removed;
}

function anchorFor(
  key: string,
  model: FlowModel,
  initialKeys: Set<string>,
): { key: string; offset: number } | undefined {
  const flow = model.flows.get(key);
  if (!flow || initialKeys.has(key) || flow.createdDay === undefined || flow.deps.length > 0) {
    return undefined;
  }
  const created = flow.events.find((e) => e.type === 'issue_created');
  const creator = created?.author.accountId;
  if (!creator) return undefined;
  // A bug/task created during the release moves with the same person's active issue
  // (e.g. QA bugs move with the QA ticket). Matching the assignee keeps this precise.
  let best: { key: string; start: number } | undefined;
  for (const other of model.flows.values()) {
    if (other.key === key) continue;
    if (other.assignee?.accountId !== creator) continue;
    if (other.actualStart > flow.createdDay + 0.25) continue;
    if (other.actualStart > flow.actualStart - 0.05) continue;
    if (!best || other.actualStart > best.start) best = { key: other.key, start: other.actualStart };
  }
  if (!best) return undefined;
  const offset = d1(flow.actualStart - best.start);
  if (offset < 0) return undefined;
  return { key: best.key, offset };
}

export function buildSchedule(
  timeline: Timeline,
  waits: Wait[],
  now?: Date,
): ScheduleModel {
  const model = buildFlows(timeline, now);
  const initialKeys = new Set(timeline.initialIssues.map((i) => i.issueKey));
  const keys = model.issueKeys;
  const activeWaitList = waits;

  const plans = new Map<
    string,
    {
      flow: (typeof model.flows extends Map<string, infer V> ? V : never);
      floor: number;
      anchor?: { key: string; offset: number };
    }
  >();

  for (const key of keys) {
    const flow = model.flows.get(key)!;
    const anchor = anchorFor(key, model, initialKeys);
    const depDone = flow.deps.reduce((m, d) => Math.max(m, model.flows.get(d)?.actualDone ?? 0), 0);
    const holdEnds = activeWaitList
      .filter((w) => HOLD_KINDS.has(w.kind) && w.heldIssueKeys.includes(key))
      .map((w) => w.endDay);
    const readiness = Math.max(depDone, ...holdEnds);
    const floor = !anchor && flow.actualStart > readiness + 0.25 ? flow.actualStart : 0;
    plans.set(key, { flow, floor, anchor });
  }

  const simulate = (removedWaitIds: Iterable<string>) => {
    const removed = new Set(removedWaitIds);
    // Removing a wait removes its chained children too.
    let grew = true;
    while (grew) {
      grew = false;
      for (const w of activeWaitList) {
        if (w.parentWaitId && removed.has(w.parentWaitId) && !removed.has(w.id)) {
          removed.add(w.id);
          grew = true;
        }
      }
    }
    const active = activeWaitList.filter((w) => !removed.has(w.id));
    const activeHolds = active.filter((w) => HOLD_KINDS.has(w.kind));
    const activeReview = active.filter((w) => w.kind === 'review_wait');
    const activeRework = active.filter((w) => w.kind === 'undocumented_decision');

    const issues = new Map<string, ScheduledIssue>();
    const visiting = new Set<string>();

    const plan = (key: string): ScheduledIssue => {
      const existing = issues.get(key);
      if (existing) return existing;
      const p = plans.get(key);
      const flow = p?.flow ?? model.flows.get(key);
      if (!p || !flow) {
        const stub: ScheduledIssue = {
          key,
          start: 0,
          reviewStart: 0,
          firstDone: 0,
          done: 0,
          extraReview: 0,
          rework: 0,
          floor: 0,
        };
        issues.set(key, stub);
        return stub;
      }
      if (visiting.has(key)) {
        // Dependency cycle in messy data: do not loop forever; treat back-edge as day 0.
        return { key, start: 0, reviewStart: 0, firstDone: 0, done: 0, extraReview: 0, rework: 0, floor: 0 };
      }
      visiting.add(key);

      let start = p.floor;
      for (const d of flow.deps) start = Math.max(start, plan(d).done);
      if (p.anchor) start = Math.max(start, plan(p.anchor.key).start + p.anchor.offset);
      for (const w of activeHolds) {
        if (w.heldIssueKeys.includes(key)) start = Math.max(start, w.endDay);
      }
      const extraReview = activeReview
        .filter((w) => w.heldIssueKeys.includes(key))
        .reduce((s, w) => s + (w.extraDays ?? w.daysWaited), 0);
      const rework = activeRework
        .filter((w) => w.heldIssueKeys.includes(key))
        .reduce((s, w) => s + (w.extraDays ?? w.daysWaited), 0);

      const reviewStart = start + flow.workDays;
      const firstDone = reviewStart + flow.ownReviewDays + extraReview;
      const done = firstDone + rework;
      const result: ScheduledIssue = {
        key,
        start,
        reviewStart,
        firstDone,
        done,
        extraReview,
        rework,
        floor: p.floor,
        ...(p.anchor ? { anchor: p.anchor } : {}),
      };
      visiting.delete(key);
      issues.set(key, result);
      return result;
    };

    for (const key of keys) plan(key);
    const endDay = Math.max(0, ...[...issues.values()].map((i) => i.done));
    return { issues, endDay, removed };
  };

  const baseline = simulate([]);
  return { flows: model, waits, baseline, simulate };
}

export function computeWhatIf(
  timeline: Timeline,
  waits: Wait[],
  waitId: string,
  model?: ScheduleModel,
  now?: Date,
): WhatIfResult {
  const schedule = model ?? buildSchedule(timeline, waits, now);
  const wait = waits.find((w) => w.id === waitId);
  if (!wait) throw new Error(`Unknown wait ${waitId}`);
  const sim = schedule.simulate(waitClosure(waits, waitId));
  const oldEnd = schedule.baseline.endDay;
  const daysSaved = d1(Math.max(0, oldEnd - sim.endDay));
  const start = timeline.release.startDate;
  const originalEndDate = timeline.release.actualEndDate ?? isoAt(start, oldEnd);
  const newEndDate = isoAt(start, sim.endDay);
  return {
    waitId,
    originalEndDate,
    newEndDate,
    daysSaved,
    fixedOnDay: wait.startDay,
  };
}

export function computeAllWhatIfs(
  timeline: Timeline,
  waits: Wait[],
  model?: ScheduleModel,
  now?: Date,
): Record<string, WhatIfResult> {
  const schedule = model ?? buildSchedule(timeline, waits, now);
  const out: Record<string, WhatIfResult> = {};
  for (const w of waits) out[w.id] = computeWhatIf(timeline, waits, w.id, schedule, now);
  return out;
}

export function waitEdges(
  timeline: Timeline,
  waits: Wait[],
  model?: FlowModel,
): WaitEdge[] {
  const flows = model ?? buildFlows(timeline);
  const edges: WaitEdge[] = [];
  for (const w of waits) {
    for (const key of w.heldIssueKeys) {
      edges.push({ from: { type: 'wait', id: w.id }, to: { type: 'issue', key }, days: w.daysWaited });
    }
  }
  for (const key of flows.issueKeys) {
    const flow = flows.flows.get(key);
    if (!flow) continue;
    for (const dep of flow.deps) {
      edges.push({ from: { type: 'issue', key: dep }, to: { type: 'issue', key }, days: 0 });
    }
  }
  return edges;
}
