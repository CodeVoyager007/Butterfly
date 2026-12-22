import { describe, expect, it } from 'vitest';
import type { AtlassianWriter, LlmClient } from '../../ai';
import type { AnalysisJobStatus, AnalysisResult, ReleaseSummary, WatchWarning } from '../../shared/types';
import { parseJobEvent, runAnalysisJob, type QueueLike } from '../jobs';
import {
  createBackendHandlers,
  createMemoryDeps,
  markdownToStorageHtml,
  type WhatIfResponse,
} from '../resolver';
import { createFixtureHistorySource } from '../sources/FixtureHistorySource';
import { MemoryStore, saveProjectWarnings, saveIssueWarnings, saveSettings } from '../storage';

function setup(overrides: Parameters<typeof createMemoryDeps>[0] = {}) {
  const store = new MemoryStore();
  const source = createFixtureHistorySource();
  const pushed: { body: Record<string, unknown> }[] = [];
  const queue: QueueLike = {
    push: async (event) => {
      pushed.push(event);
    },
  };
  const pages: unknown[] = [];
  const writer: AtlassianWriter = {
    async createIssue() {
      return { id: '1', key: 'PAY-1', url: 'https://x/browse/PAY-1' };
    },
    async createPage(input) {
      pages.push(input);
      return { id: '777', url: 'https://x/wiki/pages/777' };
    },
  };
  const deps = createMemoryDeps({
    store,
    source,
    queue,
    writer,
    confluenceSpaceKey: 'DOCS',
    defaultProjectKey: 'PAY',
    now: () => new Date('2026-12-20T10:00:00Z'),
    ...overrides,
  });
  return { store, source, queue, pushed, pages, writer, deps, handlers: createBackendHandlers(deps) };
}

const warning: WatchWarning = {
  id: 'warn:PAY-29:page_comment:900:q',
  issueKey: 'PAY-29',
  patternId: 'unanswered-question-2d',
  kind: 'unanswered_question',
  startEventId: 'page_comment:900:q',
  daysWaiting: 9,
  message: 'This question has waited 9 days. Last time, a wait like this delayed v2.3 by 9 days.',
  sourceLinks: [
    {
      kind: 'page_comment',
      label: 'Comment on Refunds spec by Ali Raza',
      url: 'https://humemaisrar09.atlassian.net/wiki/pages/viewpage.action?pageId=393217',
    },
  ],
  createdAt: '2026-12-20T09:00:00.000Z',
};

describe('resolver contracts', () => {
  it('lists releases from Jira context and enqueues + completes analysis', async () => {
    const { handlers, store, pushed, source } = setup();
    const ctx = { extension: { project: { key: 'PAY', id: 10000 } } };
    const releases = await handlers.listReleases({}, ctx);
    expect(releases.ok).toBe(true);
    if (releases.ok) {
      expect(releases.data.map((r: ReleaseSummary) => r.name)).toEqual(['v2.3']);
      expect(releases.data[0].versionId).toBe('10000');
    }

    const started = await handlers.startAnalysis({ versionId: 'v2.3', projectKey: 'pay' });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.data.state).toBe('queued');
    expect(pushed).toHaveLength(1);
    const parsed = parseJobEvent(pushed[0])!;
    expect(parsed.release).toEqual({ projectKey: 'PAY', versionId: '10000', name: 'v2.3' });

    const done = await runAnalysisJob(parsed, {
      store,
      source,
      now: () => new Date('2026-12-20T10:01:00Z'),
    });
    expect(done.state).toBe('done');
    const status = await handlers.getJobStatus({ jobId: parsed.jobId });
    expect(status.ok).toBe(true);
    if (status.ok) expect(status.data.state).toBe('done');

    const timeline = await handlers.getTimeline({ versionId: 'v2.3' }, ctx);
    expect(timeline.ok).toBe(true);
    if (timeline.ok) {
      expect(timeline.data.events.length).toBeGreaterThan(100);
      expect(timeline.data.release.name).toBe('v2.3');
    }

    for (const handler of [handlers.getFindings, handlers.getReleaseAnalysis]) {
      const result = await handler({ releaseId: '10000' }, ctx);
      expect(result.ok).toBe(true);
      if (result.ok) {
        const analysis = result.data as AnalysisResult;
        expect(analysis.release.name).toBe('v2.3');
        expect(analysis.findings[0].daysSavedIfFixed).toBe(9.4);
        expect('whatIfs' in analysis).toBe(false);
        expect(analysis.algorithmVersion).toBe(2);
        const whatIf = await handlers.getWhatIf(
          { releaseId: '10000', waitId: analysis.findings[0].waitId },
          ctx,
        );
        expect(whatIf.ok).toBe(true);
        if (whatIf.ok) {
          const data = whatIf.data as WhatIfResponse;
          expect(data.daysSaved).toBe(9.4);
          expect(data.projectedEndDate).toBe(data.newEndDate);
          expect(data.affectedIssues).toEqual(['PAY-7', 'PAY-8', 'PAY-9', 'PAY-10']);
          expect(data.sourceLinks.length).toBeGreaterThan(0);
          expect(data.explanation).toBeTruthy();
        }
      }
    }
  });

  it('returns clear envelope errors for missing inputs, releases and bad what-if ids', async () => {
    const { handlers } = setup();
    const missing = await handlers.getFindings({}, { projectKey: 'PAY' });
    expect(missing).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const notAnalysed = await handlers.getFindings({ releaseId: '10000' });
    expect(notAnalysed).toMatchObject({ ok: false, error: { code: 'NOT_ANALYZED_YET' } });

    const missingVersion = await handlers.getFindings({ releaseId: 'v9.9' });
    expect(missingVersion).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const missingJob = await handlers.getJobStatus({ jobId: 'nope' });
    expect(missingJob).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const noQueue = createBackendHandlers(setup().deps);
    expect(noQueue).toBeDefined();
    const noQueueHandlers = createBackendHandlers(createMemoryDeps({ store: new MemoryStore(), source: createFixtureHistorySource() }));
    const started = await noQueueHandlers.startAnalysis({ versionId: 'v2.3' });
    expect(started).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('maps upstream permission, rate-limit and LLM failures into contract error codes', async () => {
    const denied = setup({
      source: {
        async listReleases() {
          throw Object.assign(new Error('denied'), { status: 403 });
        },
        async getRelease() {
          return undefined;
        },
        async getTimeline() {
          throw new Error('unused');
        },
      },
    });
    expect(await denied.handlers.listReleases({})).toMatchObject({
      ok: false,
      error: { code: 'PERMISSION_DENIED' },
    });
    const limited = setup({
      source: {
        async listReleases() {
          throw Object.assign(new Error('slow'), { status: 429 });
        },
        async getRelease() {
          return undefined;
        },
        async getTimeline() {
          throw new Error('unused');
        },
      },
    });
    expect(await limited.handlers.listReleases({})).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    const llmBroken: LlmClient = {
      name: 'broken',
      completeJson: async () => {
        throw Object.assign(new Error('llm down'), { name: 'LlmError' });
      },
    };
    const failedLlm = setup({ llm: llmBroken, labeler: undefined });
    const result = await failedLlm.handlers.startAnalysis({ versionId: 'v2.3' });
    expect(result.ok).toBe(true);
  });
});

describe('warnings and source links', () => {
  it('lists, filters and dismisses warnings stored per issue and per project', async () => {
    const { handlers, store } = setup();
    await saveIssueWarnings(store, 'PAY-29', [warning]);
    await saveProjectWarnings(store, 'PAY', [warning]);
    const byProject = await handlers.getIssueWarnings({ projectKey: 'PAY' });
    expect(byProject.ok).toBe(true);
    if (byProject.ok) expect(byProject.data.map((w) => w.id)).toEqual([warning.id]);
    const byIssue = await handlers.getIssueWarnings({ issueKey: 'pay-29' });
    expect(byIssue.ok).toBe(true);
    if (byIssue.ok) expect(byIssue.data).toHaveLength(1);
    const invalid = await handlers.getIssueWarnings({ issueKey: 'not an issue' });
    expect(invalid).toMatchObject({ ok: true, data: [] });

    expect(await handlers.dismissWarning({ warningId: 'warn:PAY-99:x' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const dismissed = await handlers.dismissWarning({ warningId: warning.id }, { projectKey: 'PAY' });
    expect(dismissed).toMatchObject({ ok: true, data: { ok: true } });
    expect(await handlers.getIssueWarnings({ projectKey: 'PAY' })).toMatchObject({ ok: true, data: [] });
    expect(await handlers.getIssueWarnings({ issueKey: 'PAY-29' })).toMatchObject({ ok: true, data: [] });
  });

  it('uses the issue panel context to return only warnings for that issue', async () => {
    const { handlers, store } = setup();
    const other: WatchWarning = {
      ...warning,
      id: 'warn:PAY-30:page_comment:901:q',
      issueKey: 'PAY-30',
      startEventId: 'page_comment:901:q',
    };
    await saveIssueWarnings(store, 'PAY-29', [warning]);
    await saveIssueWarnings(store, 'PAY-30', [other]);
    await saveProjectWarnings(store, 'PAY', [warning, other]);
    const context = {
      extension: { issue: { key: 'PAY-29' }, project: { key: 'PAY' } },
    };
    const result = await handlers.getIssueWarnings({ projectKey: 'PAY' }, context);
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.data.map((w) => w.id)).toEqual([warning.id]);
    const project = await handlers.getIssueWarnings(
      { projectKey: 'PAY' },
      { extension: { project: { key: 'PAY' } } },
    );
    expect(project).toMatchObject({ ok: true });
    if (project.ok) expect(project.data).toHaveLength(2);
  });

  it('accepts only http(s) source links', async () => {
    const { handlers } = setup();
    expect(await handlers.openSourceLink({ url: 'https://x.atlassian.net/browse/PAY-1' })).toMatchObject({
      ok: true,
      data: { url: 'https://x.atlassian.net/browse/PAY-1' },
    });
    expect(await handlers.openSourceLink({ url: 'javascript:alert(1)' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await handlers.openSourceLink({})).toMatchObject({ ok: false });
  });
});

describe('Confluence retrospective approval', () => {
  it('creates a page with escaped storage HTML from markdown', async () => {
    const { handlers, pages } = setup();
    const result = await handlers.requestConfluenceApproval({
      projectKey: 'PAY',
      releaseId: '10000',
      releaseName: 'v2.3',
      content: '# Retrospective\n\n- **Day 3** question & <script>x</script>\n- [Proof](https://x.atlassian.net/browse/PAY-1)',
    });
    expect(result).toEqual({
      ok: true,
      data: {
        approvalId: '777',
        pageUrl: 'https://x/wiki/pages/777',
        status: 'created',
        message: 'Retrospective page created in space DOCS.',
      },
    });
    expect(pages).toHaveLength(1);
    const input = pages[0] as { spaceKey: string; title: string; storageBody: string };
    expect(input.spaceKey).toBe('DOCS');
    expect(input.title).toBe('Release retrospective — PAY / v2.3');
    expect(input.storageBody).toContain('<h1>Retrospective</h1>');
    expect(input.storageBody).toContain('<strong>Day 3</strong>');
    expect(input.storageBody).toContain('&amp; &lt;script&gt;x&lt;/script&gt;');
    expect(input.storageBody).toContain('<a href="https://x.atlassian.net/browse/PAY-1">Proof</a>');
    expect(input.storageBody).not.toContain('<script>');
    expect(markdownToStorageHtml('1. one\n2. two')).toContain('<ol>');
  });

  it('uses space from settings, asks for content and maps writer failures', async () => {
    const { handlers, store } = setup();
    await saveSettings(store, 'PAY', { confluenceSpaceKey: 'CUSTOM' });
    const ok = await handlers.requestConfluenceApproval({ content: 'text' });
    expect(ok.ok).toBe(true);
    expect(await handlers.requestConfluenceApproval({ content: '   ' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const denied = setup({
      writer: {
        async createIssue() {
          throw new Error('nope');
        },
        async createPage() {
          throw Object.assign(new Error('forbidden'), { status: 403 });
        },
      },
    });
    expect(await denied.handlers.requestConfluenceApproval({ content: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'PERMISSION_DENIED' },
    });
  });
});

describe('askRovo', () => {
  it('answers release and risk questions from stored data with real sources', async () => {
    const { handlers, store, pushed, source } = setup();
    const started = await handlers.startAnalysis({ versionId: 'v2.3' });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const job = started.data as AnalysisJobStatus;
    const parsed = parseJobEvent(pushed[0])!;
    await runAnalysisJob(parsed, { store, source, now: () => new Date('2026-12-20T10:01:00Z') });
    expect(job.jobId).toBe(parsed.jobId);

    const answer = await handlers.askRovo({ question: 'Why did v2.3 slip?' });
    expect(answer.answer).toContain('v2.3 was 11.4 days late');
    expect(answer.answer).toContain('day 3');
    expect(answer.answer).toContain('9.4 days');
    expect(answer.answer).toContain('likely');
    expect(answer.sources.length).toBeGreaterThan(0);
    expect(answer.sources[0].url).toContain('https://');
    expect(JSON.stringify(answer)).not.toContain('{{SITE}}');

    await saveProjectWarnings(store, 'PAY', [warning]);
    const risk = await handlers.askRovo({ question: 'What is at risk right now?' });
    expect(risk.answer).toContain('PAY-29');
    expect(risk.answer).toContain('waited 9 days');
    expect(risk.sources[0].url).toContain('pageId=393217');

    const one = await handlers.askRovo({ question: 'Any risks on PAY-29?' });
    expect(one.answer).toContain('PAY-29');
    const none = await handlers.askRovo({ question: 'Any risks on PAY-1?' });
    expect(none.answer).toContain('No live Butterfly warnings for PAY-1');
    const empty = await handlers.askRovo({});
    expect(empty.answer).toContain('Ask a question');
  });

  it('answers plainly when the release was not analysed or not found', async () => {
    const { handlers } = setup();
    const notAnalysed = await handlers.askRovo({ question: 'Why did v2.3 slip?' });
    expect(notAnalysed.answer).toContain('has not analysed PAY v2.3');
    const selected = await handlers.askRovo({ question: 'What was the blocker?', releaseId: 'v9.9' });
    expect(selected.answer).toContain('could not find release v9.9');
    const missing = await handlers.askRovo({ question: 'Why did v9.9 slip?' });
    expect(missing.answer).toContain('could not find release v9.9');
  });
});

describe('submission workflows', () => {
  const context = { extension: { project: { key: 'TEAM' } } };

  it('checks project permissions and ignores a different project in the payload', async () => {
    const { handlers, store } = setup({ canManageWatch: async key => key === 'TEAM' });
    expect(await handlers.setWatchMode({ projectKey: 'PAY', enabled: true }, context))
      .toEqual({ ok: true, data: true });
    expect(await store.get('watch-enabled:PAY')).toBeUndefined();
    expect(await handlers.getWatchMode({}, context)).toEqual({ ok: true, data: true });
    expect(await handlers.setWatchMode({ enabled: false }, context))
      .toEqual({ ok: true, data: false });
    expect(await handlers.getWatchMode({}, context)).toEqual({ ok: true, data: false });
  });

  it('refuses a Watch change without project admin approval', async () => {
    const { handlers, store } = setup({ canManageWatch: async () => false });
    expect(await handlers.setWatchMode({ enabled: true }, context))
      .toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await store.get('watch-enabled:TEAM')).toBeUndefined();
  });

  it('reuses the page receipt on a repeated publish for the same release', async () => {
    const { handlers, pages } = setup();
    const draft = { releaseId: '10000', releaseName: 'v2.3', content: '# Retro' };
    await handlers.requestConfluenceApproval(draft, context);
    const again = await handlers.requestConfluenceApproval(draft, context);
    expect(again).toMatchObject({ ok: true, data: { approvalId: '777' } });
    expect(pages).toHaveLength(1);
  });

  it('refreshes cached labels when requested', async () => {
    let runs = 0;
    const { handlers, deps, pushed } = setup({
      labeler: async () => {
        runs++;
        return [{ eventId: 'discussion', label: 'chat', score: 1 }];
      },
    });
    for (const force of [false, false, true]) {
      await handlers.startAnalysis({ releaseId: '10000', projectKey: 'PAY', force });
      const event = parseJobEvent(pushed.shift())!;
      expect((await runAnalysisJob(event, deps)).state).toBe('done');
    }
    expect(runs).toBe(2);
  });
});
