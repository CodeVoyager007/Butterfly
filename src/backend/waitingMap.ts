/**
 * Waiting map: waits -> held issues, issue dependency edges, and the critical path
 * (walked backwards from the last issue to finish).
 */
import type { Timeline, Wait, WaitingMap } from '../shared/types';
import { buildSchedule, waitEdges, type ScheduleModel } from './whatIf';

type PathNode = WaitingMap['criticalPath'][number];

export function buildCriticalPath(
  timeline: Timeline,
  waits: Wait[],
  model?: ScheduleModel,
): PathNode[] {
  const schedule = model ?? buildSchedule(timeline, waits);
  const issues = schedule.baseline.issues;
  if (issues.size === 0) return [];

  let currentKey = [...issues.values()].sort((a, b) => b.done - a.done || a.key.localeCompare(b.key))[0].key;
  const path: PathNode[] = [];
  const seenIssues = new Set<string>();
  const seenWaits = new Set<string>();

  const addWait = (id: string) => {
    if (!seenWaits.has(id)) {
      seenWaits.add(id);
      path.push({ type: 'wait', id });
    }
  };

  while (currentKey && !seenIssues.has(currentKey)) {
    const issue = issues.get(currentKey);
    if (!issue) break;
    seenIssues.add(currentKey);
    path.push({ type: 'issue', key: currentKey });

    // Waits that delayed this issue's finish (rework / extra review), latest first.
    const delaying = waits
      .filter(
        (w) =>
          (w.kind === 'review_wait' || w.kind === 'undocumented_decision') &&
          w.heldIssueKeys.includes(currentKey) &&
          (w.extraDays ?? w.daysWaited) > 0,
      )
      .sort((a, b) => b.endDay - a.endDay || a.id.localeCompare(b.id));
    for (const w of delaying) addWait(w.id);

    // What bound this issue's start? The latest dependency or a binding hold wait.
    const flow = schedule.flows.flows.get(currentKey);
    if (!flow) break;
    let latestDep: { key: string; done: number } | undefined;
    for (const d of flow.deps) {
      const dep = issues.get(d);
      if (!dep) continue;
      if (!latestDep || dep.done > latestDep.done) latestDep = { key: d, done: dep.done };
    }
    const bindingHold = waits
      .filter(
        (w) =>
          (w.kind === 'unanswered_question' || w.kind === 'blocker_link') &&
          w.heldIssueKeys.includes(currentKey) &&
          w.endDay >= issue.start - 0.05 &&
          (!latestDep || w.endDay >= latestDep.done - 0.05),
      )
      .sort((a, b) => b.endDay - a.endDay)[0];

    if (bindingHold && issue.start <= bindingHold.endDay + 0.05) {
      addWait(bindingHold.id);
      break;
    }
    if (latestDep && issue.start <= latestDep.done + 0.05) {
      currentKey = latestDep.key;
      continue;
    }
    break;
  }
  return path;
}

export function buildWaitingMap(
  timeline: Timeline,
  waits: Wait[],
  model?: ScheduleModel,
): WaitingMap {
  const schedule = model ?? buildSchedule(timeline, waits);
  return {
    waits,
    edges: waitEdges(timeline, waits, schedule.flows),
    criticalPath: buildCriticalPath(timeline, waits, schedule),
  };
}
