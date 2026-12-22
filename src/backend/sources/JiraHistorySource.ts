/**
 * Live Atlassian history source: Jira issues/changelog/comments/links + linked Confluence
 * page versions and comments, normalised into the shared Timeline shape.
 *
 * The HTTP client is injectable so tests never touch a real site. In Forge, asApp() read access is
 * used; comments are truncated to 2,000 chars and never logged.
 */
import type {
  BoardColumn,
  IssueSnapshot,
  Person,
  ReleaseRef,
  ReleaseSummary,
  Timeline,
  TimelineEvent,
  TimelineEventType,
} from '../../shared/types';
import {
  columnsFromStatuses,
  computeFellBehindDay,
  DAY_MS,
  isDoneStatus,
  round,
} from '../timeline';
import type { HistorySource } from './HistorySource';

export type AtlassianProduct = 'jira' | 'confluence';

export interface AtlassianResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export interface AtlassianClient {
  request(product: AtlassianProduct, method: string, path: string, body?: unknown): Promise<unknown>;
  getSiteUrl(): Promise<string | undefined>;
}

export class ApiError extends Error {
  readonly product: AtlassianProduct;
  readonly status: number;
  readonly method: string;
  readonly path: string;

  constructor(
    product: AtlassianProduct,
    method: string,
    path: string,
    status: number,
    detail: string,
  ) {
    super(`${product} ${method} ${path.split('?')[0]} -> ${status}: ${detail.slice(0, 240)}`);
    this.name = 'ApiError';
    this.product = product;
    this.method = method;
    this.path = path;
    this.status = status;
  }
}

/** Real Forge client using asApp(). Paths are static internal paths built with encoded params. */
export function forgeAtlassianClient(opts: { siteUrl?: string } = {}): AtlassianClient {
  let siteUrl = opts.siteUrl;
  const client: AtlassianClient = {
    async request(product, method, path, body) {
      const { default: api, assumeTrustedRoute } = await import('@forge/api');
      const route = assumeTrustedRoute(path);
      const init = {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      };
      const res: AtlassianResponseLike =
        product === 'jira'
          ? await api.asApp().requestJira(route, init)
          : await api.asApp().requestConfluence(route, init);
      const text = await res.text();
      if (!res.ok) {
        throw new ApiError(product, method, path, res.status, text);
      }
      if (!text) return undefined;
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    },
    async getSiteUrl() {
      if (siteUrl) return siteUrl.replace(/\/$/, '');
      const info = (await client.request('jira', 'GET', '/rest/api/3/serverInfo')) as
        | { baseUrl?: unknown }
        | undefined;
      if (typeof info?.baseUrl === 'string') {
        siteUrl = info.baseUrl.replace(/\/$/, '');
      }
      return siteUrl;
    },
  };
  return client;
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function trimText(text: string, max = 2000): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max) : t;
}

interface RawUser {
  accountId?: string;
  displayName?: string;
  name?: string;
  avatarUrls?: Record<string, string>;
}

interface RawVersion {
  id?: string;
  name?: string;
  description?: string;
  released?: boolean;
  releaseDate?: string;
  startDate?: string;
  projectId?: number;
}

interface RawIssueLink {
  id?: string;
  type?: { name?: string; inward?: string; outward?: string };
  inwardIssue?: { key?: string };
  outwardIssue?: { key?: string };
}

interface RawComment {
  id?: string;
  author?: RawUser;
  body?: unknown;
  created?: string;
  updated?: string;
}

interface RawHistoryItem {
  field?: string;
  fieldtype?: string;
  fieldId?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: string | null;
}

interface RawHistory {
  id?: string;
  created?: string;
  author?: RawUser;
  items?: RawHistoryItem[];
}

interface RawJiraIssue {
  id?: string;
  key: string;
  self?: string;
  fields?: {
    summary?: string;
    issuetype?: { name?: string };
    status?: { name?: string };
    assignee?: RawUser | null;
    creator?: RawUser | null;
    created?: string;
    updated?: string;
    resolutiondate?: string | null;
    labels?: string[];
    issuelinks?: RawIssueLink[];
    comment?: { comments?: RawComment[]; total?: number };
    [k: string]: unknown;
  };
  changelog?: { histories?: RawHistory[]; total?: number };
}

interface EnrichedIssue {
  raw: RawJiraIssue;
  key: string;
  comments: RawComment[];
  histories: RawHistory[];
  pageIds: string[];
  blockedBy: string[];
}

interface RawRemoteLink {
  url?: string;
  object?: { url?: string; title?: string };
}

interface RawPage {
  id?: string;
  title?: string;
  createdAt?: string;
  authorId?: string;
  author?: RawUser;
  version?: {
    number?: number;
    createdAt?: string;
    authorId?: string;
    author?: RawUser;
    message?: string;
  };
}

interface RawPageVersion {
  number?: number;
  createdAt?: string;
  authorId?: string;
  author?: RawUser;
  message?: string;
}

interface RawPageComment {
  id?: string;
  parentCommentId?: string;
  createdAt?: string;
  authorId?: string;
  author?: RawUser;
  version?: {
    createdAt?: string;
    authorId?: string;
    author?: RawUser;
  };
  body?: {
    storage?: { value?: string };
    atlas_doc_format?: { value?: string };
    view?: { value?: string };
  };
}

export function adfToText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';

  const walk = (node: unknown): string => {
    if (typeof node === 'string') return node;
    const n = obj(node);
    if (!n) return '';
    const type = str(n.type);
    if (type === 'text') return typeof n.text === 'string' ? n.text : '';
    if (type === 'hardBreak') return '\n';
    if (type === 'mention') {
      const attrs = obj(n.attrs);
      return str(attrs?.text) ?? str(attrs?.id) ?? '';
    }
    if (type === 'emoji') {
      const attrs = obj(n.attrs);
      return str(attrs?.text) ?? str(attrs?.shortName) ?? '';
    }
    if (type === 'inlineCard' || type === 'blockCard' || type === 'embedCard') {
      const attrs = obj(n.attrs);
      return str(attrs?.url) ?? '';
    }
    if (type === 'rule') return '\n';
    const children = arr(n.content).map(walk).join('');
    if (
      type === 'paragraph' ||
      type === 'heading' ||
      type === 'listItem' ||
      type === 'blockquote' ||
      type === 'panel' ||
      type === 'codeBlock' ||
      type === 'tableRow' ||
      type === 'expand'
    ) {
      return `${type === 'listItem' ? '- ' : ''}${children}\n`;
    }
    return children;
  };

  return walk(value)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function decodeEntities(html: string): string {
  return html
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

export function htmlToText(html: string): string {
  const withoutBlocks = html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '- ')
    .replace(/<\s*\/\s*(p|div|li|h[1-6]|tr|blockquote|pre|table)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withoutBlocks)
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Extract a Confluence page id from a remote link URL. Returns undefined for non-page links. */
export function confluencePageIdFromUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const url = new URL(rawUrl);
    const pageParam = url.searchParams.get('pageId');
    if (pageParam && /^\d+$/.test(pageParam)) return pageParam;
    if (!/\/wiki(?:\/|$)/i.test(url.pathname)) return undefined;
    const match = /\/pages\/(\d+)(?:\/|$)/i.exec(url.pathname);
    return match?.[1];
  } catch {
    return undefined;
  }
}

/** Jira issue links that mean "this issue is blocked by <key>". */
export function blockedByFromLinks(links: RawIssueLink[] | undefined): string[] {
  const out: string[] = [];
  const add = (key: string | undefined) => {
    if (key && !out.includes(key)) out.push(key);
  };
  for (const link of links ?? []) {
    const type = link.type;
    const inward = type?.inward ?? '';
    const outward = type?.outward ?? '';
    const looksBlocking =
      /block/i.test(type?.name ?? '') || /blocked/i.test(inward) || /blocked/i.test(outward);
    if (!looksBlocking) continue;
    if (link.inwardIssue?.key && /blocked\s*by/i.test(inward)) add(link.inwardIssue.key);
    else if (link.outwardIssue?.key && /blocked\s*by/i.test(outward)) add(link.outwardIssue.key);
    else if (link.inwardIssue?.key && /^(block|blocks|blocker)$/i.test(type?.name ?? '')) {
      add(link.inwardIssue.key);
    }
  }
  return out;
}

function dateOnlyIso(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00Z`;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString().replace('.000Z', 'Z') : undefined;
}

function earliestIso(values: Array<string | undefined>): string | undefined {
  let best: { iso: string; ms: number } | undefined;
  for (const v of values) {
    const iso = dateOnlyIso(v);
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!best || ms < best.ms) best = { iso, ms };
  }
  return best?.iso;
}

function latestIso(values: Array<string | undefined>): string | undefined {
  let best: { iso: string; ms: number } | undefined;
  for (const v of values) {
    const iso = dateOnlyIso(v);
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (!best || ms > best.ms) best = { iso, ms };
  }
  return best?.iso;
}

function jqlQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export interface JiraHistorySourceOptions {
  client?: AtlassianClient;
  siteUrl?: string;
  now?: () => Date;
  /** Override custom field id for story points (otherwise looked up by name). */
  storyPointsFieldId?: string;
}

export class JiraHistorySource implements HistorySource {
  readonly name = 'jira' as const;
  private readonly client: AtlassianClient;
  private readonly now: () => Date;
  private readonly fixedStoryPointsField?: string;
  private searchMode: 'new' | 'old' = 'new';
  private storyPointsField: string | null | undefined;
  private siteUrlPromise: Promise<string> | undefined;
  private readonly userCache = new Map<string, Person>();

  constructor(opts: JiraHistorySourceOptions = {}) {
    const client = opts.client ?? forgeAtlassianClient({ siteUrl: opts.siteUrl });
    this.client = client;
    this.now = opts.now ?? (() => new Date());
    this.fixedStoryPointsField = opts.storyPointsFieldId;
  }

  private async siteUrl(): Promise<string> {
    if (!this.siteUrlPromise) {
      this.siteUrlPromise = this.client.getSiteUrl().then((url) => (url ?? '').replace(/\/$/, ''));
    }
    return this.siteUrlPromise;
  }

  private async getVersions(projectKey: string): Promise<RawVersion[]> {
    const base = `/rest/api/3/project/${encodeURIComponent(projectKey)}/versions`;
    const res = await this.client.request('jira', 'GET', `${base}?maxResults=100`);
    if (Array.isArray(res)) return res.filter((v): v is RawVersion => !!obj(v));
    const first = obj(res);
    const values = arr(first?.values).filter((v): v is RawVersion => !!obj(v));
    if (!values.length || first?.isLast !== false) return values;
    let startAt = values.length;
    for (let page = 0; page < 20; page++) {
      const next = await this.client.request(
        'jira',
        'GET',
        `${base}?startAt=${startAt}&maxResults=100`,
      );
      const more = arr(obj(next)?.values).filter((v): v is RawVersion => !!obj(v));
      values.push(...more);
      if (more.length === 0 || obj(next)?.isLast !== false) break;
      startAt += more.length;
    }
    return values;
  }

  private findVersion(versions: RawVersion[], versionRef: string): RawVersion | undefined {
    const ref = versionRef.trim().toLowerCase();
    return (
      versions.find((v) => str(v.id) === versionRef) ??
      versions.find((v) => (str(v.name) ?? '').toLowerCase() === ref) ??
      versions.find((v) => (str(v.name) ?? '').toLowerCase().replace(/^v/, '') === ref.replace(/^v/, ''))
    );
  }

  private async resolveStoryPointsField(): Promise<string | undefined> {
    if (this.fixedStoryPointsField) return this.fixedStoryPointsField;
    if (this.storyPointsField !== undefined) return this.storyPointsField ?? undefined;
    try {
      const res = await this.client.request('jira', 'GET', '/rest/api/3/field');
      const match = arr(res)
        .map(obj)
        .find((f) => {
          const name = str(f?.name) ?? '';
          const clauses = arr(f?.clauseNames).map(str);
          return (
            /^(story points?|story point estimate|story points estimate)$/i.test(name) ||
            clauses.includes('storyPoints')
          );
        });
      this.storyPointsField = str(match?.id) ?? null;
    } catch {
      this.storyPointsField = null;
    }
    return this.storyPointsField ?? undefined;
  }

  private async searchIssues(jql: string, fields: string[]): Promise<RawJiraIssue[]> {
    const fieldList = fields.join(',');
    if (this.searchMode === 'new') {
      try {
        const issues: RawJiraIssue[] = [];
        let nextPageToken: string | undefined;
        for (let page = 0; page < 100; page++) {
          const qs = new URLSearchParams({
            jql,
            fields: fieldList,
            expand: 'changelog',
            maxResults: '100',
          });
          if (nextPageToken) qs.set('nextPageToken', nextPageToken);
          const res = await this.client.request('jira', 'GET', `/rest/api/3/search/jql?${qs}`);
          const body = obj(res);
          if (!body) throw new ApiError('jira', 'GET', '/rest/api/3/search/jql', 500, 'Invalid JSON');
          const got = arr(body.issues).filter((i): i is RawJiraIssue => {
            const o = obj(i);
            return !!o && typeof o.key === 'string';
          });
          issues.push(...got);
          nextPageToken = str(body.nextPageToken);
          if (!nextPageToken || got.length === 0) break;
        }
        return issues;
      } catch (err) {
        if (!(err instanceof ApiError) || ![400, 404, 405, 410, 501].includes(err.status)) {
          throw err;
        }
        this.searchMode = 'old';
      }
    }
    const issues: RawJiraIssue[] = [];
    let startAt = 0;
    for (let page = 0; page < 100; page++) {
      const qs = new URLSearchParams({
        jql,
        fields: fieldList,
        expand: 'changelog',
        startAt: String(startAt),
        maxResults: '100',
      });
      const res = await this.client.request('jira', 'GET', `/rest/api/3/search?${qs}`);
      const body = obj(res);
      if (!body) throw new ApiError('jira', 'GET', '/rest/api/3/search', 500, 'Invalid JSON');
      const got = arr(body.issues).filter((i): i is RawJiraIssue => {
        const o = obj(i);
        return !!o && typeof o.key === 'string';
      });
      issues.push(...got);
      const total = num(body.total) ?? issues.length;
      if (got.length === 0 || issues.length >= total) break;
      startAt += got.length;
    }
    return issues;
  }

  private async fetchComments(key: string, issue: RawJiraIssue): Promise<RawComment[]> {
    try {
      const comments: RawComment[] = [];
      let startAt = 0;
      for (let page = 0; page < 100; page++) {
        const res = await this.client.request(
          'jira',
          'GET',
          `/rest/api/3/issue/${encodeURIComponent(key)}/comment?startAt=${startAt}&maxResults=100`,
        );
        const body = obj(res);
        const got = arr(body?.comments).filter((c): c is RawComment => !!obj(c));
        comments.push(...got);
        const total = num(body?.total) ?? comments.length;
        if (got.length === 0 || comments.length >= total) break;
        startAt += got.length;
      }
      return comments;
    } catch {
      return arr(issue.fields?.comment?.comments).filter((c): c is RawComment => !!obj(c));
    }
  }

  private async fetchChangelog(key: string, issue: RawJiraIssue): Promise<RawHistory[]> {
    const inline = arr(issue.changelog?.histories).filter((h): h is RawHistory => !!obj(h));
    const total = num(issue.changelog?.total) ?? inline.length;
    if (inline.length >= total && inline.length > 0) return this.sortHistories(inline);
    try {
      const all: RawHistory[] = [...inline];
      let startAt = 0;
      for (let page = 0; page < 100; page++) {
        const res = await this.client.request(
          'jira',
          'GET',
          `/rest/api/3/issue/${encodeURIComponent(key)}/changelog?startAt=${startAt}&maxResults=100`,
        );
        const body = obj(res);
        const got = arr(body?.values ?? body?.histories).filter(
          (h): h is RawHistory => !!obj(h),
        );
        all.push(...got);
        const isLast = body?.isLast === true;
        const expected = num(body?.total);
        if (got.length === 0 || isLast || (expected !== undefined && all.length >= expected)) break;
        startAt += got.length;
      }
      const seen = new Set<string>();
      const deduped: RawHistory[] = [];
      for (const h of all) {
        const k = str(h.id) ?? `${h.created ?? ''}:${JSON.stringify(h.items ?? [])}`;
        if (seen.has(k)) continue;
        seen.add(k);
        deduped.push(h);
      }
      return this.sortHistories(deduped);
    } catch {
      return this.sortHistories(inline);
    }
  }

  private sortHistories(histories: RawHistory[]): RawHistory[] {
    return [...histories].sort(
      (a, b) =>
        (Date.parse(a.created ?? '') || 0) - (Date.parse(b.created ?? '') || 0) ||
        (str(a.id) ?? '').localeCompare(str(b.id) ?? ''),
    );
  }

  private async fetchRemoteLinks(key: string): Promise<string[]> {
    try {
      const res = await this.client.request(
        'jira',
        'GET',
        `/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`,
      );
      const list = Array.isArray(res)
        ? res
        : arr(obj(res)?.remoteLinks ?? obj(res)?.values);
      const pageIds: string[] = [];
      for (const raw of list) {
        const link = obj(raw) as RawRemoteLink | undefined;
        const url = str(link?.object?.url) ?? str(link?.url);
        const pageId = confluencePageIdFromUrl(url);
        if (pageId && !pageIds.includes(pageId)) pageIds.push(pageId);
      }
      return pageIds;
    } catch {
      return [];
    }
  }

  private async personFromRaw(user: RawUser | undefined, fallbackId?: string): Promise<Person> {
    const accountId = str(user?.accountId) ?? str(fallbackId) ?? 'unknown';
    const displayName = str(user?.displayName) ?? str(user?.name);
    const avatar = user?.avatarUrls?.['48x48'] ?? user?.avatarUrls?.['32x32'];
    if (displayName) {
      const person: Person = { accountId, displayName, ...(avatar ? { avatarUrl: avatar } : {}) };
      this.userCache.set(accountId, person);
      return person;
    }
    return this.resolveAccount(accountId);
  }

  private async resolveAccount(accountId: string): Promise<Person> {
    const cached = this.userCache.get(accountId);
    if (cached) return cached;
    try {
      const res = await this.client.request(
        'jira',
        'GET',
        `/rest/api/3/user?accountId=${encodeURIComponent(accountId)}`,
      );
      const user = obj(res) as RawUser | undefined;
      const displayName = str(user?.displayName) ?? str(user?.name) ?? accountId;
      const avatar = user?.avatarUrls?.['48x48'] ?? user?.avatarUrls?.['32x32'];
      const person: Person = {
        accountId: str(user?.accountId) ?? accountId,
        displayName,
        ...(avatar ? { avatarUrl: avatar } : {}),
      };
      this.userCache.set(accountId, person);
      return person;
    } catch {
      const person: Person = { accountId, displayName: accountId };
      this.userCache.set(accountId, person);
      return person;
    }
  }

  private async confluencePaged(path: string): Promise<unknown[]> {
    const out: unknown[] = [];
    let next: string | undefined = path;
    const seen = new Set<string>();
    for (let page = 0; page < 100 && next; page++) {
      if (seen.has(next)) break;
      seen.add(next);
      const res = await this.client.request('confluence', 'GET', next);
      const body = obj(res);
      const results = arr(body?.results);
      out.push(...results);
      const links = obj(body?._links);
      let nextLink = str(links?.next);
      if (!nextLink) break;
      if (/^https?:\/\//i.test(nextLink)) {
        const u = new URL(nextLink);
        nextLink = `${u.pathname}${u.search}`;
      } else if (!nextLink.startsWith('/')) {
        nextLink = `/wiki/${nextLink}`;
      }
      next = nextLink;
    }
    return out;
  }

  private async fetchPageEvents(pageId: string): Promise<TimelineEvent[]> {
    const site = await this.siteUrl();
    const baseUrl = `${site}/wiki/pages/viewpage.action?pageId=${pageId}`;
    let page: RawPage | undefined;
    try {
      const res = await this.client.request(
        'confluence',
        'GET',
        `/wiki/api/v2/pages/${encodeURIComponent(pageId)}`,
      );
      page = obj(res) as RawPage | undefined;
    } catch {
      return [];
    }
    if (!page) return [];
    const title = str(page.title);
    const events: TimelineEvent[] = [];
    let versions: RawPageVersion[] = [];
    try {
      const rawVersions = await this.confluencePaged(
        `/wiki/api/v2/pages/${encodeURIComponent(pageId)}/versions?limit=100`,
      );
      versions = rawVersions
        .map((v) => obj(v) as RawPageVersion | undefined)
        .filter((v): v is RawPageVersion => !!v && num(v.number) !== undefined);
    } catch {
      versions = [];
    }
    if (versions.length === 0 && page.version && num(page.version.number) !== undefined) {
      versions = [page.version];
    }
    versions.sort((a, b) => (num(a.number) ?? 0) - (num(b.number) ?? 0));
    for (const v of versions) {
      const number = num(v.number) ?? 1;
      const author = await this.personFromRaw(v.author, str(v.authorId) ?? str(page.authorId));
      const time =
        dateOnlyIso(str(v.createdAt)) ??
        dateOnlyIso(str(page.createdAt)) ??
        dateOnlyIso(str(page.version?.createdAt));
      if (!time) continue;
      const pageIdSafe = str(page.id) ?? pageId;
      const isFirst = number <= 1;
      const type: TimelineEventType = isFirst ? 'page_created' : 'page_edit';
      const event: TimelineEvent = {
        id: `${type}:${pageIdSafe}:${number}`,
        time,
        day: 0,
        type,
        pageId: pageIdSafe,
        ...(title ? { pageTitle: title } : {}),
        author,
        ...(v.message ? { text: trimText(v.message) } : isFirst ? {} : { text: `Version ${number}` }),
        sourceId: String(number),
        url: baseUrl,
      };
      events.push(event);
    }
    const commentPaths = [
      `/wiki/api/v2/pages/${encodeURIComponent(pageId)}/footer-comments?body-format=storage&limit=100`,
      `/wiki/api/v2/pages/${encodeURIComponent(pageId)}/inline-comments?body-format=storage&limit=100`,
    ];
    for (const path of commentPaths) {
      try {
        const rawComments = await this.confluencePaged(path);
        for (const raw of rawComments) {
          const c = obj(raw) as RawPageComment | undefined;
          if (!c) continue;
          const id = str(c.id);
          const time = dateOnlyIso(str(c.createdAt) ?? str(c.version?.createdAt));
          if (!id || !time) continue;
          const author = await this.personFromRaw(
            c.author ?? c.version?.author,
            str(c.authorId) ?? str(c.version?.authorId),
          );
          const storage = str(c.body?.storage?.value);
          let text = storage ? htmlToText(storage) : '';
          if (!text && typeof c.body?.atlas_doc_format?.value === 'string') {
            try {
              text = adfToText(JSON.parse(c.body.atlas_doc_format.value));
            } catch {
              text = htmlToText(c.body.atlas_doc_format.value);
            }
          }
          const pageIdSafe = str(page.id) ?? pageId;
          const parent = str(c.parentCommentId);
          events.push({
            id: `page_comment:${pageIdSafe}:${id}`,
            time,
            day: 0,
            type: 'page_comment',
            pageId: pageIdSafe,
            ...(title ? { pageTitle: title } : {}),
            author,
            text: trimText(text),
            sourceId: id,
            ...(parent
              ? { replyToEventId: `page_comment:${pageIdSafe}:${parent}` }
              : {}),
            url: `${baseUrl}&focusedCommentId=${encodeURIComponent(id)}`,
          });
        }
      } catch {
        // A page may have comments disabled or the endpoint may be unavailable; versions remain.
      }
    }
    return events;
  }

  private storyPointsOf(issue: RawJiraIssue, fieldId: string | undefined): number | undefined {
    if (!fieldId) return undefined;
    return num(issue.fields?.[fieldId]);
  }

  private initialStatusOf(issue: RawJiraIssue, histories: RawHistory[]): string {
    for (const h of histories) {
      for (const item of h.items ?? []) {
        if (this.isStatusItem(item)) {
          const from = str(item.fromString) ?? str(item.from);
          if (from) return from;
          return str(issue.fields?.status?.name) ?? 'To Do';
        }
      }
    }
    return str(issue.fields?.status?.name) ?? 'To Do';
  }

  private isStatusItem(item: RawHistoryItem): boolean {
    const field = (str(item.field) ?? str(item.fieldId) ?? '').toLowerCase();
    return field === 'status' || field === 'statuscategory';
  }

  private isAssigneeItem(item: RawHistoryItem): boolean {
    const field = (str(item.field) ?? str(item.fieldId) ?? '').toLowerCase();
    return field === 'assignee';
  }

  private async summarize(
    projectKey: string,
    version: RawVersion,
    issues: EnrichedIssue[],
    events: TimelineEvent[],
    pageIds: string[],
    live: boolean,
  ): Promise<ReleaseSummary> {
    const versionId = str(version.id) ?? str(version.name) ?? '';
    const name = str(version.name) ?? versionId;
    const startDate =
      earliestIso([
        str(version.startDate),
        ...issues.map((i) => str(i.raw.fields?.created)),
      ]) ?? dateOnlyIso(str(version.releaseDate)) ?? this.now().toISOString();
    const plannedEndDate =
      dateOnlyIso(str(version.releaseDate)) ??
      dateOnlyIso(str(version.startDate)) ??
      startDate;

    const doneTimes: string[] = [];
    for (const issue of issues) {
      const statusEvents = events.filter(
        (e) => e.type === 'status_change' && e.issueKey === issue.key && isDoneStatus(e.to),
      );
      const lastDone = statusEvents.at(-1)?.time;
      if (lastDone) doneTimes.push(lastDone);
      else if (isDoneStatus(str(issue.raw.fields?.status?.name))) {
        const done =
          dateOnlyIso(str(issue.raw.fields?.resolutiondate)) ??
          dateOnlyIso(str(issue.raw.fields?.updated)) ??
          dateOnlyIso(str(issue.raw.fields?.created));
        if (done) doneTimes.push(done);
      }
    }
    const allDone =
      issues.length > 0 &&
      issues.every((i) => isDoneStatus(str(i.raw.fields?.status?.name)));
    let actualEndDate: string | null = null;
    if (!live) {
      if (version.released === true) {
        actualEndDate =
          latestIso([...doneTimes, str(version.releaseDate)]) ??
          dateOnlyIso(str(version.releaseDate)) ??
          this.now().toISOString();
      } else if (allDone) {
        actualEndDate = latestIso(doneTimes) ?? this.now().toISOString();
      }
    }
    let daysLate = 0;
    if (actualEndDate) {
      const raw = (Date.parse(actualEndDate) - Date.parse(plannedEndDate)) / DAY_MS;
      daysLate = Number.isFinite(raw) ? Math.max(0, Math.round(raw * 10) / 10) : 0;
    }
    const statuses = new Set<string>();
    for (const issue of issues) {
      const status = str(issue.raw.fields?.status?.name);
      if (status) statuses.add(status);
    }
    for (const e of events) {
      if (e.type !== 'status_change') continue;
      if (e.from) statuses.add(e.from);
      if (e.to) statuses.add(e.to);
    }
    const columns: BoardColumn[] = columnsFromStatuses(statuses);
    return {
      projectKey: projectKey.toUpperCase(),
      versionId,
      name,
      startDate,
      plannedEndDate,
      actualEndDate,
      daysLate,
      issueKeys: issues.map((i) => i.key),
      confluencePageIds: pageIds,
      columns,
    };
  }

  private async loadIssues(
    projectKey: string,
    version: RawVersion,
  ): Promise<EnrichedIssue[]> {
    const storyField = await this.resolveStoryPointsField();
    const fields = [
      'summary',
      'issuetype',
      'status',
      'assignee',
      'creator',
      'created',
      'updated',
      'resolutiondate',
      'labels',
      'issuelinks',
      'comment',
      ...(storyField ? [storyField] : []),
    ];
    const jql = `project = ${jqlQuote(projectKey)} AND fixVersion = ${jqlQuote(str(version.name) ?? '')} ORDER BY created ASC, key ASC`;
    const rawIssues = await this.searchIssues(jql, fields);
    const out: EnrichedIssue[] = [];
    for (const raw of rawIssues) {
      const key = raw.key;
      const [comments, histories, pageIds] = await Promise.all([
        this.fetchComments(key, raw),
        this.fetchChangelog(key, raw),
        this.fetchRemoteLinks(key),
      ]);
      out.push({
        raw,
        key,
        comments,
        histories,
        pageIds,
        blockedBy: blockedByFromLinks(raw.fields?.issuelinks),
      });
    }
    return out;
  }

  private async buildTimeline(
    projectKey: string,
    ref: string,
    live: boolean,
  ): Promise<Timeline> {
    const site = await this.siteUrl();
    const versions = await this.getVersions(projectKey);
    const version = this.findVersion(versions, ref);
    if (!version) throw new Error(`Jira version ${ref} not found in project ${projectKey}`);
    const issues = await this.loadIssues(projectKey, version);
    const storyField = await this.resolveStoryPointsField();
    const pageIds: string[] = [];
    for (const issue of issues) {
      for (const id of issue.pageIds) if (!pageIds.includes(id)) pageIds.push(id);
    }

    const events: TimelineEvent[] = [];
    const initialIssues: IssueSnapshot[] = [];
    for (const issue of issues) {
      const f = issue.raw.fields ?? {};
      const key = issue.key;
      const url = `${site}/browse/${key}`;
      const createdTime = dateOnlyIso(str(f.created));
      const creator = await this.personFromRaw(
        f.creator ?? f.assignee ?? undefined,
        str((f.creator ?? f.assignee)?.accountId) ?? 'system',
      );
      if (createdTime) {
        events.push({
          id: `issue_created:${key}:0`,
          time: createdTime,
          day: 0,
          type: 'issue_created',
          issueKey: key,
          author: creator,
          ...(str(f.summary) ? { text: trimText(str(f.summary) ?? '') } : {}),
          url,
        });
      }
      let statusCount = 0;
      let assigneeCount = 0;
      for (const history of issue.histories) {
        const time = dateOnlyIso(str(history.created));
        if (!time) continue;
        const author = await this.personFromRaw(
          history.author,
          str(history.author?.accountId) ?? 'system',
        );
        const historyId = str(history.id) ?? `${time}`;
        for (const item of history.items ?? []) {
          if (this.isStatusItem(item)) {
            const from = str(item.fromString) ?? str(item.from);
            const to = str(item.toString) ?? str(item.to);
            if (!to && !from) continue;
            statusCount++;
            events.push({
              id: `status_change:${key}:${historyId}${statusCount > 1 ? `:${statusCount}` : ''}`,
              time,
              day: 0,
              type: 'status_change',
              issueKey: key,
              author,
              ...(from ? { from } : {}),
              ...(to ? { to } : {}),
              url,
            });
          } else if (this.isAssigneeItem(item)) {
            const from = str(item.fromString) ?? str(item.from);
            const to = str(item.toString) ?? str(item.to);
            if (from === to) continue;
            assigneeCount++;
            events.push({
              id: `assignee_change:${key}:${historyId}${assigneeCount > 1 ? `:${assigneeCount}` : ''}`,
              time,
              day: 0,
              type: 'assignee_change',
              issueKey: key,
              author,
              ...(from ? { from } : {}),
              ...(to ? { to } : {}),
              url,
            });
          }
        }
      }
      for (const comment of issue.comments) {
        const cid = str(comment.id);
        const time = dateOnlyIso(str(comment.created));
        if (!cid || !time) continue;
        const author = await this.personFromRaw(comment.author, str(comment.author?.accountId));
        events.push({
          id: `comment:${key}:${cid}`,
          time,
          day: 0,
          type: 'comment',
          issueKey: key,
          author,
          text: trimText(adfToText(comment.body)),
          sourceId: cid,
          url: `${url}?focusedCommentId=${encodeURIComponent(cid)}`,
        });
      }
      const assignee = f.assignee
        ? await this.personFromRaw(f.assignee, str(f.assignee.accountId))
        : undefined;
      const storyPoints = this.storyPointsOf(issue.raw, storyField);
      initialIssues.push({
        issueKey: key,
        summary: str(f.summary) ?? key,
        issueType: str(f.issuetype?.name) ?? 'Task',
        status: this.initialStatusOf(issue.raw, issue.histories),
        ...(assignee ? { assignee } : {}),
        ...(storyPoints !== undefined ? { storyPoints } : {}),
        linkedPageIds: issue.pageIds,
        blockedBy: issue.blockedBy,
        url,
      });
    }

    for (const pageId of pageIds) {
      const pageEvents = await this.fetchPageEvents(pageId);
      events.push(...pageEvents);
    }

    const rawRelease = await this.summarize(
      projectKey,
      version,
      issues,
      events,
      pageIds,
      live,
    );
    // Recompute days/relative times after summary fixes startDate.
    const startMs = Date.parse(rawRelease.startDate);
    for (const e of events) {
      e.day = round((Date.parse(e.time) - startMs) / DAY_MS, 2);
    }
    events.sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
    const fellBehindOnDay = computeFellBehindDay(rawRelease, initialIssues, events);
    return {
      release: rawRelease,
      initialIssues,
      events,
      fellBehindOnDay,
    };
  }

  async listReleases(projectKey: string): Promise<ReleaseSummary[]> {
    const versions = await this.getVersions(projectKey);
    const out: ReleaseSummary[] = [];
    for (const version of versions) {
      const issues = await this.loadIssues(projectKey, version);
      const events: TimelineEvent[] = [];
      const pageIds: string[] = [];
      for (const issue of issues) {
        for (const id of issue.pageIds) if (!pageIds.includes(id)) pageIds.push(id);
        for (const h of issue.histories) {
          const time = dateOnlyIso(str(h.created));
          if (!time) continue;
          for (const item of h.items ?? []) {
            if (!this.isStatusItem(item)) continue;
            const to = str(item.toString) ?? str(item.to);
            if (to) {
              events.push({
                id: `_tmp:${issue.key}:${str(h.id) ?? time}:${to}`,
                time,
                day: 0,
                type: 'status_change',
                issueKey: issue.key,
                author: { accountId: 'system', displayName: 'System' },
                to,
                url: '',
              });
            }
          }
        }
      }
      const summary = await this.summarize(projectKey, version, issues, events, pageIds, false);
      out.push(summary);
    }
    return out;
  }

  async getRelease(projectKey: string, versionId: string): Promise<ReleaseSummary | undefined> {
    const versions = await this.getVersions(projectKey);
    const version = this.findVersion(versions, versionId);
    if (!version) return undefined;
    const issues = await this.loadIssues(projectKey, version);
    const events: TimelineEvent[] = [];
    const pageIds: string[] = [];
    for (const issue of issues) {
      for (const id of issue.pageIds) if (!pageIds.includes(id)) pageIds.push(id);
      for (const h of issue.histories) {
        const time = dateOnlyIso(str(h.created));
        if (!time) continue;
        for (const item of h.items ?? []) {
          if (!this.isStatusItem(item)) continue;
          const to = str(item.toString) ?? str(item.to);
          if (to) {
            events.push({
              id: `_tmp:${issue.key}:${str(h.id) ?? time}:${to}`,
              time,
              day: 0,
              type: 'status_change',
              issueKey: issue.key,
              author: { accountId: 'system', displayName: 'System' },
              to,
              url: '',
            });
          }
        }
      }
    }
    return this.summarize(projectKey, version, issues, events, pageIds, false);
  }

  async getTimeline(projectKey: string, versionId: string): Promise<Timeline> {
    return this.buildTimeline(projectKey, versionId, false);
  }

  /** Live watch mode: latest unreleased version with issues; actualEndDate stays null. */
  async getLiveTimeline(projectKey: string, now?: Date): Promise<Timeline | undefined> {
    void now;
    const versions = await this.getVersions(projectKey);
    const active = versions
      .filter((v) => v.released !== true)
      .sort((a, b) => (num(b.id) ?? 0) - (num(a.id) ?? 0));
    let lastError: unknown;
    let attempted = 0;
    for (const version of active) {
      const ref = str(version.id) ?? str(version.name);
      if (!ref) continue;
      attempted++;
      try {
        const timeline = await this.buildTimeline(projectKey, ref, true);
        if (timeline.release.issueKeys.length > 0) return timeline;
      } catch (err) {
        lastError = err;
      }
    }
    // Never let a permissions/API failure look like "nothing is at risk".
    if (lastError && attempted > 0) throw lastError;
    return undefined;
  }

  versionRefOf(projectKey: string, versionId: string): Promise<ReleaseRef | undefined> {
    return this.getVersions(projectKey).then((versions) => {
      const v = this.findVersion(versions, versionId);
      if (!v) return undefined;
      const id = str(v.id) ?? str(v.name) ?? '';
      return { projectKey: projectKey.toUpperCase(), versionId: id, name: str(v.name) ?? id };
    });
  }
}

export function createJiraHistorySource(opts: JiraHistorySourceOptions = {}): JiraHistorySource {
  return new JiraHistorySource(opts);
}
