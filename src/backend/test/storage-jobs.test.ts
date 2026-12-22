import { describe, expect, it } from 'vitest';
import type { Timeline, TimelineEvent } from '../../shared/types';
import { STORAGE_KEYS } from '../../shared/types';
import {
  createAnalysisJob,
  expectedFixtureLabels,
  parseJobEvent,
  runAnalysisJob,
  type QueueLike,
} from '../jobs';
import { createFixtureHistorySource } from '../sources/FixtureHistorySource';
import {
  MemoryStore,
  dismissWarning,
  getAnalysis,
  getIssueWarnings,
  getJob,
  getLabels,
  getPatterns,
  getProjectWarnings,
  getSettings,
  getTimeline,
  saveIssueWarnings,
  saveProjectWarnings,
  saveTimeline,
} from '../storage';

const release = { projectKey: 'PAY', versionId: '10000', name: 'v2.3' };

describe('storage', () => {
  it('chunks large timelines and removes stale chunks on overwrite', async () => {
    const store = new MemoryStore();
    const source = createFixtureHistorySource();
    const base = await source.getTimeline('PAY', 'v2.3');
    const makeEvent = (i: number): TimelineEvent => ({
      id: `e-${i}`,
      time: '2026-12-01T00:00:00Z',
      day: 0,
      type: 'comment',
      author: { accountId: 'a', displayName: 'A' },
      text: 'x',
      url: 'https://x',
    });
    const big: Timeline = { ...base, events: Array.from({ length: 450 }, (_, i) => makeEvent(i)) };
    await saveTimeline(store, 'PAY', 'v9', big);
    expect(store.data.has(STORAGE_KEYS.timelineChunk('PAY', 'v9', 0))).toBe(true);
    expect(store.data.has(STORAGE_KEYS.timelineChunk('PAY', 'v9', 2))).toBe(true);
    expect(store.data.has(STORAGE_KEYS.timelineChunk('PAY', 'v9', 3))).toBe(false);
    expect((await getTimeline(store, 'PAY', 'v9'))?.events).toHaveLength(450);

    const smaller: Timeline = { ...base, events: Array.from({ length: 120 }, (_, i) => makeEvent(i)) };
    await saveTimeline(store, 'PAY', 'v9', smaller);
    expect(store.data.has(STORAGE_KEYS.timelineChunk('PAY', 'v9', 2))).toBe(false);
    expect((await getTimeline(store, 'PAY', 'v9'))?.events).toHaveLength(120);
    expect(await getTimeline(store, 'PAY', 'missing')).toBeUndefined();
  });

  it('marks a warning dismissed in both the issue and project records', async () => {
    const store = new MemoryStore();
    const warning = {
      id: 'warn:PAY-7:page_comment:1',
      issueKey: 'PAY-7',
      patternId: 'unanswered-question-2d',
      kind: 'unanswered_question' as const,
      startEventId: 'page_comment:1',
      daysWaiting: 3,
      message: 'Waiting',
      sourceLinks: [],
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    await saveIssueWarnings(store, 'PAY-7', [warning]);
    await saveProjectWarnings(store, 'PAY', [warning]);
    expect(await dismissWarning(store, warning.id)).toBe(true);
    expect((await getIssueWarnings(store, 'PAY-7'))[0].dismissed).toBe(true);
    expect((await getProjectWarnings(store, 'PAY'))[0].dismissed).toBe(true);
    expect(await dismissWarning(store, 'warn:PAY-999:nope')).toBe(false);
  });
});

describe('analysis jobs', () => {
  it('enqueues, stores and completes the fixture analysis with learned patterns', async () => {
    const store = new MemoryStore();
    const source = createFixtureHistorySource();
    const pushed: unknown[] = [];
    const queue: QueueLike = { push: async (event) => pushed.push(event) };
    const job = await createAnalysisJob(store, release, {
      queue,
      now: new Date('2026-12-20T10:00:00Z'),
    });
    expect(job.state).toBe('queued');
    expect(pushed).toHaveLength(1);
    const parsed = parseJobEvent(pushed[0]);
    expect(parsed).toEqual({ jobId: job.jobId, release, force: false });
    expect(parseJobEvent({ body: { jobId: 'x' } })).toBeUndefined();
    expect(parseJobEvent(null)).toBeUndefined();

    const done = await runAnalysisJob(parsed!, {
      store,
      source,
      now: () => new Date('2026-12-20T10:05:00Z'),
    });
    expect(done.state).toBe('done');
    expect((await getJob(store, job.jobId))?.progress).toBe(100);
    const timeline = await getTimeline(store, 'PAY', '10000');
    expect(timeline?.events.length).toBeGreaterThan(100);
    expect((await getLabels(store, 'PAY', '10000'))?.length).toBe(31);
    const analysis = await getAnalysis(store, 'PAY', '10000');
    expect(analysis?.findings[0].daysSavedIfFixed).toBe(9.4);
    expect(Object.keys(analysis?.whatIfs ?? {})).toHaveLength(4);
    expect(analysis?.algorithmVersion).toBe(1);
    const patterns = await getPatterns(store, 'PAY');
    expect(patterns.find((p) => p.kind === 'unanswered_question')?.pastReleaseName).toBe('v2.3');
    expect((await getSettings(store, 'PAY')).releases?.map((r) => r.name)).toContain('v2.3');
  });

  it('fails cleanly when the queue or history source errors', async () => {
    const store = new MemoryStore();
    const badQueue: QueueLike = {
      push: async () => {
        throw new Error('queue down');
      },
    };
    const job = await createAnalysisJob(store, release, { queue: badQueue }).catch((e) => e);
    expect(job).toBeInstanceOf(Error);
    const jobs = [...store.data.entries()].filter(([k]) => k.includes('job') || k.startsWith('job:'));
    expect((jobs[0][1] as { state: string }).state).toBe('failed');

    const failed = await runAnalysisJob(
      { jobId: 'job-fail', release },
      {
        store,
        source: {
          async listReleases() {
            return [];
          },
          async getRelease() {
            return undefined;
          },
          async getTimeline() {
            throw new Error('Jira unavailable');
          },
        },
      },
    );
    expect(failed.state).toBe('failed');
    expect(failed.error).toBe('Jira unavailable');
    expect((await getJob(store, 'job-fail'))?.state).toBe('failed');
  });

  it('uses the fixture label oracle only when every expected event exists', async () => {
    const source = createFixtureHistorySource();
    const timeline = await source.getTimeline('PAY', 'v2.3');
    expect(expectedFixtureLabels(timeline)).toHaveLength(31);
    expect(expectedFixtureLabels({ ...timeline, events: [] })).toBeUndefined();
  });
});
