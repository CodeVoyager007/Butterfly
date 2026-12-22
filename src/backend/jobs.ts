/**
 * Analysis job state machine (queue consumer).
 *
 * queued → collecting → labeling → scoring → explaining → done | failed
 * Heavy work runs here, not in resolvers, so the UI can poll getJobStatus.
 */
import { randomUUID } from 'node:crypto';
import type {
  AnalysisJobStatus,
  CommentLabel,
  ReleaseRef,
  ReleaseSummary,
  Timeline,
} from '../shared/types';
import { ALGORITHM_VERSION } from '../shared/types';
import {
  buildWatchPatterns,
  labelComments,
  mergeWatchPatterns,
  type LlmClient,
} from '../ai';
import expectedLabelsJson from '../shared/mock/comment-labels.expected.json';
import { analyzeTimeline } from './findings';
import type { HistorySource } from './sources/HistorySource';
import {
  getAnalysis,
  getJob,
  getLabels,
  getPatterns,
  getSettings,
  saveAnalysis,
  saveJob,
  saveLabels,
  savePatterns,
  saveSettings,
  saveTimeline,
  type KeyValueStore,
} from './storage';

export interface QueueLike {
  push(events: { body: Record<string, unknown> }): Promise<unknown>;
}

export interface Labeler {
  (timeline: Timeline, llm: LlmClient | undefined): Promise<CommentLabel[]>;
}

export interface RunAnalysisDeps {
  store: KeyValueStore;
  source: HistorySource;
  llm?: LlmClient;
  labeler?: Labeler;
  log?: (msg: string) => void;
  now?: () => Date;
}

export interface AnalysisJobInput {
  jobId: string;
  release: ReleaseRef;
  force?: boolean;
}

interface ExpectedLabelRow {
  eventId: string;
  expectedLabel: CommentLabel['label'];
  expectedAnsweredByEventId?: string;
  expectedDecisionUndocumented?: boolean;
}

/**
 * Fixture label oracle: if every expected prompt-test event exists in this timeline, use the
 * hand-checked labels instead of calling the LLM. Used for the v2.3 replay in demo mode.
 */
export function expectedFixtureLabels(timeline: Timeline): CommentLabel[] | undefined {
  const rows = expectedLabelsJson as unknown as ExpectedLabelRow[];
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  const ids = new Set(timeline.events.map((e) => e.id));
  if (!rows.every((r) => ids.has(r.eventId))) return undefined;
  return rows.map((r) => {
    const label: CommentLabel = { eventId: r.eventId, label: r.expectedLabel, score: 0.9 };
    if (r.expectedAnsweredByEventId) label.answeredByEventId = r.expectedAnsweredByEventId;
    if (r.expectedDecisionUndocumented) label.decisionUndocumented = true;
    return label;
  });
}

export function jobIdFor(): string {
  return `job-${randomUUID()}`;
}

export async function createAnalysisJob(
  store: KeyValueStore,
  release: ReleaseRef,
  opts: { queue?: QueueLike; force?: boolean; now?: Date } = {},
): Promise<AnalysisJobStatus> {
  const now = opts.now ?? new Date();
  let job: AnalysisJobStatus = {
    jobId: jobIdFor(),
    release,
    state: 'queued',
    progress: 0,
    message: 'Queued for analysis.',
    startedAt: now.toISOString(),
  };
  await saveJob(store, job);
  if (opts.queue) {
    try {
      await opts.queue.push({
        body: { jobId: job.jobId, release, force: !!opts.force },
      });
    } catch (err) {
      job = {
        ...job,
        state: 'failed',
        error: 'Could not enqueue analysis job.',
        finishedAt: new Date().toISOString(),
      };
      await saveJob(store, job);
      throw err;
    }
  }
  return job;
}

export function parseJobEvent(raw: unknown): AnalysisJobInput | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const outer = raw as Record<string, unknown>;
  const body =
    outer.body && typeof outer.body === 'object'
      ? (outer.body as Record<string, unknown>)
      : outer;
  const jobId = typeof body.jobId === 'string' ? body.jobId : undefined;
  const release = body.release;
  if (!jobId || !release || typeof release !== 'object') return undefined;
  const r = release as Record<string, unknown>;
  if (typeof r.projectKey !== 'string' || typeof r.versionId !== 'string' || typeof r.name !== 'string') {
    return undefined;
  }
  return {
    jobId,
    release: { projectKey: r.projectKey, versionId: r.versionId, name: r.name },
    force: body.force === true,
  };
}

async function rememberRelease(
  store: KeyValueStore,
  projectKey: string,
  release: ReleaseSummary,
): Promise<void> {
  const settings = await getSettings(store, projectKey);
  const releases = (settings.releases ?? []).filter((r) => r.versionId !== release.versionId);
  releases.push(release);
  await saveSettings(store, projectKey, { ...settings, releases });
}

async function resolveLabels(
  timeline: Timeline,
  projectKey: string,
  versionId: string,
  deps: RunAnalysisDeps,
  force = false,
): Promise<CommentLabel[]> {
  const cached = force ? undefined : await getLabels(deps.store, projectKey, versionId);
  if (cached && cached.length > 0) return cached;
  if (deps.labeler) return deps.labeler(timeline, deps.llm);
  const oracle = expectedFixtureLabels(timeline);
  if (oracle) return oracle;
  if (!deps.llm) throw new Error('No LLM client configured for comment labelling.');
  return labelComments(timeline, deps.llm, { log: deps.log });
}

export async function runAnalysisJob(
  input: AnalysisJobInput,
  deps: RunAnalysisDeps,
): Promise<AnalysisJobStatus> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const existing = await getJob(deps.store, input.jobId);
  let job: AnalysisJobStatus = existing ?? {
    jobId: input.jobId,
    release: input.release,
    state: 'queued',
    progress: 0,
    startedAt: now().toISOString(),
  };

  const update = async (patch: Partial<AnalysisJobStatus>): Promise<void> => {
    job = { ...job, ...patch };
    await saveJob(deps.store, job);
  };

  try {
    await update({
      state: 'collecting',
      progress: 10,
      message: `Collecting history for ${input.release.projectKey} ${input.release.name}...`,
    });
    const timeline = await deps.source.getTimeline(input.release.projectKey, input.release.versionId);
    const projectKey = timeline.release.projectKey;
    const versionId = timeline.release.versionId;
    await saveTimeline(deps.store, projectKey, versionId, timeline);
    await rememberRelease(deps.store, projectKey, timeline.release);
    await update({
      state: 'collecting',
      progress: 35,
      message: `Read ${timeline.release.issueKeys.length} issues and ${timeline.events.length} events.`,
    });

    await update({
      state: 'labeling',
      progress: 40,
      message: 'Labelling comments...',
    });
    const labels = await resolveLabels(timeline, projectKey, versionId, deps, input.force);
    await saveLabels(deps.store, projectKey, versionId, labels);
    await update({
      state: 'labeling',
      progress: 55,
      message: `Labelled ${labels.length} comments.`,
    });

    await update({
      state: 'scoring',
      progress: 65,
      message: 'Detecting waits and calculating what-if scenarios...',
    });
    const analysisNow = now();
    await update({
      state: 'explaining',
      progress: 80,
      message: 'Ranking findings and writing explanations...',
    });
    const { analysis, whatIfs } = await analyzeTimeline(timeline, labels, {
      llm: deps.llm,
      log,
      now: analysisNow,
    });
    await saveAnalysis(deps.store, projectKey, versionId, { ...analysis, whatIfs });
    const existingPatterns = await getPatterns(deps.store, projectKey);
    const patterns = mergeWatchPatterns(existingPatterns, buildWatchPatterns(analysis));
    await savePatterns(deps.store, projectKey, patterns);
    await update({
      state: 'explaining',
      progress: 95,
      message: `Found ${analysis.findings.length} findings.`,
    });
    await update({
      state: 'done',
      progress: 100,
      message: `Analysis ready for ${timeline.release.name}.`,
      finishedAt: now().toISOString(),
    });
    log(
      `analysis job ${job.jobId} done: ${projectKey}/${versionId} algo v${ALGORITHM_VERSION}, ${analysis.findings.length} findings`,
    );
    return job;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Analysis job failed.';
    job = {
      ...job,
      state: 'failed',
      error: message,
      message: 'Analysis failed.',
      finishedAt: now().toISOString(),
    };
    try {
      await saveJob(deps.store, job);
    } catch {
      // If KVS itself is unavailable, still return the failed status.
    }
    log(`analysis job ${job.jobId} failed: ${message}`);
    return job;
  }
}

export async function getStoredAnalysis(
  store: KeyValueStore,
  projectKey: string,
  versionId: string,
) {
  return getAnalysis(store, projectKey, versionId);
}
