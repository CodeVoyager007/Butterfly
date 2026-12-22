import { DEFAULTS } from '../shared/types';
import type {
  AnalysisResult,
  Timeline,
  TimelineEvent,
} from '../shared/types';

/**
 * Turns real release data into the points the Live Timeline travels between.
 * Every timeline event becomes its own point at its real time, so no event is
 * dropped. Findings, the first-falls-behind day, the release start and the
 * release end are added as points too. Pure functions, no React.
 */

export type TimelinePointKind =
  | 'start'
  | 'ship'
  | 'risk'
  | 'finding'
  | 'milestone'
  | 'activity';

export interface TimelinePoint {
  id: string;
  /** Exact release day, fractional (e.g. 3.42). Used for 3D placement. */
  day: number;
  /** Whole day used by the slider, board replay and playback. */
  dayIndex: number;
  kind: TimelinePointKind;
  title: string;
  detail: string;
  /** Source event id when the point comes from a timeline event. */
  eventId?: string;
  eventType?: TimelineEvent['type'];
  /** Position in the 3D scene. x follows release time. y and z give depth. */
  position: [number, number, number];
}

const TRACK_LENGTH = 22;
/** Events closer than this (in release days) share a lane so they stay separate in 3D. */
const LANE_EPSILON = 0.05;

const clampDay = (value: number, maxDay: number) => Math.min(Math.max(0, value), maxDay);

function shorten(text: string, max = 56): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Deterministic pseudo-random value in [0, 1), so the layout never changes between renders. */
function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

interface Draft {
  day: number;
  kind: TimelinePointKind;
  title: string;
  detail: string;
  eventId?: string;
  eventType?: TimelineEvent['type'];
  order: number;
}

function draftFromEvent(event: TimelineEvent, order: number, maxDay: number): Draft {
  const day = clampDay(event.day, maxDay);
  const who = event.author?.displayName ?? 'Someone';
  const issue = event.issueKey ?? 'Issue';
  let kind: TimelinePointKind = 'activity';
  let title: string;

  switch (event.type) {
    case 'status_change':
      title = `${issue} ${event.from ?? '?'} → ${event.to ?? '?'}`;
      if (event.to && (DEFAULTS.doneStatuses as readonly string[]).includes(event.to)) kind = 'milestone';
      break;
    case 'assignee_change':
      title = `${issue} assigned to ${event.to ?? 'someone'}`;
      break;
    case 'issue_created':
      title = `${issue} created`;
      break;
    case 'comment':
      title = `Comment on ${issue}`;
      break;
    case 'link_added':
      kind = 'milestone';
      title = shorten(`${issue} ${event.linkType ?? 'linked'} ${event.linkedIssueKey ?? ''}`);
      break;
    case 'link_removed':
      title = shorten(`${issue} unlinked from ${event.linkedIssueKey ?? 'issue'}`);
      break;
    case 'page_created':
      title = `Spec created: ${event.pageTitle ?? 'Confluence page'}`;
      break;
    case 'page_edit':
      title = `Spec edited: ${event.pageTitle ?? 'Confluence page'}`;
      break;
    case 'page_comment':
      kind = 'milestone';
      title = `Spec comment on ${event.pageTitle ?? 'Confluence page'}`;
      break;
    case 'release_date_change':
      kind = 'milestone';
      title = `Release date ${event.from ?? '?'} → ${event.to ?? '?'}`;
      break;
    default:
      title = 'Timeline event';
  }

  const detail = event.text ? shorten(`${who}: ${event.text}`, 120) : `${who} · ${event.type.replace(/_/g, ' ')}`;

  return {
    day,
    kind,
    title: shorten(title, 72),
    detail,
    eventId: event.id,
    eventType: event.type,
    order,
  };
}

/**
 * Builds the travel points for a release. One point per timeline event, plus
 * the release start, the first-falls-behind day, each ranked finding and the
 * release end. Ordered by real time.
 */
export function buildTimelinePoints(
  timeline: Timeline,
  analysis: AnalysisResult | null,
  maxDay: number,
): TimelinePoint[] {
  const events = timeline.events ?? [];
  const findings = analysis?.findings ?? [];
  if (events.length === 0 && findings.length === 0) return [];

  const drafts: Draft[] = [];
  let order = 0;

  drafts.push({ day: 0, kind: 'start', title: 'Release start', detail: 'Release begins', order: order++ });

  if (timeline.fellBehindOnDay !== null && timeline.fellBehindOnDay !== undefined) {
    drafts.push({
      day: clampDay(timeline.fellBehindOnDay, maxDay),
      kind: 'risk',
      title: 'Release first falls behind plan',
      detail: 'Projected to miss the planned end date',
      order: order++,
    });
  }

  for (const finding of findings) {
    drafts.push({
      day: clampDay(finding.day, maxDay),
      kind: 'finding',
      title: `Finding #${finding.rank}: ${shorten(finding.headline)}`,
      detail: 'Ranked finding from the release analysis',
      order: order++,
    });
  }

  for (const event of events) {
    drafts.push(draftFromEvent(event, order++, maxDay));
  }

  if (events.length > 0) {
    drafts.push({
      day: maxDay,
      kind: 'ship',
      title: timeline.release.actualEndDate ? 'Release shipped' : 'Latest activity',
      detail: 'Latest activity in this release',
      order: order++,
    });
  }

  drafts.sort((a, b) => a.day - b.day || a.order - b.order);

  // x follows release time exactly. Points that share a moment get a stable lane offset.
  const laneCount = new Map<number, number>();
  return drafts.map((draft, index) => {
    const bucket = Math.round(draft.day / LANE_EPSILON);
    const lane = laneCount.get(bucket) ?? 0;
    laneCount.set(bucket, lane + 1);

    const x = maxDay > 0 ? (draft.day / maxDay) * TRACK_LENGTH : 0;
    const seed = index + 1;
    const y =
      draft.kind === 'risk'
        ? 1.6
        : draft.kind === 'finding'
          ? 1.0
          : draft.kind === 'ship'
            ? 0.5
            : -0.2 + hash01(seed) * 1.9;
    const laneSign = lane % 2 === 0 ? 1 : -1;
    const z = clampLane(laneSign * (0.5 + lane * 0.45) + (hash01(seed * 3.7) - 0.5) * 1.6);

    return {
      id: draft.eventId ? `evt:${draft.eventId}` : `${draft.kind}:${index}`,
      day: draft.day,
      dayIndex: Math.floor(draft.day),
      kind: draft.kind,
      title: draft.title,
      detail: draft.detail,
      eventId: draft.eventId,
      eventType: draft.eventType,
      position: [x, y, z],
    };
  }).map((point, _i, all) => {
    // Centre the track on the origin so the camera framing is the same for any release length.
    const centre = (all[0].position[0] + all[all.length - 1].position[0]) / 2;
    return { ...point, position: [point.position[0] - centre, point.position[1], point.position[2]] as [number, number, number] };
  });
}

function clampLane(z: number): number {
  return Math.min(2.8, Math.max(-2.8, z));
}

/**
 * Index of the point to show for a whole day. When the user picked a point on
 * this day, that point wins. Otherwise it is the last point at or before `day`.
 */
export function activePointIndex(points: TimelinePoint[], day: number, pinnedId?: string | null): number {
  if (points.length === 0) return -1;

  if (pinnedId) {
    const pinned = points.findIndex((point) => point.id === pinnedId);
    if (pinned >= 0 && points[pinned].dayIndex === day) return pinned;
  }

  let index = 0;
  for (let i = 0; i < points.length; i += 1) {
    if (points[i].dayIndex <= day) index = i;
    else break;
  }
  return index;
}
