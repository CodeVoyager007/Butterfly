import { describe, expect, it } from 'vitest';
import type { Timeline } from '../../shared/types';
import { analyzeTimeline } from '../findings';
import { createFixtureHistorySource } from '../sources/FixtureHistorySource';
import { createHybridHistorySource } from '../sources/HybridHistorySource';
import {
  ApiError,
  JiraHistorySource,
  adfToText,
  blockedByFromLinks,
  confluencePageIdFromUrl,
  htmlToText,
  type AtlassianClient,
} from '../sources/JiraHistorySource';
import { kvsRovoDataSource } from '../kvsRovoDataSource';
import { MemoryStore, getJob, saveAnalysis, saveIssueWarnings, saveProjectWarnings, saveSettings } from '../storage';

const SITE = 'https://example.atlassian.net';

function fakeClient(overrides: {
  jqlFallback?: boolean;
  completedAt?: string;
  failVersionBuild?: boolean;
  versions?: unknown[];
} = {}) {
  const calls: string[] = [];
  const page = {
    id: '900',
    title: 'Payments spec',
    createdAt: '2026-12-01T00:00:00Z',
    author: { accountId: 'a1', displayName: 'Ali Raza' },
    version: { number: 1, createdAt: '2026-12-01T00:00:00Z' },
  };
  const comments = [
    {
      id: 'pc1',
      version: {
        createdAt: '2026-12-02T09:00:00Z',
        author: { accountId: 'a1', displayName: 'Ali Raza' },
      },
      body: { storage: { value: '<p>Should refunds need approval?</p>' } },
    },
  ];
  const versions = overrides.versions ?? [
    { id: '20001', name: 'v3.0', startDate: '2026-12-01', releaseDate: '2026-12-10', released: true },
  ];
  const client: AtlassianClient = {
    async getSiteUrl() {
      return SITE;
    },
    async request(product, method, path) {
      calls.push(`${product} ${method} ${path}`);
      if (product === 'jira') {
        if (path.startsWith('/rest/api/3/project/PAY/versions')) {
          if (path.includes('startAt=')) {
            return { values: [{ id: '30002', name: 'v2.4', released: false, releaseDate: '2027-01-10' }], isLast: true };
          }
          return { values: versions, isLast: true };
        }
        if (path === '/rest/api/3/field') {
          return [{ id: 'customfield_10016', name: 'Story Points', clauseNames: ['storyPoints'] }];
        }
        if (path.startsWith('/rest/api/3/search/jql')) {
          if (overrides.jqlFallback) {
            throw new ApiError('jira', 'GET', '/rest/api/3/search/jql', 410, 'gone');
          }
          return { issues: [], nextPageToken: undefined };
        }
        if (path.startsWith('/rest/api/3/search')) {
          if (path.includes('startAt=1')) return { issues: [], total: 1 };
          return {
            issues: [
              {
                key: 'PAY-1',
                fields: {
                  summary: 'Refund endpoint',
                  issuetype: { name: 'Task' },
                  status: { name: overrides.completedAt ? 'Done' : 'In Progress' },
                  resolutiondate: overrides.completedAt,
                  assignee: { accountId: 'a2', displayName: 'Omar' },
                  creator: { accountId: 'a1', displayName: 'Ali Raza' },
                  created: '2026-12-01T09:00:00Z',
                  updated: '2026-12-09T09:00:00Z',
                  issuelinks: [
                    {
                      type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
                      inwardIssue: { key: 'PAY-0' },
                    },
                  ],
                  customfield_10016: 3,
                },
                changelog: {
                  histories: [
                    {
                      id: 'h1',
                      created: '2026-12-02T09:00:00Z',
                      author: { accountId: 'a1', displayName: 'Ali Raza' },
                      items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }],
                    },
                    {
                      id: 'h2',
                      created: '2026-12-03T09:00:00Z',
                      author: { accountId: 'a1', displayName: 'Ali Raza' },
                      items: [{ field: 'assignee', from: null, to: 'a2' }],
                    },
                  ],
                },
              },
            ],
            total: 1,
          };
        }
        if (path.startsWith('/rest/api/3/issue/PAY-1/comment')) {
          return {
            comments: [
              {
                id: 'c1',
                created: '2026-12-02T10:00:00Z',
                author: { accountId: 'a1', displayName: 'Ali Raza' },
                body: {
                  type: 'doc',
                  version: 1,
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Refund waiting on spec' }] }],
                },
              },
            ],
            total: 1,
          };
        }
        if (path === '/rest/api/3/issue/PAY-1/remotelink') {
          return [{ object: { url: `${SITE}/wiki/spaces/PAYDOCS/pages/900/Payments+spec` } }];
        }
      }
      if (product === 'confluence') {
        if (path === '/wiki/api/v2/pages/900') return page;
        if (path.startsWith('/wiki/api/v2/pages/900/versions')) {
          return {
            results: [
              { number: 1, createdAt: '2026-12-01T00:00:00Z', author: { accountId: 'a1', displayName: 'Ali Raza' } },
              { number: 2, createdAt: '2026-12-02T08:00:00Z', author: { accountId: 'a1', displayName: 'Ali Raza' }, message: 'Clarify refunds' },
            ],
            _links: {},
          };
        }
        if (path.includes('/footer-comments')) return { results: comments, _links: {} };
        if (path.includes('/inline-comments')) return { results: [], _links: {} };
      }
      throw new Error(`Unexpected request ${product} ${path}`);
    },
  };
  return { client, calls };
}

describe('Jira/Confluence text and link helpers', () => {
  it('flattens ADF and Confluence storage HTML', () => {
    expect(
      adfToText({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }, { type: 'text', text: ' world' }] },
          { type: 'paragraph', content: [{ type: 'mention', attrs: { text: '@Zara' } }] },
        ],
      }),
    ).toBe('Hello world\n@Zara');
    expect(
      adfToText({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'first' },
              { type: 'hardBreak' },
              { type: 'text', text: 'second' },
            ],
          },
        ],
      }),
    ).toBe('first\nsecond');
    expect(adfToText('plain')).toBe('plain');
    expect(htmlToText('<p>Hello &amp; <b>bye</b></p><script>evil()</script>')).toBe('Hello & bye');
  });

  it('parses Confluence page ids and blocked-by links', () => {
    expect(confluencePageIdFromUrl(`${SITE}/wiki/spaces/PAYDOCS/pages/900/Title`)).toBe('900');
    expect(confluencePageIdFromUrl(`${SITE}/wiki/pages/viewpage.action?pageId=123`)).toBe('123');
    expect(confluencePageIdFromUrl(`${SITE}/browse/PAY-1`)).toBeUndefined();
    expect(
      blockedByFromLinks([
        { type: { name: 'Blocks', inward: 'is blocked by' }, inwardIssue: { key: 'PAY-1' }, outwardIssue: { key: 'PAY-2' } },
        { type: { name: 'Blocks', inward: 'is blocked by' }, outwardIssue: { key: 'PAY-3' } },
        { type: { name: 'Relates' }, inwardIssue: { key: 'PAY-4' } },
      ]),
    ).toEqual(['PAY-1']);
  });
});

describe('JiraHistorySource', () => {
  it('preserves partial days between the target and the final resolution', async () => {
    const { client } = fakeClient({ jqlFallback: true, completedAt: '2026-12-21T09:36:00Z' });
    const source = new JiraHistorySource({ client });
    const { release } = await source.getTimeline('PAY', 'v3.0');
    expect(release.daysLate).toBe(11.4);
  });


  it('builds a full live timeline with pagination fallback, comments, links and Confluence pages', async () => {
    const { client, calls } = fakeClient({ jqlFallback: true });
    const source = new JiraHistorySource({ client, now: () => new Date('2026-12-20T00:00:00Z') });
    const timeline = await source.getTimeline('PAY', 'v3.0');

    expect(calls.some((c) => c.includes('/rest/api/3/search/jql'))).toBe(true);
    expect(calls.some((c) => c.includes('/rest/api/3/search?'))).toBe(true);
    expect(calls.some((c) => c.includes('search?') && c.includes('fixVersion'))).toBe(true);
    expect(timeline.release).toMatchObject({
      projectKey: 'PAY',
      versionId: '20001',
      name: 'v3.0',
      plannedEndDate: '2026-12-10T00:00:00Z',
      actualEndDate: '2026-12-10T00:00:00Z',
      daysLate: 0,
      issueKeys: ['PAY-1'],
      confluencePageIds: ['900'],
    });
    expect(timeline.initialIssues[0]).toMatchObject({
      issueKey: 'PAY-1',
      summary: 'Refund endpoint',
      status: 'To Do',
      storyPoints: 3,
      blockedBy: ['PAY-0'],
      linkedPageIds: ['900'],
      url: `${SITE}/browse/PAY-1`,
    });

    const ids = timeline.events.map((e) => e.id);
    expect(ids).toContain('issue_created:PAY-1:0');
    expect(ids).toContain('status_change:PAY-1:h1');
    expect(ids).toContain('assignee_change:PAY-1:h2');
    expect(ids).toContain('comment:PAY-1:c1');
    expect(ids).toContain('page_created:900:1');
    expect(ids).toContain('page_edit:900:2');
    expect(ids).toContain('page_comment:900:pc1');

    const comment = timeline.events.find((e) => e.id === 'comment:PAY-1:c1')!;
    expect(comment.text).toBe('Refund waiting on spec');
    expect(comment.url).toContain('focusedCommentId=c1');
    expect(comment.day).toBeCloseTo(1.42, 1);
    const pageComment = timeline.events.find((e) => e.id === 'page_comment:900:pc1')!;
    expect(pageComment.text).toBe('Should refunds need approval?');
    expect(pageComment.pageTitle).toBe('Payments spec');
    expect(pageComment.url).toContain(`pageId=900&focusedCommentId=pc1`);
    const edit = timeline.events.find((e) => e.id === 'page_edit:900:2')!;
    expect(edit.text).toBe('Clarify refunds');
    expect(edit.type).toBe('page_edit');
  });

  it('lists releases, resolves aliases and keeps live timelines open', async () => {
    const { client } = fakeClient({
      jqlFallback: true,
      versions: [
        { id: '20001', name: 'v3.0', startDate: '2026-12-01', releaseDate: '2026-12-10', released: true },
        { id: '30002', name: 'v2.4', startDate: '2026-12-01', releaseDate: '2027-01-10', released: false },
      ],
    });
    const source = new JiraHistorySource({ client, now: () => new Date('2026-12-20T00:00:00Z') });
    const releases = await source.listReleases('PAY');
    expect(releases.map((r) => r.name)).toEqual(['v3.0', 'v2.4']);
    expect(await source.getRelease('PAY', 'V3.0')).toMatchObject({ versionId: '20001', name: 'v3.0' });
    expect(await source.getRelease('PAY', 'nope')).toBeUndefined();
    const live = await source.getLiveTimeline('PAY');
    expect(live?.release.name).toBe('v2.4');
    expect(live?.release.actualEndDate).toBeNull();
    expect(live?.release.daysLate).toBe(0);
  });

  it('propagates API errors from live timeline instead of pretending there are no risks', async () => {
    const client: AtlassianClient = {
      async getSiteUrl() {
      return SITE;
    },
      async request(product, _method, path) {
        if (product === 'jira' && path.startsWith('/rest/api/3/project/PAY/versions')) {
          return [{ id: '20001', name: 'v3.0', released: false }];
        }
        throw Object.assign(new Error('forbidden'), { status: 403 });
      },
    };
    const source = new JiraHistorySource({ client });
    await expect(source.getLiveTimeline('PAY')).rejects.toThrow(/forbidden/);
  });

  it('propagates permission errors on search and never calls the network without a client', async () => {
    const client: AtlassianClient = {
      async getSiteUrl() {
      return SITE;
    },
      async request(product, _method, path) {
        if (path.startsWith('/rest/api/3/project/PAY/versions')) {
          return [{ id: '20001', name: 'v3.0', released: true, releaseDate: '2026-12-10' }];
        }
        if (path === '/rest/api/3/field') return [];
        throw new ApiError('jira', 'GET', path, 403, 'no access');
      },
    };
    const source = new JiraHistorySource({ client });
    await expect(source.getTimeline('PAY', 'v3.0')).rejects.toMatchObject({ status: 403 });
  });

  it('paginates new Jira search, changelog fallback and Confluence page versions', async () => {
    const calls: string[] = [];
    const client: AtlassianClient = {
      async getSiteUrl() {
        return SITE;
      },
      async request(product, _method, path) {
        calls.push(`${product} ${path}`);
        if (product === 'jira') {
          if (path.startsWith('/rest/api/3/project/PAY/versions')) {
            return [{ id: '20001', name: 'v4.0', startDate: '2026-12-01', releaseDate: '2026-12-10', released: true }];
          }
          if (path === '/rest/api/3/field') return [];
          if (path.startsWith('/rest/api/3/search/jql')) {
            if (path.includes('nextPageToken=page2')) {
              return {
                issues: [
                  {
                    key: 'PAY-2',
                    fields: {
                      summary: 'Second',
                      issuetype: { name: 'Task' },
                      status: { name: 'In Progress' },
                      creator: { accountId: 'a1', displayName: 'Ali Raza' },
                      created: '2026-12-03T09:00:00Z',
                      updated: '2026-12-03T09:00:00Z',
                    },
                  },
                ],
              };
            }
            return {
              issues: [
                {
                  key: 'PAY-1',
                  fields: {
                    summary: 'First',
                    issuetype: { name: 'Task' },
                    status: { name: 'Done' },
                    creator: { accountId: 'a1', displayName: 'Ali Raza' },
                    created: '2026-12-01T09:00:00Z',
                    updated: '2026-12-05T09:00:00Z',
                  },
                  changelog: {
                    histories: [
                      {
                        id: 'h1',
                        created: '2026-12-02T09:00:00Z',
                        author: { accountId: 'a1', displayName: 'Ali Raza' },
                        items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }],
                      },
                    ],
                    total: 2,
                  },
                },
              ],
              nextPageToken: 'page2',
            };
          }
          if (path.startsWith('/rest/api/3/issue/PAY-1/changelog')) {
            if (path.includes('startAt=1')) {
              return {
                values: [
                  {
                    id: 'h2',
                    created: '2026-12-05T09:00:00Z',
                    author: { accountId: 'a1', displayName: 'Ali Raza' },
                    items: [{ field: 'status', fromString: 'In Progress', toString: 'Done' }],
                  },
                ],
                isLast: true,
              };
            }
            return {
              values: [
                {
                  id: 'h1',
                  created: '2026-12-02T09:00:00Z',
                  author: { accountId: 'a1', displayName: 'Ali Raza' },
                  items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }],
                },
              ],
              isLast: false,
            };
          }
          if (path.startsWith('/rest/api/3/issue/PAY-2/changelog')) return { values: [], isLast: true };
          if (path.startsWith('/rest/api/3/issue/PAY-1/comment')) return { comments: [], total: 0 };
          if (path.startsWith('/rest/api/3/issue/PAY-2/comment')) return { comments: [], total: 0 };
          if (path === '/rest/api/3/issue/PAY-1/remotelink') {
            return [{ object: { url: `${SITE}/wiki/pages/viewpage.action?pageId=900` } }];
          }
          if (path === '/rest/api/3/issue/PAY-2/remotelink') return [];
        }
        if (product === 'confluence') {
          if (path === '/wiki/api/v2/pages/900') {
            return {
              id: '900',
              title: 'Payments spec',
              createdAt: '2026-12-01T00:00:00Z',
              author: { accountId: 'a1', displayName: 'Ali Raza' },
            };
          }
          if (path.startsWith('/wiki/api/v2/pages/900/versions')) {
            if (path.includes('cursor=next')) {
              return {
                results: [
                  { number: 2, createdAt: '2026-12-02T08:00:00Z', author: { accountId: 'a1', displayName: 'Ali Raza' } },
                ],
                _links: {},
              };
            }
            return {
              results: [
                { number: 1, createdAt: '2026-12-01T00:00:00Z', author: { accountId: 'a1', displayName: 'Ali Raza' } },
              ],
              _links: { next: '/wiki/api/v2/pages/900/versions?limit=100&cursor=next' },
            };
          }
          if (path.includes('/footer-comments') || path.includes('/inline-comments')) {
            return { results: [], _links: {} };
          }
        }
        throw new Error(`Unexpected request ${product} ${path}`);
      },
    };
    const source = new JiraHistorySource({ client, now: () => new Date('2026-12-20T00:00:00Z') });
    const timeline = await source.getTimeline('PAY', 'v4.0');

    expect(calls.filter((c) => c.includes('/rest/api/3/search/jql'))).toHaveLength(2);
    expect(calls.some((c) => c.includes('/rest/api/3/search?'))).toBe(false);
    expect(calls.some((c) => c.includes('/issue/PAY-1/changelog') && c.includes('startAt=1'))).toBe(true);
    expect(calls.some((c) => c.includes('/versions') && c.includes('cursor=next'))).toBe(true);
    expect(timeline.release.issueKeys).toEqual(['PAY-1', 'PAY-2']);
    expect(timeline.events.filter((e) => e.issueKey === 'PAY-1' && e.type === 'status_change').map((e) => e.id)).toEqual([
      'status_change:PAY-1:h1',
      'status_change:PAY-1:h2:2',
    ]);
    expect(timeline.events.map((e) => e.id)).toEqual(
      expect.arrayContaining(['page_created:900:1', 'page_edit:900:2']),
    );
  });
});

describe('hybrid history source routing', () => {
  const fixture = createFixtureHistorySource();
  const fakeJira = (timeline: Timeline) => ({
    name: 'jira' as const,
    async listReleases() {
      return [timeline.release];
    },
    async getRelease() {
      return timeline.release;
    },
    async getTimeline() {
      return timeline;
    },
    async getLiveTimeline() {
      return timeline;
    },
  });

  it('uses fixture in demo mode, Jira when demoMode is false, and fixture-first when unset', async () => {
    const fixtureTimeline = await fixture.getTimeline('PAY', 'v2.3');
    const jiraTimeline: Timeline = {
      ...fixtureTimeline,
      release: { ...fixtureTimeline.release, versionId: '30002', name: 'v2.4' },
    };
    const store = new MemoryStore();
    const hybrid = createHybridHistorySource({ store, fixture, jira: fakeJira(jiraTimeline) });

    const merged = await hybrid.listReleases('PAY');
    expect(merged.map((r) => r.name)).toEqual(['v2.3', 'v2.4']);
    expect((await hybrid.getTimeline('PAY', 'v2.3')).release.versionId).toBe('10000');
    expect((await hybrid.getTimeline('PAY', 'v2.4')).release.versionId).toBe('30002');

    await saveSettings(store, 'PAY', { demoMode: true });
    expect((await hybrid.listReleases('PAY')).map((r) => r.name)).toEqual(['v2.3']);
    await expect(hybrid.getTimeline('PAY', 'v2.4')).rejects.toThrow(/No fixture release/);

    await saveSettings(store, 'PAY', { demoMode: false });
    expect((await hybrid.listReleases('PAY')).map((r) => r.name)).toEqual(['v2.4']);
    expect((await hybrid.getTimeline('PAY', 'v2.3')).release.versionId).toBe('30002');
    expect((await hybrid.getLiveTimeline!('PAY'))?.release.versionId).toBe('30002');
  });

  it('falls back to the fixture list if Jira listing fails while unset', async () => {
    const store = new MemoryStore();
    const brokenJira = {
      name: 'jira' as const,
      async listReleases(): Promise<never> {
        throw new Error('jira down');
      },
      async getRelease() {
        return undefined;
      },
      async getTimeline(): Promise<Timeline> {
        throw new Error('jira down');
      },
    };
    const hybrid = createHybridHistorySource({ store, fixture, jira: brokenJira });
    expect((await hybrid.listReleases('PAY')).map((r) => r.name)).toEqual(['v2.3']);
  });
});

describe('KVS Rovo data source', () => {
  it('reads stored analyses/warnings and enqueues analyses', async () => {
    const store = new MemoryStore();
    const fixture = createFixtureHistorySource();
    const timeline = await fixture.getTimeline('PAY', 'v2.3');
    const labels = (await import('../jobs')).expectedFixtureLabels(timeline)!;
    const { analysis } = await analyzeTimeline(timeline, labels, { now: new Date('2026-12-20T00:00:00Z') });
    await saveAnalysis(store, 'PAY', '10000', analysis);
    await saveSettings(store, 'PAY', { releases: [timeline.release] });
    await saveIssueWarnings(store, 'PAY-29', [
      {
        id: 'warn:PAY-29:q',
        issueKey: 'PAY-29',
        patternId: 'unanswered-question-2d',
        kind: 'unanswered_question',
        startEventId: 'q',
        daysWaiting: 4,
        message: 'Waiting',
        sourceLinks: [],
        createdAt: '2026-12-20T00:00:00.000Z',
      },
      {
        id: 'warn:PAY-29:old',
        issueKey: 'PAY-29',
        patternId: 'unanswered-question-2d',
        kind: 'unanswered_question',
        startEventId: 'old',
        daysWaiting: 4,
        message: 'Old',
        sourceLinks: [],
        createdAt: '2026-12-19T00:00:00.000Z',
        dismissed: true,
      },
    ]);
    await saveProjectWarnings(store, 'PAY', [
      {
        id: 'warn:PAY-29:q',
        issueKey: 'PAY-29',
        patternId: 'unanswered-question-2d',
        kind: 'unanswered_question',
        startEventId: 'q',
        daysWaiting: 4,
        message: 'Waiting',
        sourceLinks: [],
        createdAt: '2026-12-20T00:00:00.000Z',
      },
    ]);
    const pushed: { body: Record<string, unknown> }[] = [];
    const rovo = kvsRovoDataSource({
      store,
      source: fixture,
      queue: {
        push: async (event) => {
          pushed.push(event);
        },
      },
      siteUrl: SITE,
      now: () => new Date('2026-12-20T00:00:00Z'),
    });
    expect(rovo.siteUrl).toBe(SITE);
    const found = await rovo.findRelease('pay', 'v2.3');
    expect(found).toEqual({ projectKey: 'PAY', versionId: '10000', name: 'v2.3' });
    expect(await rovo.findRelease('PAY', 'v9.9')).toBeNull();
    const stored = await rovo.getAnalysis(found!);
    expect(stored?.findings[0].daysSavedIfFixed).toBe(9.4);
    const live = await rovo.getLiveWarnings('pay');
    expect(live.map((w) => w.id)).toEqual(['warn:PAY-29:q']);
    expect((await rovo.getLiveWarnings('PAY', 'pay-29')).map((w) => w.id)).toEqual(['warn:PAY-29:q']);
    await rovo.startAnalysis!(found!);
    expect(pushed).toHaveLength(1);
    const parsed = await import('../jobs').then((m) => m.parseJobEvent(pushed[0])!);
    expect((await getJob(store, parsed.jobId))?.state).toBe('queued');
  });
});
