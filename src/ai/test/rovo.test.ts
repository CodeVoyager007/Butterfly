/* eslint-disable @typescript-eslint/no-explicit-any -- loose reads of action results in tests */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import analysisJson from '../../shared/mock/v2.3-analysis.expected.json';
import type { AnalysisResult, Finding, WatchPattern } from '../../shared/types';
import {
  buildWarning,
  buildWatchPatterns,
  mergeWatchPatterns,
  patternFor,
  shouldWarn,
  warningMessage,
} from '../patterns';
import {
  createFollowUpTicket,
  createRetroPage,
  getLiveRisks,
  getReleaseFindings,
} from '../rovo/actions';
import type { AtlassianWriter } from '../rovo/atlassianWriter';
import { fixtureDataSource, normalizeVersion } from '../rovo/dataSource';
import { escapeXml, retroPageBody } from '../rovo/format';

const analysis = analysisJson as unknown as AnalysisResult;
const data = fixtureDataSource();

function fakeWriter() {
  const calls: Array<{ kind: string; input: unknown }> = [];
  const writer: AtlassianWriter = {
    async createIssue(input) {
      calls.push({ kind: 'issue', input });
      return { id: '10500', key: `${input.projectKey}-99`, url: 'https://x.atlassian.net/browse/PAY-99' };
    },
    async createPage(input) {
      calls.push({ kind: 'page', input });
      return { id: '777', url: 'https://x.atlassian.net/wiki/spaces/PAYDOCS/pages/777' };
    },
  };
  return { writer, calls };
}

describe('get-release-findings', () => {
  it('returns the butterfly first with real links and no placeholders', async () => {
    const r = (await getReleaseFindings({ version: 'v2.3' }, { data })) as Record<string, any>;
    expect(r.status).toBe('ok');
    expect(r.release.name).toBe('v2.3');
    expect(r.findings[0].waitId).toBe('wait:unanswered_question:Q1');
    expect(r.findings[0].daysSavedIfFixed).toBe(9.4);
    expect(r.findings.every((f: Finding) => !f.redHerring)).toBe(true);
    expect(r.lookedGuiltyButWasNot.length).toBeGreaterThan(0);
    const text = JSON.stringify(r);
    expect(text).not.toContain('{{SITE}}');
    expect(text).not.toContain('PAGE_REFUNDS_SPEC');
    expect(text).not.toContain('PAGE_API_DOCS');
  });

  it('accepts loose version names and the project from Jira context', async () => {
    for (const version of ['2.3', 'V2.3', 'version 2.3', '10023']) {
      const r = (await getReleaseFindings({ version }, { data })) as { status: string };
      expect(r.status).toBe('ok');
    }
    const r = (await getReleaseFindings(
      { version: 'v2.3', context: { jira: { issueKey: 'PAY-8' } } },
      { data },
    )) as { status: string };
    expect(r.status).toBe('ok');
  });

  it('says clearly when the release is missing or not given', async () => {
    expect(((await getReleaseFindings({ version: 'v9.9' }, { data })) as { status: string }).status).toBe('not_found');
    expect(((await getReleaseFindings({}, { data })) as { status: string }).status).toBe('missing_input');
    expect(
      ((await getReleaseFindings({ version: 'v2.3', projectKey: 'OTHER' }, { data })) as { status: string }).status,
    ).toBe('not_found');
  });

  it('starts analysis when the backend has none yet', async () => {
    let started = false;
    const r = (await getReleaseFindings(
      { version: 'v2.3' },
      { data: { ...data, getAnalysis: async () => null, startAnalysis: async () => void (started = true) } },
    )) as { status: string };
    expect(r.status).toBe('not_analyzed');
    expect(started).toBe(true);
  });
});

describe('get-live-risks', () => {
  it('lists live warnings for the project and for one issue', async () => {
    const all = (await getLiveRisks({ projectKey: 'PAY' }, { data })) as Record<string, any>;
    expect(all.count).toBe(1);
    expect(all.warnings[0].message).toContain('9 days');
    const one = (await getLiveRisks({ issueKey: 'pay-29' }, { data })) as Record<string, any>;
    expect(one.count).toBe(1);
    const none = (await getLiveRisks({ issueKey: 'PAY-1' }, { data })) as Record<string, any>;
    expect(none.count).toBe(0);
    expect(none.message).toBeDefined();
  });
});

describe('create-follow-up-ticket', () => {
  it('creates one ticket tied to the finding, with evidence links', async () => {
    const { writer, calls } = fakeWriter();
    const r = (await createFollowUpTicket(
      { projectKey: 'PAY', version: 'v2.3', waitId: 'wait:unanswered_question:Q1', summary: '  Agree an owner\nfor spec questions ' },
      { data, writer },
    )) as Record<string, any>;
    expect(r.status).toBe('created');
    expect(r.issueKey).toBe('PAY-99');
    expect(calls).toHaveLength(1);
    const input = calls[0].input as Record<string, any>;
    expect(input.summary).toBe('Agree an owner for spec questions');
    expect(input.labels).toEqual(['butterfly']);
    expect(JSON.stringify(input.description)).toContain('PAY-8');
    expect(JSON.stringify(input.description)).toContain('9.4 days');
  });

  it('refuses an unknown finding and creates nothing', async () => {
    const { writer, calls } = fakeWriter();
    const r = (await createFollowUpTicket(
      { projectKey: 'PAY', version: 'v2.3', waitId: 'wait:made-up', summary: 'x' },
      { data, writer },
    )) as { status: string };
    expect(r.status).toBe('not_found');
    expect(calls).toHaveLength(0);
  });

  it('turns a permission error into plain words', async () => {
    const writer: AtlassianWriter = {
      createIssue: async () => {
        throw Object.assign(new Error('nope'), { status: 403 });
      },
      createPage: async () => ({ id: '', url: '' }),
    };
    const r = (await createFollowUpTicket({ projectKey: 'PAY', summary: 'x' }, { data, writer })) as {
      status: string;
    };
    expect(r.status).toBe('permission_denied');
  });
});

describe('create-retro-page', () => {
  it('creates one page with findings, red herring and action items', async () => {
    const { writer, calls } = fakeWriter();
    const r = (await createRetroPage(
      { projectKey: 'PAY', versionId: 'v2.3', spaceKey: 'PAYDOCS' },
      { data, writer, now: () => new Date('2026-12-20T10:00:00Z') },
    )) as Record<string, any>;
    expect(r.status).toBe('created');
    expect(r.title).toBe('Butterfly retro: PAY v2.3 (2026-12-20 10:00 UTC)');
    const input = calls[0].input as { storageBody: string };
    expect(input.storageBody).toContain('The butterfly: Day 3');
    expect(input.storageBody).toContain('Looked guilty, but was not');
    expect(input.storageBody).toContain('<ac:task-list>');
    expect(input.storageBody).not.toContain('{{SITE}}');
  });

  it('asks for the space when none is given', async () => {
    const { writer, calls } = fakeWriter();
    const r = (await createRetroPage({ projectKey: 'PAY', versionId: 'v2.3' }, { data, writer })) as {
      status: string;
    };
    expect(r.status).toBe('missing_input');
    expect(calls).toHaveLength(0);
  });

  it('escapes text so comments cannot break the page', () => {
    expect(escapeXml('<b>"a" & \'b\'</b>')).toBe('&lt;b&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/b&gt;');
    const evil = {
      ...analysis,
      findings: [{ ...analysis.findings[0], headline: '<script>x</script>' }],
    };
    expect(retroPageBody(evil)).not.toContain('<script>');
  });
});

describe('watch patterns', () => {
  const patterns = buildWatchPatterns(analysis);

  it('learns the v2.3 butterfly for questions, same id and text as the mock warning', () => {
    const q = patternFor('unanswered_question', patterns)!;
    expect(q.id).toBe('unanswered-question-2d');
    expect(q.pastDaysAdded).toBe(9.4);
    expect(q.pastReleaseName).toBe('v2.3');
    expect(warningMessage(q, 2.3)).toBe(
      'This question has waited 2 days. Last time, a wait like this delayed v2.3 by 9 days.',
    );
  });

  it('never learns from a red herring', () => {
    const review = patternFor('review_wait', patterns)!;
    expect(review.pastFindingWaitId).toBe('wait:review_wait:R11');
  });

  it('keeps the biggest past delay across releases', () => {
    const older: WatchPattern = {
      id: 'unanswered-question-2d',
      kind: 'unanswered_question',
      thresholdDays: 2,
      pastReleaseName: 'v2.1',
      pastDaysAdded: 3,
    };
    const merged = mergeWatchPatterns([older], patterns);
    expect(patternFor('unanswered_question', merged)!.pastReleaseName).toBe('v2.3');
  });

  it('warns only at the threshold and builds a contract-shaped warning', () => {
    const q = patternFor('unanswered_question', patterns)!;
    expect(shouldWarn(q, 1.9)).toBe(false);
    expect(shouldWarn(q, 2)).toBe(true);
    const w = buildWarning({
      issueKey: 'PAY-29',
      startEventId: 'page_comment:X:q',
      daysWaiting: 2.6,
      pattern: q,
      sourceLinks: [],
      now: new Date('2026-12-20T09:00:00Z'),
    });
    expect(w.id).toBe('warn:PAY-29:page_comment:X:q');
    expect(w.daysWaiting).toBe(2);
    expect(w.createdAt).toBe('2026-12-20T09:00:00.000Z');
  });
});

describe('manifest Rovo wiring', () => {
  const manifest = readFileSync(new URL('../../../manifest.yml', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../../index.ts', import.meta.url), 'utf8');

  it('declares the agent, 4 actions with the right verbs, and the LLM module', () => {
    expect(manifest).toContain('key: butterfly-agent');
    for (const [key, verb] of [
      ['get-release-findings', 'GET'],
      ['get-live-risks', 'GET'],
      ['create-follow-up-ticket', 'CREATE'],
      ['create-retro-page', 'CREATE'],
    ]) {
      expect(manifest).toMatch(new RegExp(`key: ${key}\\n(?:.*\\n){2}\\s+actionVerb: ${verb}`));
    }
    expect(manifest).toMatch(/llm:\n\s+- key: butterfly-llm\n\s+model:\n\s+- claude/);
  });

  it('every handler in the manifest is exported from src/index.ts', () => {
    const handlers = [...manifest.matchAll(/handler: index\.(\w+)/g)].map((m) => m[1]);
    expect(handlers.length).toBeGreaterThanOrEqual(5);
    for (const h of handlers) expect(index).toMatch(new RegExp(`export const ${h}\\b`));
  });

  it('normalizes version names', () => {
    expect(normalizeVersion(' Release v2.3 ')).toBe('2.3');
  });
});
