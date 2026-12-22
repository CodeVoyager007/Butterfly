import { describe, expect, it } from 'vitest';
import { analyzeTimeline } from '../findings';
import { expectedFixtureLabels } from '../jobs';
import { createFixtureHistorySource, demoPlaceholders } from '../sources/FixtureHistorySource';
import { buildSchedule, computeAllWhatIfs } from '../whatIf';
import { detectWaits } from '../waits';

const Q1 = 'wait:unanswered_question:page_comment:PAGE_REFUNDS_SPEC:c-spec-q';
const D1 = 'wait:undocumented_decision:comment:PAY-8:c-answer';
const R11 = 'wait:review_wait:status_change:PAY-11:2';
const R12 = 'wait:review_wait:status_change:PAY-12:2';
const NOW = new Date('2026-12-20T00:00:00Z');

describe('fixture history source', () => {
  const source = createFixtureHistorySource();

  it('lists v2.3 with real site data while keeping placeholder event ids', async () => {
    const releases = await source.listReleases('pay');
    expect(releases).toHaveLength(1);
    expect(releases[0].name).toBe('v2.3');
    expect(releases[0].versionId).toBe('10000');
    const timeline = await source.getTimeline('PAY', 'v2.3');
    expect(timeline.release.versionId).toBe('10000');
    expect(timeline.release.confluencePageIds).toContain('393217');
    const q = timeline.events.find((e) => e.id === 'page_comment:PAGE_REFUNDS_SPEC:c-spec-q');
    expect(q).toBeDefined();
    expect(q!.url).toContain('https://humemaisrar09.atlassian.net');
    expect(q!.url).toContain('393217');
    expect(q!.url).not.toContain('PAGE_REFUNDS_SPEC');
    expect(q!.pageId).toBe('393217');
    for (const issue of timeline.initialIssues) {
      expect(issue.url).toContain('https://humemaisrar09.atlassian.net/browse/');
      expect(issue.url).not.toContain('{{SITE}}');
    }
    expect(demoPlaceholders().PAGE_REFUNDS_SPEC).toBe('393217');
  });

  it('resolves loose release names and rejects other projects', async () => {
    expect(await source.getRelease('PAY', '10023')).toBeDefined();
    expect(await source.getRelease('PAY', '10000')).toBeDefined();
    expect(await source.getRelease('PAY', 'V2.3')).toBeDefined();
    expect(await source.getRelease('OTHER', 'v2.3')).toBeUndefined();
    await expect(source.getTimeline('OTHER', 'v2.3')).rejects.toThrow(/No fixture release/);
  });
});

describe('analysis pipeline on v2.3', () => {
  const source = createFixtureHistorySource();

  it('produces the butterfly math, ranking, critical path and what-if savings', async () => {
    const timeline = await source.getTimeline('PAY', 'v2.3');
    const labels = expectedFixtureLabels(timeline);
    expect(labels).toBeDefined();
    expect(labels).toHaveLength(31);

    const waits = detectWaits(timeline, labels!, { now: NOW });
    expect(waits.map((w) => w.id).sort()).toEqual([D1, Q1, R11, R12].sort());
    const q = waits.find((w) => w.id === Q1)!;
    expect(q).toMatchObject({
      kind: 'unanswered_question',
      startDay: 3.4,
      endDay: 9.4,
      daysWaited: 6,
      heldIssueKeys: ['PAY-7', 'PAY-8', 'PAY-9', 'PAY-10'],
    });
    expect(waits.find((w) => w.id === D1)).toMatchObject({
      kind: 'undocumented_decision',
      startDay: 25.4,
      endDay: 28.4,
      parentWaitId: Q1,
      extraDays: 3,
      heldIssueKeys: ['PAY-11'],
    });
    expect(waits.find((w) => w.id === R11)).toMatchObject({
      kind: 'review_wait',
      startDay: 23.4,
      endDay: 25.4,
      daysWaited: 2,
      heldIssueKeys: ['PAY-11'],
    });

    const schedule = buildSchedule(timeline, waits, NOW);
    expect(schedule.baseline.endDay).toBeCloseTo(32.4, 1);
    const whatIfs = computeAllWhatIfs(timeline, waits, schedule, NOW);
    expect(whatIfs[Q1].daysSaved).toBe(9.4);
    expect(whatIfs[D1].daysSaved).toBe(3);
    expect(whatIfs[R11].daysSaved).toBe(2);
    expect(whatIfs[R12].daysSaved).toBe(0);

    const { analysis } = await analyzeTimeline(timeline, labels!, { now: NOW });
    expect(analysis.algorithmVersion).toBe(2);
    expect(analysis.release.daysLate).toBe(11.4);
    expect(analysis.release.actualEndDate).toBe('2026-12-04T09:36:00Z');
    expect(analysis.release.plannedEndDate).toBe('2026-11-23T00:00:00Z');
    expect(analysis.release.startDate).toBe('2026-11-02T00:00:00Z');

    expect(analysis.findings.map((f) => f.rank)).toEqual([1, 2, 3]);
    expect(analysis.findings.map((f) => f.waitId)).toEqual([Q1, R11, R12]);
    expect(analysis.findings[0]).toMatchObject({
      kind: 'unanswered_question',
      day: 3,
      daysAdded: 9.4,
      daysSavedIfFixed: 9.4,
      confidence: 'likely',
      heldIssueKeys: ['PAY-7', 'PAY-8', 'PAY-9', 'PAY-10'],
      chainWaitIds: [D1],
    });
    expect(analysis.findings[0].redHerring ?? false).toBe(false);
    expect(analysis.findings[1]).toMatchObject({
      kind: 'review_wait',
      day: 23,
      daysSavedIfFixed: 2,
      confidence: 'confirmed',
    });
    expect(analysis.findings[1].redHerring ?? false).toBe(false);
    expect(analysis.findings[2]).toMatchObject({
      kind: 'review_wait',
      day: 9,
      daysSavedIfFixed: 0,
      redHerring: true,
    });
    expect(analysis.findings[0].sourceLinks.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(analysis.findings[0].sourceLinks)).not.toContain('{{SITE}}');

    expect(analysis.waitingMap.edges).toHaveLength(34);
    expect(analysis.waitingMap.criticalPath.map((n) => `${n.type}:${n.type === 'issue' ? n.key : n.id}`)).toEqual([
      'issue:PAY-26',
      'issue:PAY-25',
      'issue:PAY-11',
      `wait:${D1}`,
      `wait:${R11}`,
      'issue:PAY-8',
      'issue:PAY-7',
      `wait:${Q1}`,
    ]);
  });
});
