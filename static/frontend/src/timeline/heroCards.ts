import type { AnalysisResult, Timeline } from '../shared/types';

export interface HeroCard {
  id: string;
  label: string;
  title: string;
  day: number;
}

export function buildHeroCards(timeline: Timeline, analysis: AnalysisResult | null): HeroCard[] {
  const cards: HeroCard[] = [];
  if (timeline.fellBehindOnDay !== null && timeline.fellBehindOnDay !== undefined) {
    cards.push({
      id: 'risk',
      label: 'Falls behind',
      title: 'Release first falls behind plan',
      day: timeline.fellBehindOnDay,
    });
  }
  const top = analysis?.findings?.[0];
  if (top) {
    cards.push({ id: `finding-${top.waitId}`, label: `Finding #${top.rank}`, title: top.headline, day: top.day });
  }
  const event = timeline.events.find((item) => item.type === 'release_date_change') ?? timeline.events[0];
  if (event) {
    const kind = event.type.replace(/_/g, ' ');
    const subject = event.issueKey ?? event.pageTitle;
    cards.push({
      id: `event-${event.id}`,
      label: kind,
      title: `${subject ? `${subject} · ` : ''}${event.author?.displayName ?? 'Someone'}`,
      day: event.day,
    });
  }
  return cards.slice(0, 3);
}

/** Issue keys that a wait held up: its own held keys plus the downstream issue edges. */
export function networkKeysFor(analysis: AnalysisResult | null, waitId: string): string[] {
  const wait = analysis?.waitingMap.waits.find((item) => item.id === waitId);
  const fromEdges = (analysis?.waitingMap.edges ?? [])
    .filter((edge) => edge.from.type === 'wait' && edge.from.id === waitId)
    .map((edge) => edge.to.key);
  return Array.from(new Set([...(wait?.heldIssueKeys ?? []), ...fromEdges])).slice(0, 6);
}
