import { describe, expect, it } from 'vitest';
import type { CommentLabel, Timeline, TimelineEvent } from '../../shared/types';
import type { HistorySource } from '../sources/HistorySource';
import {
  MemoryStore,
  dismissWarning,
  getIssueWarnings,
  getProjectWarnings,
  savePatterns,
  saveSettings,
} from '../storage';
import { runWatch } from '../watch';

const START = '2026-12-01T00:00:00Z';
const QID = 'page_comment:900:q';
const ANSWER_ID = 'page_comment:900:a1';
const person = { accountId: 'a1', displayName: 'Ali Raza' };

function evt(
  partial: Partial<TimelineEvent> & Pick<TimelineEvent, 'id' | 'day' | 'type'>,
): TimelineEvent {
  const ms = Date.parse(START) + partial.day * 86400000;
  return {
    time: new Date(ms).toISOString().replace('.000Z', 'Z'),
    author: person,
    url: 'https://example.atlassian.net/browse/PAY-1',
    ...partial,
  } as TimelineEvent;
}

function liveTimeline(answered = false): Timeline {
  const events: TimelineEvent[] = [
    evt({
      id: 'issue_created:PAY-1:0',
      day: 0,
      type: 'issue_created',
      issueKey: 'PAY-1',
      text: 'Refund endpoint',
    }),
    evt({
      id: QID,
      day: 1,
      type: 'page_comment',
      pageId: '900',
      pageTitle: 'Refunds spec',
      text: 'Do refunds need approval?',
      url: 'https://example.atlassian.net/wiki/pages/viewpage.action?pageId=900',
    }),
    evt({
      id: 'status_change:PAY-1:1',
      day: 3,
      type: 'status_change',
      issueKey: 'PAY-1',
      from: 'To Do',
      to: 'In Progress',
      url: 'https://example.atlassian.net/browse/PAY-1',
    }),
    evt({
      id: 'comment:PAY-1:c1',
      day: 3.5,
      type: 'comment',
      issueKey: 'PAY-1',
      text: 'Waiting on the approval question in the spec',
    }),
  ];
  if (answered) {
    events.push(
      evt({
        id: ANSWER_ID,
        day: 2,
        type: 'page_comment',
        pageId: '900',
        pageTitle: 'Refunds spec',
        author: { accountId: 'a2', displayName: 'Zara' },
        text: 'No approval needed.',
      }),
    );
  }
  return {
    release: {
      projectKey: 'PAY',
      versionId: '20001',
      name: 'v2.4',
      startDate: START,
      plannedEndDate: '2026-12-10T00:00:00Z',
      actualEndDate: null,
      daysLate: 0,
      issueKeys: ['PAY-1'],
      confluencePageIds: ['900'],
      columns: [],
    },
    initialIssues: [
      {
        issueKey: 'PAY-1',
        summary: 'Refund endpoint',
        issueType: 'Task',
        status: 'In Progress',
        linkedPageIds: ['900'],
        blockedBy: [],
        url: 'https://example.atlassian.net/browse/PAY-1',
      },
    ],
    events,
    fellBehindOnDay: null,
  };
}

function sourceFor(timeline: Timeline | undefined): HistorySource {
  return {
    async listReleases() {
      return [];
    },
    async getRelease() {
      return undefined;
    },
    async getTimeline() {
      throw new Error('not used');
    },
    async getLiveTimeline() {
      return timeline;
    },
  };
}

const patterns = [
  {
    id: 'unanswered-question-2d',
    kind: 'unanswered_question' as const,
    thresholdDays: 2,
    pastFindingWaitId: 'wait:q',
    pastReleaseName: 'v2.3',
    pastDaysAdded: 9.4,
  },
];

const labelsFor = (answered: boolean): CommentLabel[] => [
  {
    eventId: QID,
    label: 'question',
    score: 0.9,
    ...(answered ? { answeredByEventId: ANSWER_ID } : {}),
  },
];

describe('runWatch', () => {
  it('writes one live warning with learned pattern text to issue and project stores', async () => {
    const store = new MemoryStore();
    await savePatterns(store, 'PAY', patterns);
    const now = new Date('2026-12-06T00:00:00Z'); // day 5, question waited 4 days
    const result = await runWatch('pay', {
      store,
      source: sourceFor(liveTimeline()),
      labels: labelsFor(false),
      now,
    });
    expect(result.projectKey).toBe('PAY');
    expect(result.releaseName).toBe('v2.4');
    expect(result.warnings).toHaveLength(1);
    const w = result.warnings[0];
    expect(w.id).toBe(`warn:PAY-1:${QID}`);
    expect(w.issueKey).toBe('PAY-1');
    expect(w.kind).toBe('unanswered_question');
    expect(w.daysWaiting).toBe(4);
    expect(w.message).toBe(
      'This question has waited 4 days. Last time, a wait like this delayed v2.3 by 9 days.',
    );
    expect(w.sourceLinks[0].url).toContain('pageId=900');
    expect((await getIssueWarnings(store, 'PAY-1')).map((x) => x.id)).toEqual([w.id]);
    expect((await getProjectWarnings(store, 'PAY')).map((x) => x.id)).toEqual([w.id]);
  });

  it('honors threshold overrides and keeps dismissed warnings dismissed on later runs', async () => {
    const store = new MemoryStore();
    await savePatterns(store, 'PAY', patterns);
    await saveSettings(store, 'PAY', { thresholds: { watchQuestionThresholdDays: 5 } });
    const now = new Date('2026-12-06T00:00:00Z');
    let result = await runWatch('PAY', {
      store,
      source: sourceFor(liveTimeline()),
      labels: labelsFor(false),
      now,
    });
    expect(result.warnings).toHaveLength(0);

    await saveSettings(store, 'PAY', { thresholds: { watchQuestionThresholdDays: 2 } });
    result = await runWatch('PAY', {
      store,
      source: sourceFor(liveTimeline()),
      labels: labelsFor(false),
      now,
    });
    expect(result.warnings).toHaveLength(1);
    const id = result.warnings[0].id;
    const createdAt = result.warnings[0].createdAt;
    expect(await dismissWarning(store, id, 'PAY')).toBe(true);

    result = await runWatch('PAY', {
      store,
      source: sourceFor(liveTimeline()),
      labels: labelsFor(false),
      now: new Date('2026-12-07T00:00:00Z'),
    });
    expect(result.warnings).toHaveLength(0);
    const stored = await getProjectWarnings(store, 'PAY');
    expect(stored).toHaveLength(1);
    expect(stored[0].dismissed).toBe(true);
    expect(stored[0].createdAt).toBe(createdAt);
    expect((await getIssueWarnings(store, 'PAY-1'))[0].dismissed).toBe(true);
  });

  it('drops resolved active warnings and clears them when there is no live release', async () => {
    const store = new MemoryStore();
    await savePatterns(store, 'PAY', patterns);
    const now = new Date('2026-12-06T00:00:00Z');
    const first = await runWatch('PAY', {
      store,
      source: sourceFor(liveTimeline()),
      labels: labelsFor(false),
      now,
    });
    expect(first.warnings).toHaveLength(1);

    const resolved = await runWatch('PAY', {
      store,
      source: sourceFor(liveTimeline(true)),
      labels: labelsFor(true),
      now: new Date('2026-12-05T00:00:00Z'),
    });
    expect(resolved.warnings).toHaveLength(0);
    expect(await getProjectWarnings(store, 'PAY')).toHaveLength(0);
    expect(await getIssueWarnings(store, 'PAY-1')).toHaveLength(0);

    await runWatch('PAY', { store, source: sourceFor(liveTimeline()), labels: labelsFor(false), now });
    expect((await getProjectWarnings(store, 'PAY')).length).toBe(1);
    const none = await runWatch('PAY', { store, source: sourceFor(undefined), now });
    expect(none.warnings).toHaveLength(0);
    expect(await getProjectWarnings(store, 'PAY')).toHaveLength(0);
  });
});
