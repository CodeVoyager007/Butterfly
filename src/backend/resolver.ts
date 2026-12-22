/**
 * Resolver handlers for both Custom UI pages, the Rovo ask endpoint, and the Confluence
 * retrospective page request. Canonical resolver names return the ResolverResponse<T> envelope;
 * aliases used by the current frontend (`getReleaseAnalysis`, `openSourceLink`,
 * `requestConfluenceApproval`) do too, while `askRovo` returns the raw { answer, sources } shape.
 */
import type {
  AnalysisJobStatus,
  AnalysisResult,
  ErrorCode,
  ReleaseRef,
  ReleaseSummary,
  ResolverResponse,
  SourceLink,
  Timeline,
  WatchWarning,
  WhatIfResult,
} from '../shared/types';
import { ALGORITHM_VERSION, STORAGE_KEYS } from '../shared/types';
import {
  forgeLlmClient,
  forgeWriter,
  type AtlassianWriter,
  type LlmClient,
} from '../ai';
import { createAnalysisJob, type Labeler, type QueueLike } from './jobs';
import { buildSchedule, computeWhatIf } from './whatIf';
import { detectWaits } from './waits';
import { createFixtureHistorySource } from './sources/FixtureHistorySource';
import { createJiraHistorySource } from './sources/JiraHistorySource';
import type { HistorySource } from './sources/HistorySource';
import {
  watchEnabled,
  getAnalysis,
  getIssueWarnings,
  getJob,
  getLabels,
  getProjectWarnings,
  getSettings,
  getTimeline as getStoredTimeline,
  dismissWarning as dismissStoredWarning,
  forgeStore,
  MemoryStore,
  type KeyValueStore,
  type StoredAnalysis,
} from './storage';

export interface BackendDeps {
  store: KeyValueStore;
  source: HistorySource;
  queue?: QueueLike;
  llm?: LlmClient;
  labeler?: Labeler;
  writer?: AtlassianWriter;
  canManageWatch?: (key: string) => Promise<boolean>;
  log?: (msg: string) => void;
  now?: () => Date;
  defaultProjectKey?: string;
  confluenceSpaceKey?: string;
}

export interface ApprovalResult {
  approvalId: string;
  pageUrl: string;
  status: 'created';
  message: string;
}

export interface WhatIfResponse extends WhatIfResult {
  projectedEndDate: string;
  affectedIssues: string[];
  explanation?: string;
  sourceLinks: SourceLink[];
}

export interface RovoAnswer {
  answer: string;
  sources: Array<{ label: string; url: string }>;
}

type HandlerResult<T> = Promise<ResolverResponse<T>>;

export interface BackendHandlers {
  getWatchMode: (payload: unknown, context?: unknown) => HandlerResult<boolean>;
  setWatchMode: (payload: unknown, context?: unknown) => HandlerResult<boolean>;
  listReleases: (payload: unknown, context?: unknown) => HandlerResult<ReleaseSummary[]>;
  startAnalysis: (payload: unknown, context?: unknown) => HandlerResult<AnalysisJobStatus>;
  getJobStatus: (payload: unknown, context?: unknown) => HandlerResult<AnalysisJobStatus>;
  getTimeline: (payload: unknown, context?: unknown) => HandlerResult<Timeline>;
  getFindings: (payload: unknown, context?: unknown) => HandlerResult<AnalysisResult>;
  getWhatIf: (payload: unknown, context?: unknown) => HandlerResult<WhatIfResponse>;
  getIssueWarnings: (payload: unknown, context?: unknown) => HandlerResult<WatchWarning[]>;
  dismissWarning: (payload: unknown, context?: unknown) => HandlerResult<{ ok: true }>;
  getReleaseAnalysis: (payload: unknown, context?: unknown) => HandlerResult<AnalysisResult>;
  openSourceLink: (payload: unknown, context?: unknown) => HandlerResult<{ url: string }>;
  requestConfluenceApproval: (
    payload: unknown,
    context?: unknown,
  ) => HandlerResult<ApprovalResult>;
  askRovo: (payload: unknown, context?: unknown) => Promise<RovoAnswer>;
}

class HandlerError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'HandlerError';
    this.code = code;
  }
}

type Rec = Record<string, unknown>;

function rec(value: unknown): Rec {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function errorFrom(err: unknown): { code: ErrorCode; message: string } {
  if (err instanceof HandlerError) return { code: err.code, message: err.message };
  const status = (err as { status?: number })?.status;
  if (status === 401 || status === 403) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Butterfly does not have permission to access this Jira or Confluence data.',
    };
  }
  if (status === 404) {
    return { code: 'NOT_FOUND', message: 'The requested Jira or Confluence item was not found.' };
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      message: 'Atlassian is rate limiting requests right now. Please try again shortly.',
    };
  }
  if ((err as { name?: string })?.name === 'LlmError') {
    return {
      code: 'LLM_FAILED',
      message: 'Butterfly could not reach the LLM right now. Please try again.',
    };
  }
  return {
    code: 'INTERNAL',
    message: 'Butterfly could not complete this request. Please try again.',
  };
}

function contextProjectKey(context: unknown): string | undefined {
  const c = rec(context);
  const ext = rec(c.extension);
  const candidates = [
    c.projectKey,
    rec(c.project).key,
    ext.projectKey,
    rec(ext.project).key,
  ];
  for (const candidate of candidates) {
    const key = text(candidate);
    if (key) return key.toUpperCase();
  }
  const issueKey = contextIssueKey(context);
  if (issueKey?.includes('-')) return issueKey.split('-')[0].toUpperCase();
  return undefined;
}

function contextIssueKey(context: unknown): string | undefined {
  const c = rec(context);
  const ext = rec(c.extension);
  const candidates = [c.issueKey, rec(c.issue).key, ext.issueKey, rec(ext.issue).key];
  for (const candidate of candidates) {
    const key = text(candidate);
    if (key) return key.toUpperCase();
  }
  return undefined;
}

function normalizeVersion(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .replace(/^(release|version|ver)\s*/, '')
    .replace(/^v\s*/, '')
    .trim();
}

function releaseMatches(release: ReleaseSummary, want: string): boolean {
  return (
    want === release.versionId ||
    want === release.name ||
    normalizeVersion(want) === normalizeVersion(release.name)
  );
}

function cleanAnalysis(stored: StoredAnalysis): AnalysisResult {
  return {
    release: stored.release,
    waitingMap: stored.waitingMap,
    findings: stored.findings,
    analyzedAt: stored.analyzedAt,
    algorithmVersion: stored.algorithmVersion,
  };
}

function isValidIssueKey(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(value);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function inlineMarkdown(escaped: string): string {
  let out = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    if (!/^(https?:\/\/|\/)/i.test(url)) return label;
    return `<a href="${url}">${label}</a>`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  return out;
}

export function markdownToStorageHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let listType: 'ul' | 'ol' | undefined;
  let paragraph: string[] = [];

  const closeParagraph = () => {
    if (paragraph.length === 0) return;
    html.push(`<p>${paragraph.map(inlineMarkdown).join('<br/>')}</p>`);
    paragraph = [];
  };
  const closeList = () => {
    if (!listType) return;
    html.push(`</${listType}>`);
    listType = undefined;
  };
  const openList = (type: 'ul' | 'ol') => {
    closeParagraph();
    if (listType !== type) {
      closeList();
      html.push(`<${type}>`);
      listType = type;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      closeParagraph();
      closeList();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      closeParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMarkdown(escapeXml(heading[2]))}</h${level}>`);
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    if (bullet) {
      openList('ul');
      html.push(`<li>${inlineMarkdown(escapeXml(bullet[1]))}</li>`);
      continue;
    }
    const numbered = /^\d+\.\s+(.*)$/.exec(trimmed);
    if (numbered) {
      openList('ol');
      html.push(`<li>${inlineMarkdown(escapeXml(numbered[1]))}</li>`);
      continue;
    }
    closeList();
    paragraph.push(escapeXml(trimmed));
  }
  closeParagraph();
  closeList();
  return html.join('\n');
}

export function createBackendHandlers(deps: BackendDeps): BackendHandlers {
  const log = deps.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const defaultProject = () =>
    (deps.defaultProjectKey ?? process.env.BUTTERFLY_PROJECT_KEY ?? 'PAY').toUpperCase();

  const projectKeyFor = (p: Rec, context?: unknown): string =>
    (contextProjectKey(context) ?? text(p.projectKey) ?? defaultProject()).toUpperCase();

  const versionFor = (p: Rec): string | undefined => {
    const nested = rec(p.release);
    return (
      text(p.versionId) ??
      text(p.releaseId) ??
      text(nested.versionId) ??
      text(p.version) ??
      text(p.name) ??
      text(nested.name)
    );
  };

  const resolveRelease = async (
    projectKey: string,
    versionId: string | undefined,
    name?: string,
  ): Promise<ReleaseSummary | undefined> => {
    const wanted = [versionId, name].filter((v): v is string => !!v);
    if (wanted.length === 0) return undefined;
    const settings = await getSettings(deps.store, projectKey);
    const stored = (settings.releases ?? []).find((r) =>
      wanted.some((w) => releaseMatches(r, w)),
    );
    if (stored) return stored;
    return deps.source.getRelease(projectKey, versionId ?? name ?? '');
  };

  const loadAnalysis = async (
    p: Rec,
    context?: unknown,
  ): Promise<{ stored: StoredAnalysis; release: ReleaseSummary }> => {
    const projectKey = projectKeyFor(p, context);
    const versionId = versionFor(p);
    if (!versionId) {
      throw new HandlerError('NOT_FOUND', 'Choose a release first.');
    }
    const direct = await getAnalysis(deps.store, projectKey, versionId);
    if (direct) {
      if (direct.algorithmVersion !== ALGORITHM_VERSION) {
        throw new HandlerError(
          'NOT_ANALYZED_YET',
          `Butterfly needs to re-analyse ${direct.release.name} with the current algorithm. Start an analysis first.`,
        );
      }
      return { stored: direct, release: direct.release };
    }
    const release = await resolveRelease(projectKey, versionId, text(p.name));
    if (!release) {
      throw new HandlerError('NOT_FOUND', `Release ${versionId} was not found in ${projectKey}.`);
    }
    const stored =
      (await getAnalysis(deps.store, release.projectKey, release.versionId)) ??
      (release.versionId !== versionId
        ? await getAnalysis(deps.store, projectKey, release.versionId)
        : undefined);
    if (!stored) {
      throw new HandlerError(
        'NOT_ANALYZED_YET',
        `Butterfly has not analysed ${release.projectKey} ${release.name} yet. Start an analysis first.`,
      );
    }
    if (stored.algorithmVersion !== ALGORITHM_VERSION) {
      throw new HandlerError(
        'NOT_ANALYZED_YET',
        `Butterfly needs to re-analyse ${release.name} with the current algorithm. Start an analysis first.`,
      );
    }
    return { stored, release };
  };

  const wrap = async <T>(label: string, fn: () => Promise<ResolverResponse<T>>): Promise<ResolverResponse<T>> => {
    try {
      return await fn();
    } catch (err) {
      const info = errorFrom(err);
      log(
        `resolver ${label} failed (${info.code}): ${err instanceof Error ? err.message.slice(0, 240) : String(err)}`,
      );
      return { ok: false, error: info };
    }
  };

  const handlers: BackendHandlers = {
    getWatchMode: (payload, context) =>
      wrap('getWatchMode', async () => ({
        ok: true, data: await watchEnabled(deps.store, projectKeyFor(rec(payload), context)),
      })),
    setWatchMode: (payload, context) =>
      wrap('setWatchMode', async () => {
        const key = contextProjectKey(context);
        const enabled = rec(payload).enabled;
        if (!key || typeof enabled !== 'boolean' || !(await deps.canManageWatch?.(key))) {
          throw new HandlerError('PERMISSION_DENIED', 'A Jira project administrator can change Watch mode.');
        }
        await deps.store.set(STORAGE_KEYS.watchEnabled(key), enabled);
        return { ok: true, data: enabled };
      }),
    listReleases: (payload, context) =>
      wrap('listReleases', async () => {
        const p = rec(payload);
        const projectKey = projectKeyFor(p, context);
        const releases = await deps.source.listReleases(projectKey);
        return { ok: true, data: releases };
      }),

    startAnalysis: (payload, context) =>
      wrap('startAnalysis', async () => {
        if (!deps.queue) {
          throw new HandlerError('INTERNAL', 'Analysis queue is not configured.');
        }
        const p = rec(payload);
        const projectKey = projectKeyFor(p, context);
        const versionId = versionFor(p);
        if (!versionId) throw new HandlerError('NOT_FOUND', 'Choose a release first.');
        const release = await resolveRelease(projectKey, versionId, text(rec(p.release).name) ?? text(p.name));
        const target: ReleaseRef = release
          ? { projectKey: release.projectKey, versionId: release.versionId, name: release.name }
          : (() => {
              throw new HandlerError('NOT_FOUND', `Release ${versionId} was not found in ${projectKey}.`);
            })();
        const job = await createAnalysisJob(deps.store, target, {
          queue: deps.queue,
          force: p.force === true,
          now: now(),
        });
        return { ok: true, data: job };
      }),

    getJobStatus: (payload, context) =>
      wrap('getJobStatus', async () => {
        void context;
        const p = rec(payload);
        const jobId = text(p.jobId);
        if (!jobId) throw new HandlerError('NOT_FOUND', 'Analysis job id is required.');
        const job = await getJob(deps.store, jobId);
        if (!job) throw new HandlerError('NOT_FOUND', 'Analysis job not found.');
        return { ok: true, data: job };
      }),

    getTimeline: (payload, context) =>
      wrap('getTimeline', async () => {
        const p = rec(payload);
        const projectKey = projectKeyFor(p, context);
        const versionId = versionFor(p);
        if (!versionId) throw new HandlerError('NOT_FOUND', 'Choose a release first.');
        const cached = await getStoredTimeline(deps.store, projectKey, versionId);
        if (cached) return { ok: true, data: cached };
        const release = await resolveRelease(projectKey, versionId, text(p.name));
        if (release && release.versionId !== versionId) {
          const cachedResolved = await getStoredTimeline(
            deps.store,
            release.projectKey,
            release.versionId,
          );
          if (cachedResolved) return { ok: true, data: cachedResolved };
        }
        const timeline = await deps.source.getTimeline(projectKey, versionId);
        return { ok: true, data: timeline };
      }),

    getFindings: (payload, context) =>
      wrap('getFindings', async () => {
        const { stored } = await loadAnalysis(rec(payload), context);
        return { ok: true, data: cleanAnalysis(stored) };
      }),

    getReleaseAnalysis: (payload, context) =>
      wrap('getReleaseAnalysis', async () => {
        const { stored } = await loadAnalysis(rec(payload), context);
        return { ok: true, data: cleanAnalysis(stored) };
      }),

    getWhatIf: (payload, context) =>
      wrap('getWhatIf', async () => {
        const p = rec(payload);
        const waitId = text(p.waitId);
        if (!waitId) throw new HandlerError('NOT_FOUND', 'Choose a wait to test.');
        const { stored } = await loadAnalysis(p, context);
        const wait = stored.waitingMap?.waits?.find((w) => w.id === waitId);
        let result: WhatIfResult | undefined = stored.whatIfs?.[waitId];
        if (!result) {
          const timeline = await getStoredTimeline(
            deps.store,
            stored.release.projectKey,
            stored.release.versionId,
          );
          if (timeline) {
            const labels = (await getLabels(deps.store, stored.release.projectKey, stored.release.versionId)) ?? [];
            const detected = detectWaits(timeline, labels, { now: new Date(stored.analyzedAt) });
            const freshWait = detected.find((w) => w.id === waitId);
            if (freshWait) {
              result = computeWhatIf(
                timeline,
                detected,
                waitId,
                buildSchedule(timeline, detected),
                new Date(stored.analyzedAt),
              );
            }
          }
        }
        if (!wait && !result) {
          throw new HandlerError('NOT_FOUND', 'That wait is not part of this release.');
        }
        if (!result) {
          throw new HandlerError('INTERNAL', 'Could not calculate this what-if scenario.');
        }
        const finding = stored.findings.find((f) => f.waitId === waitId);
        const response: WhatIfResponse = {
          ...result,
          projectedEndDate: result.newEndDate,
          affectedIssues: wait?.heldIssueKeys ?? finding?.heldIssueKeys ?? [],
          ...(finding?.explanation ? { explanation: finding.explanation } : {}),
          sourceLinks: finding?.sourceLinks ?? [],
        };
        return { ok: true, data: response };
      }),

    getIssueWarnings: (payload, context) =>
      wrap('getIssueWarnings', async () => {
        const p = rec(payload);
        const project = contextProjectKey(context);
        if (project && !(await watchEnabled(deps.store, project))) return { ok: true, data: [] };
        const issueKey = (contextIssueKey(context) ?? text(p.issueKey))?.toUpperCase();
        if (issueKey) {
          if (!isValidIssueKey(issueKey)) return { ok: true, data: [] };
          const warnings = await getIssueWarnings(deps.store, issueKey);
          return { ok: true, data: warnings.filter((w) => !w.dismissed) };
        }
        const projectKey = projectKeyFor(p, context);
        const warnings = await getProjectWarnings(deps.store, projectKey);
        return { ok: true, data: warnings.filter((w) => !w.dismissed) };
      }),

    dismissWarning: (payload, context) =>
      wrap('dismissWarning', async () => {
        const p = rec(payload);
        const warningId = text(p.warningId);
        if (!warningId) throw new HandlerError('NOT_FOUND', 'Warning id is required.');
        const projectKey =
          text(p.projectKey)?.toUpperCase() ?? contextProjectKey(context);
        const touched = await dismissStoredWarning(deps.store, warningId, projectKey);
        if (!touched) throw new HandlerError('NOT_FOUND', 'Warning not found.');
        return { ok: true, data: { ok: true as const } };
      }),

    openSourceLink: (payload, context) =>
      wrap('openSourceLink', async () => {
        void context;
        const p = rec(payload);
        const url = text(p.url);
        if (!url || !/^https?:\/\//i.test(url)) {
          throw new HandlerError('NOT_FOUND', 'This source link is not a valid web address.');
        }
        return { ok: true, data: { url } };
      }),

    requestConfluenceApproval: (payload, context) =>
      wrap('requestConfluenceApproval', async () => {
        const p = rec(payload);
        const projectKey = projectKeyFor(p, context);
        const releaseName =
          text(p.releaseName) ??
          (text(p.releaseId) ? `Release ${text(p.releaseId)}` : 'Release');
        const content = text(p.content) ?? '';
        if (!content) throw new HandlerError('NOT_FOUND', 'Retrospective content is required.');
        const settings = await getSettings(deps.store, projectKey);
        const spaceKey =
          text(p.spaceKey) ??
          settings.confluenceSpaceKey ??
          deps.confluenceSpaceKey ??
          process.env.DEMO_CONFLUENCE_SPACE_KEY ??
          'PAYDOCS';
        const versionId = versionFor(p);
        const receipt = versionId
          ? STORAGE_KEYS.retro(projectKey, spaceKey, versionId, text(rec(context).accountId) ?? 'local')
          : undefined;
        const prior = receipt && await deps.store.get<ApprovalResult>(receipt);
        if (prior) return { ok: true, data: { ...prior, message: 'Retrospective already published.' } };
        const writer = deps.writer ?? forgeWriter();
        const title = `Release retrospective — ${projectKey} / ${releaseName}`;
        const created = await writer.createPage({
          spaceKey,
          title,
          storageBody: markdownToStorageHtml(content),
        });
        const data: ApprovalResult = {
          approvalId: created.id,
          pageUrl: created.url,
          status: 'created',
          message: 'Retrospective page created in space ' + spaceKey + '.',
        };
        if (receipt) await deps.store.set(receipt, data);
        return { ok: true, data };
      }),

    askRovo: async (payload, context) => {
      const answerSafely = async (): Promise<RovoAnswer> => {
        const p = rec(payload);
        const question = text(p.question) ?? '';
        if (!question) return { answer: 'Ask a question about a release or live risks.', sources: [] };
        const issueMatch = /\b([A-Z][A-Z0-9_]{1,9}-\d+)\b/.exec(question);
        const projectKey = issueMatch
          ? issueMatch[1].split('-')[0].toUpperCase()
          : projectKeyFor(p, context);
        const isRiskQuestion =
          /\b(at risk|live risks?|risks? (?:on|for|now|right now)|right now|currently|live warnings?|watch)\b/i.test(
            question,
          );
        const versionMatch = /\b(v?\d+(?:\.\d+)+)\b/i.exec(question)?.[1];
        const settings = await getSettings(deps.store, projectKey);
        let releases = settings.releases ?? [];
        if (releases.length === 0 || versionMatch) {
          try {
            const listed = await deps.source.listReleases(projectKey);
            if (listed.length > 0) releases = listed;
          } catch {
            // Stored releases are enough if the live list is unavailable.
          }
        }

        if (isRiskQuestion && !versionMatch) {
          if (!(await watchEnabled(deps.store, projectKey))) {
            return { answer: 'Watch mode is off for ' + projectKey + '.', sources: [] };
          }
          const warnings = issueMatch
            ? (await getIssueWarnings(deps.store, issueMatch[1].toUpperCase())).filter(
                (w) => !w.dismissed,
              )
            : (await getProjectWarnings(deps.store, projectKey)).filter((w) => !w.dismissed);
          if (warnings.length === 0) {
            return {
              answer: issueMatch
                ? `No live Butterfly warnings for ${issueMatch[1].toUpperCase()} right now.`
                : `No live Butterfly warnings for project ${projectKey} right now.`,
              sources: [],
            };
          }
          const lines = warnings.map((w) => `${w.issueKey}: ${w.message}`);
          const sources: Array<{ label: string; url: string }> = [];
          const seen = new Set<string>();
          for (const w of warnings) {
            for (const link of w.sourceLinks) {
              if (sources.length >= 6 || seen.has(link.url)) break;
              seen.add(link.url);
              sources.push({ label: `${w.issueKey}: ${link.label}`, url: link.url });
            }
          }
          return { answer: lines.join('\n'), sources };
        }

        const requested = versionMatch ?? versionFor(p);
        let release = requested
          ? releases.find((r) => releaseMatches(r, requested))
          : releases[0];
        if (!release && requested) {
          release = await resolveRelease(projectKey, requested);
        }
        if (!release) {
          return {
            answer: requested
              ? `I could not find release ${requested} in project ${projectKey}.`
              : `No releases were found for project ${projectKey}.`,
            sources: [],
          };
        }
        const analysis = await getAnalysis(deps.store, release.projectKey, release.versionId);
        if (!analysis || analysis.algorithmVersion !== ALGORITHM_VERSION) {
          return {
            answer: `Butterfly has not analysed ${release.projectKey} ${release.name} yet. Open the Butterfly project page and start the analysis, then ask again.`,
            sources: [],
          };
        }
        const findings = [...analysis.findings].sort((a, b) => a.rank - b.rank);
        const top = findings[0];
        const lines: string[] = [
          `${analysis.release.name} was ${analysis.release.daysLate} days late.`,
        ];
        if (!top) {
          lines.push(`No ranked findings were recorded for ${analysis.release.name}.`);
          return { answer: lines.join(' '), sources: [] };
        }
        lines.push(
          `The biggest contributing wait started on day ${top.day}: ${top.headline} Fixing it could have shipped the release ${top.daysSavedIfFixed} days earlier (${top.confidence}).`,
        );
        for (const other of findings.slice(1, 3)) {
          if (other.redHerring) continue;
          lines.push(`Also: ${other.headline} (${other.daysSavedIfFixed} days if fixed).`);
        }
        for (const red of findings.filter((f) => f.redHerring).slice(0, 2)) {
          lines.push(`${red.headline} looked guilty but did not move the release date.`);
        }
        const sources: Array<{ label: string; url: string }> = [];
        const seen = new Set<string>();
        const addLinks = (links: SourceLink[]) => {
          for (const link of links) {
            if (sources.length >= 6 || seen.has(link.url)) continue;
            seen.add(link.url);
            sources.push({ label: link.label, url: link.url });
          }
        };
        addLinks(top.sourceLinks);
        for (const other of findings.slice(1)) addLinks(other.sourceLinks);
        return { answer: lines.join(' '), sources };
      };

      try {
        return await answerSafely();
      } catch (err) {
        log(
          `askRovo failed: ${err instanceof Error ? err.message.slice(0, 240) : String(err)}`,
        );
        return {
          answer: 'Butterfly could not answer that right now. Please try again.',
          sources: [],
        };
      }
    },
  };

  return handlers;
}

/** Forge runtime dependencies with lazy queue/KVS/LLM initialization. */
export function createForgeDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  const store = overrides.store ?? forgeStore();
  const source = overrides.source ?? createJiraHistorySource();
  const lazyQueue: QueueLike = {
    async push(events) {
      const { Queue } = await import('@forge/events');
      const queue = new Queue({ key: 'analysis-queue' });
      return queue.push(events);
    },
  };
  return {
    store,
    source,
    queue: overrides.queue ?? lazyQueue,
    llm: overrides.llm ?? forgeLlmClient(),
    labeler: overrides.labeler,
    writer: overrides.writer,
    canManageWatch: overrides.canManageWatch ?? (async (key) => {
      const { default: api, route } = await import('@forge/api');
      const result = await api.asUser().requestJira(
        route`/rest/api/3/mypermissions?projectKey=${key}&permissions=ADMINISTER_PROJECTS`,
      );
      return result.ok && (await result.json()).permissions?.ADMINISTER_PROJECTS?.havePermission === true;
    }),
    log: overrides.log ?? ((msg) => console.log(msg)),
    now: overrides.now ?? (() => new Date()),
    defaultProjectKey:
      overrides.defaultProjectKey ?? process.env.BUTTERFLY_PROJECT_KEY ?? 'PAY',
    confluenceSpaceKey:
      overrides.confluenceSpaceKey ?? process.env.DEMO_CONFLUENCE_SPACE_KEY ?? 'PAYDOCS',
  };
}

/** In-memory deps helper for tests. */
export function createMemoryDeps(overrides: Partial<BackendDeps> = {}): BackendDeps {
  const store = overrides.store ?? new MemoryStore();
  const source = overrides.source ?? createFixtureHistorySource();
  return { ...overrides, store, source };
}
