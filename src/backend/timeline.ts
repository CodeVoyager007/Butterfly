/**
 * Timeline helpers: time/day conversion, normalisation and the "fell behind" burndown line.
 * Pure functions only.
 */
import type {
  BoardColumn,
  IssueSnapshot,
  ReleaseSummary,
  Timeline,
  TimelineEvent,
} from '../shared/types';
import { DEFAULTS } from '../shared/types';

export const DAY_MS = 24 * 60 * 60 * 1000;

export function round(n: number, decimals = 1): number {
  const p = 10 ** decimals;
  return Math.round(n * p) / p;
}

export function d1(n: number): number {
  return round(n, 1);
}

export function dayOf(startDate: string, time: string): number {
  return (Date.parse(time) - Date.parse(startDate)) / DAY_MS;
}

export function isoAt(startDate: string, day: number): string {
  const ms = Date.parse(startDate) + day * DAY_MS;
  return new Date(Math.round(ms / 60000) * 60000).toISOString().replace('.000Z', 'Z');
}

export function compareEvents(a: TimelineEvent, b: TimelineEvent): number {
  return a.time.localeCompare(b.time) || a.id.localeCompare(b.id);
}

export function sortTimelineEvents(events: TimelineEvent[]): TimelineEvent[] {
  return [...events].sort(compareEvents);
}

export function normaliseTimeline(timeline: Timeline): Timeline {
  const start = timeline.release.startDate;
  const events = sortTimelineEvents(
    timeline.events.map((e) => ({
      ...e,
      day: Number.isFinite(e.day) ? e.day : round(dayOf(start, e.time), 2),
    })),
  );
  return { ...timeline, events };
}

export function isDoneStatus(status: string | undefined): boolean {
  if (!status) return false;
  const s = status.trim().toLowerCase();
  return DEFAULTS.doneStatuses.some((d) => d.toLowerCase() === s) ||
    /^(done|closed|resolved|complete|completed)$/.test(s);
}

export function isReviewStatus(status: string | undefined): boolean {
  if (!status) return false;
  const s = status.trim().toLowerCase();
  return DEFAULTS.reviewStatuses.some((r) => r.toLowerCase() === s) || /review/.test(s);
}

export function isInProgressStatus(status: string | undefined): boolean {
  if (!status) return false;
  const s = status.trim().toLowerCase();
  return /in progress|doing|in development|in-progress/.test(s);
}

export const DEFAULT_COLUMNS: BoardColumn[] = [
  { name: 'To Do', statuses: ['To Do'] },
  { name: 'In Progress', statuses: ['In Progress'] },
  { name: 'In Review', statuses: ['In Review'] },
  { name: 'Done', statuses: ['Done'] },
];

/** Standard columns plus any extra observed statuses mapped to the closest column. */
export function columnsFromStatuses(statuses: Iterable<string>): BoardColumn[] {
  const cols: BoardColumn[] = [
    { name: 'To Do', statuses: ['To Do'] },
    { name: 'In Progress', statuses: ['In Progress'] },
    { name: 'In Review', statuses: ['In Review'] },
    { name: 'Done', statuses: ['Done'] },
  ];
  for (const raw of statuses) {
    const status = raw.trim();
    if (!status) continue;
    if (cols.some((c) => c.statuses.includes(status))) continue;
    const target = isDoneStatus(status)
      ? cols[3]
      : isReviewStatus(status)
        ? cols[2]
        : isInProgressStatus(status)
          ? cols[1]
          : cols[0];
    target.statuses.push(status);
  }
  return cols;
}

/**
 * First day where remaining story points exceed the ideal straight-line burndown by more than
 * 20% of the total. Uses the initial (planned) issues, matching scripts/seed/build-fixture.mjs.
 */
export function computeFellBehindDay(
  release: ReleaseSummary,
  initialIssues: IssueSnapshot[],
  events: TimelineEvent[],
): number | null {
  const planned = initialIssues.filter((i) => typeof i.storyPoints === 'number' && i.storyPoints > 0);
  const total = planned.reduce((s, i) => s + (i.storyPoints ?? 0), 0);
  if (total <= 0) return null;
  const plannedDays = Math.max(
    1,
    (Date.parse(release.plannedEndDate) - Date.parse(release.startDate)) / DAY_MS,
  );
  const actualEndDay = release.actualEndDate
    ? (Date.parse(release.actualEndDate) - Date.parse(release.startDate)) / DAY_MS
    : Math.max(0, ...events.map((e) => e.day));
  const endDay = Math.max(plannedDays, actualEndDay, 1);
  const plannedKeys = new Set(planned.map((i) => i.issueKey));

  // Final Done day per issue.
  const doneDay = new Map<string, number>();
  for (const e of events) {
    if (e.type === 'status_change' && e.issueKey && plannedKeys.has(e.issueKey) && isDoneStatus(e.to)) {
      const prev = doneDay.get(e.issueKey);
      if (prev === undefined || e.day > prev) doneDay.set(e.issueKey, e.day);
    }
  }

  for (let day = 1; day <= Math.ceil(endDay); day++) {
    const remaining = planned
      .filter((i) => (doneDay.get(i.issueKey) ?? Number.POSITIVE_INFINITY) > day)
      .reduce((s, i) => s + (i.storyPoints ?? 0), 0);
    const ideal = Math.max(0, total * (1 - day / plannedDays));
    if (remaining - ideal > 0.2 * total) return day;
  }
  return null;
}
