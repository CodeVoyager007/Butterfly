/**
 * Forge KVS persistence layer.
 *
 * All keys come from STORAGE_KEYS in src/shared/types.ts. Timelines can be large, so events are
 * chunked (~200 per KVS value) while release + initialIssues live in the small meta record.
 * Tests inject MemoryStore; Forge runtime uses forgeStore() which imports @forge/kvs lazily.
 */
import type {
  AnalysisJobStatus,
  AnalysisResult,
  CommentLabel,
  ReleaseSummary,
  Timeline,
  WatchPattern,
  WatchWarning,
  WhatIfResult,
} from '../shared/types';
import { STORAGE_KEYS } from '../shared/types';

export const TIMELINE_CHUNK_SIZE = 200;

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.data.has(key) ? (structuredClone(this.data.get(key)) as T) : undefined;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.data.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

/** Real Forge KVS store. Dynamic import keeps Node tests and CLI scripts from initializing Forge. */
export function forgeStore(): KeyValueStore {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const { default: kvs } = await import('@forge/kvs');
      return kvs.get<T>(key);
    },
    async set<T>(key: string, value: T): Promise<void> {
      const { default: kvs } = await import('@forge/kvs');
      await kvs.set(key, value);
    },
    async delete(key: string): Promise<void> {
      const { default: kvs } = await import('@forge/kvs');
      await kvs.delete(key);
    },
  };
}

export type StoredAnalysis = AnalysisResult & {
  whatIfs?: Record<string, WhatIfResult>;
};

export interface ProjectSettings {
  demoMode?: boolean;
  thresholds?: {
    watchQuestionThresholdDays?: number;
    watchReviewThresholdDays?: number;
    stuckStatusDays?: number;
  };
  confluenceSpaceKey?: string;
  releases?: ReleaseSummary[];
}

interface StoredTimelineMeta {
  release: ReleaseSummary;
  initialIssues: Timeline['initialIssues'];
  fellBehindOnDay: Timeline['fellBehindOnDay'];
  chunkCount: number;
}

export async function saveTimeline(
  store: KeyValueStore,
  projectKey: string,
  versionId: string,
  timeline: Timeline,
): Promise<StoredTimelineMeta> {
  const metaKey = STORAGE_KEYS.timeline(projectKey, versionId);
  const previous = await store.get<StoredTimelineMeta>(metaKey);
  const chunks: Timeline['events'][] = [];
  for (let i = 0; i < timeline.events.length; i += TIMELINE_CHUNK_SIZE) {
    chunks.push(timeline.events.slice(i, i + TIMELINE_CHUNK_SIZE));
  }
  for (let i = 0; i < chunks.length; i++) {
    await store.set(STORAGE_KEYS.timelineChunk(projectKey, versionId, i), chunks[i]);
  }
  const meta: StoredTimelineMeta = {
    release: timeline.release,
    initialIssues: timeline.initialIssues,
    fellBehindOnDay: timeline.fellBehindOnDay ?? null,
    chunkCount: chunks.length,
  };
  await store.set(metaKey, meta);
  const oldCount = previous?.chunkCount ?? 0;
  for (let i = chunks.length; i < oldCount; i++) {
    await store.delete(STORAGE_KEYS.timelineChunk(projectKey, versionId, i));
  }
  return meta;
}

export async function getTimeline(
  store: KeyValueStore,
  projectKey: string,
  versionId: string,
): Promise<Timeline | undefined> {
  const meta = await store.get<StoredTimelineMeta>(STORAGE_KEYS.timeline(projectKey, versionId));
  if (!meta) return undefined;
  const chunks = await Promise.all(
    Array.from({ length: meta.chunkCount }, (_, i) =>
      store.get<Timeline['events']>(STORAGE_KEYS.timelineChunk(projectKey, versionId, i)),
    ),
  );
  const events: Timeline['events'] = [];
  for (const chunk of chunks) {
    if (Array.isArray(chunk)) events.push(...chunk);
  }
  return {
    release: meta.release,
    initialIssues: meta.initialIssues,
    events,
    fellBehindOnDay: meta.fellBehindOnDay ?? null,
  };
}

export async function saveLabels(
  store: KeyValueStore,
  projectKey: string,
  versionId: string,
  labels: CommentLabel[],
): Promise<void> {
  await store.set(STORAGE_KEYS.labels(projectKey, versionId), labels);
}

export async function getLabels(
  store: KeyValueStore,
  projectKey: string,
  versionId: string,
): Promise<CommentLabel[] | undefined> {
  return store.get<CommentLabel[]>(STORAGE_KEYS.labels(projectKey, versionId));
}

export async function saveAnalysis(
  store: KeyValueStore,
  projectKey: string,
  versionId: string,
  analysis: StoredAnalysis,
): Promise<void> {
  await store.set(STORAGE_KEYS.analysis(projectKey, versionId), analysis);
}

export async function getAnalysis(
  store: KeyValueStore,
  projectKey: string,
  versionId: string,
): Promise<StoredAnalysis | undefined> {
  return store.get<StoredAnalysis>(STORAGE_KEYS.analysis(projectKey, versionId));
}

export async function saveJob(store: KeyValueStore, job: AnalysisJobStatus): Promise<void> {
  await store.set(STORAGE_KEYS.job(job.jobId), job);
}

export async function getJob(
  store: KeyValueStore,
  jobId: string,
): Promise<AnalysisJobStatus | undefined> {
  return store.get<AnalysisJobStatus>(STORAGE_KEYS.job(jobId));
}

export async function savePatterns(
  store: KeyValueStore,
  projectKey: string,
  patterns: WatchPattern[],
): Promise<void> {
  await store.set(STORAGE_KEYS.patterns(projectKey), patterns);
}

export async function getPatterns(
  store: KeyValueStore,
  projectKey: string,
): Promise<WatchPattern[]> {
  return (await store.get<WatchPattern[]>(STORAGE_KEYS.patterns(projectKey))) ?? [];
}

export function projectWarningsKey(projectKey: string): string {
  return STORAGE_KEYS.warnings(`project:${projectKey.toUpperCase()}`);
}

export async function getIssueWarnings(
  store: KeyValueStore,
  issueKey: string,
): Promise<WatchWarning[]> {
  return (await store.get<WatchWarning[]>(STORAGE_KEYS.warnings(issueKey))) ?? [];
}

export async function saveIssueWarnings(
  store: KeyValueStore,
  issueKey: string,
  warnings: WatchWarning[],
): Promise<void> {
  await store.set(STORAGE_KEYS.warnings(issueKey), warnings);
}

export async function getProjectWarnings(
  store: KeyValueStore,
  projectKey: string,
): Promise<WatchWarning[]> {
  return (await store.get<WatchWarning[]>(projectWarningsKey(projectKey))) ?? [];
}

export async function saveProjectWarnings(
  store: KeyValueStore,
  projectKey: string,
  warnings: WatchWarning[],
): Promise<void> {
  await store.set(projectWarningsKey(projectKey), warnings);
}

export function issueKeyFromWarningId(warningId: string): string | undefined {
  const match = /^warn:([A-Za-z][A-Za-z0-9_]*-\d+):/.exec(warningId);
  return match?.[1];
}

export function projectKeyFromIssueKey(issueKey: string): string {
  return issueKey.replace(/-\d+$/, '').toUpperCase();
}

export async function dismissWarning(
  store: KeyValueStore,
  warningId: string,
  projectKey?: string,
): Promise<boolean> {
  const issueKey = issueKeyFromWarningId(warningId);
  const project = (projectKey ?? (issueKey ? projectKeyFromIssueKey(issueKey) : undefined))?.toUpperCase();
  let touched = false;
  if (issueKey) {
    const issueWarnings = await getIssueWarnings(store, issueKey);
    if (issueWarnings.some((w) => w.id === warningId)) {
      await saveIssueWarnings(
        store,
        issueKey,
        issueWarnings.map((w) => (w.id === warningId ? { ...w, dismissed: true } : w)),
      );
      touched = true;
    }
  }
  if (project) {
    const projectWarnings = await getProjectWarnings(store, project);
    if (projectWarnings.some((w) => w.id === warningId)) {
      await saveProjectWarnings(
        store,
        project,
        projectWarnings.map((w) => (w.id === warningId ? { ...w, dismissed: true } : w)),
      );
      touched = true;
    }
  }
  return touched;
}

export async function getSettings(
  store: KeyValueStore,
  projectKey: string,
): Promise<ProjectSettings> {
  return (await store.get<ProjectSettings>(STORAGE_KEYS.settings(projectKey))) ?? {};
}

export async function saveSettings(
  store: KeyValueStore,
  projectKey: string,
  settings: ProjectSettings,
): Promise<void> {
  await store.set(STORAGE_KEYS.settings(projectKey), settings);
}

export async function watchEnabled(store: KeyValueStore, project: string) {
  const enabled = await store.get<boolean>(STORAGE_KEYS.watchEnabled(project));
  const configured = process.env.BUTTERFLY_WATCH_PROJECTS ?? process.env.BUTTERFLY_PROJECT_KEY ?? 'PAY';
  return enabled ?? configured.toUpperCase().split(',').map(key => key.trim()).includes(project);
}

// Store one preference per project so analysis jobs cannot overwrite it.
export async function watchedProjects(): Promise<string[]> {
  const { default: kvs, WhereConditions } = await import('@forge/kvs');
  const prefix = STORAGE_KEYS.watchEnabled('');
  const projects = new Set<string>();
  let cursor: string | undefined;
  do {
    const query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    const page = await (cursor ? query.cursor(cursor) : query).getMany<boolean>();
    for (const item of page.results) if (item.value) projects.add(item.key.slice(prefix.length));
    cursor = page.nextCursor;
  } while (cursor);
  return [...projects];
}
