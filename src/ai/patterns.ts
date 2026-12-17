/**
 * Watch patterns: learn from past findings so live warnings can say "last time this cost N days".
 *
 * Flow (architecture section 8):
 *   after analysis  -> buildWatchPatterns(analysis) -> mergeWatchPatterns(old, new) -> KVS patterns:<proj>
 *   hourly trigger  -> backend measures live waits -> patternFor(kind) -> shouldWarn -> buildWarning
 *
 * Deterministic on purpose: the warning text holds numbers, and numbers never come from the LLM.
 */
import type { AnalysisResult, SourceLink, WaitKind, WatchPattern, WatchWarning } from '../shared/types';
import { DEFAULTS } from '../shared/types';

/** Kinds we watch on live issues, with their threshold. undocumented_decision is not watchable live. */
export function thresholdFor(kind: WaitKind): number | undefined {
  switch (kind) {
    case 'unanswered_question':
      return DEFAULTS.watchQuestionThresholdDays;
    case 'review_wait':
      return DEFAULTS.watchReviewThresholdDays;
    case 'blocker_link':
      return DEFAULTS.watchQuestionThresholdDays;
    case 'stuck_status':
      return DEFAULTS.stuckStatusDays;
    default:
      return undefined;
  }
}

export const WATCHED_KINDS: WaitKind[] = ['unanswered_question', 'review_wait', 'blocker_link', 'stuck_status'];

/** "unanswered_question", 2 -> "unanswered-question-2d" (same id as warnings.mock.json). */
export function patternId(kind: WaitKind, thresholdDays: number): string {
  return `${kind.replace(/_/g, '-')}-${thresholdDays}d`;
}

/**
 * One pattern per watched kind. Enriched with the biggest real (non red herring) finding of that kind
 * in this release, if there was one.
 */
export function buildWatchPatterns(analysis: AnalysisResult): WatchPattern[] {
  return WATCHED_KINDS.map((kind) => {
    const thresholdDays = thresholdFor(kind)!;
    const worst = analysis.findings
      .filter((f) => f.kind === kind && !f.redHerring && f.daysAdded > 0)
      .sort((a, b) => b.daysAdded - a.daysAdded)[0];
    const pattern: WatchPattern = { id: patternId(kind, thresholdDays), kind, thresholdDays };
    if (worst) {
      pattern.pastFindingWaitId = worst.waitId;
      pattern.pastReleaseName = analysis.release.name;
      pattern.pastDaysAdded = worst.daysAdded;
    }
    return pattern;
  });
}

/** Keep, for each pattern id, the biggest past delay seen across releases. */
export function mergeWatchPatterns(existing: WatchPattern[], fresh: WatchPattern[]): WatchPattern[] {
  const byId = new Map<string, WatchPattern>();
  for (const p of [...existing, ...fresh]) {
    const prev = byId.get(p.id);
    if (!prev || (p.pastDaysAdded ?? 0) > (prev.pastDaysAdded ?? 0)) byId.set(p.id, { ...p });
  }
  return [...byId.values()];
}

export function patternFor(kind: WaitKind, patterns: WatchPattern[]): WatchPattern | undefined {
  return patterns.find((p) => p.kind === kind);
}

export function shouldWarn(pattern: WatchPattern, daysWaiting: number): boolean {
  return daysWaiting >= pattern.thresholdDays;
}

const WHAT: Record<WaitKind, string> = {
  unanswered_question: 'This question has waited',
  review_wait: 'This ticket has waited for review for',
  blocker_link: 'This ticket has been blocked for',
  stuck_status: 'This ticket has had no activity for',
  undocumented_decision: 'This decision has not been written into the spec for',
};

function days(n: number): string {
  return `${n} ${n === 1 ? 'day' : 'days'}`;
}

/** "This question has waited 2 days. Last time, a wait like this delayed v2.3 by 9 days." */
export function warningMessage(pattern: WatchPattern, daysWaiting: number): string {
  const waited = Math.floor(daysWaiting);
  const first = `${WHAT[pattern.kind]} ${days(waited)}.`;
  const past = pattern.pastDaysAdded !== undefined ? Math.round(pattern.pastDaysAdded) : 0;
  if (pattern.pastReleaseName && past >= 1) {
    return `${first} Last time, a wait like this delayed ${pattern.pastReleaseName} by ${days(past)}.`;
  }
  return `${first} Waits like this often delay releases.`;
}

export function buildWarning(input: {
  issueKey: string;
  startEventId: string;
  daysWaiting: number;
  pattern: WatchPattern;
  sourceLinks: SourceLink[];
  now?: Date;
}): WatchWarning {
  return {
    id: `warn:${input.issueKey}:${input.startEventId}`,
    issueKey: input.issueKey,
    patternId: input.pattern.id,
    kind: input.pattern.kind,
    startEventId: input.startEventId,
    daysWaiting: Math.floor(input.daysWaiting),
    message: warningMessage(input.pattern, input.daysWaiting),
    sourceLinks: input.sourceLinks.slice(0, 3),
    createdAt: (input.now ?? new Date()).toISOString(),
  };
}
