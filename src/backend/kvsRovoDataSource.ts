/**
 * KVS-backed Rovo data source: lets Rovo actions read stored analyses/warnings and enqueue
 * analyses, instead of the bundled v2.3 fixture.
 */
import type { AnalysisResult, ReleaseRef, ReleaseSummary, WatchWarning } from '../shared/types';
import { ALGORITHM_VERSION } from '../shared/types';
import type { RovoDataSource } from '../ai';
import { createAnalysisJob, type QueueLike } from './jobs';
import type { HistorySource } from './sources/HistorySource';
import {
  watchEnabled,
  getAnalysis,
  getIssueWarnings,
  getProjectWarnings,
  getSettings,
  type KeyValueStore,
} from './storage';

export interface KvsRovoDeps {
  store: KeyValueStore;
  source?: HistorySource;
  queue?: QueueLike;
  siteUrl?: string;
  now?: () => Date;
}

function normalizeVersion(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .replace(/^(release|version|ver)\s*/, '')
    .replace(/^v\s*/, '')
    .trim();
}

function matchesRelease(release: ReleaseSummary, version: string): boolean {
  if (version === release.versionId || version === release.name) return true;
  return normalizeVersion(version) === normalizeVersion(release.name);
}

function refOf(release: ReleaseSummary): ReleaseRef {
  return {
    projectKey: release.projectKey,
    versionId: release.versionId,
    name: release.name,
  };
}

export function kvsRovoDataSource(deps: KvsRovoDeps): RovoDataSource {
  const { store } = deps;
  return {
    ...(deps.siteUrl ? { siteUrl: deps.siteUrl } : {}),

    async findRelease(projectKey: string, version: string): Promise<ReleaseRef | null> {
      const project = projectKey.toUpperCase();
      const wanted = (version ?? '').trim();
      if (!wanted) return null;
      const settings = await getSettings(store, project);
      const stored = (settings.releases ?? []).find((r) => matchesRelease(r, wanted));
      if (stored) return refOf(stored);
      if (deps.source) {
        try {
          const found = await deps.source.getRelease(project, wanted);
          if (found) return refOf(found);
        } catch {
          // Fall through to not found.
        }
      }
      return null;
    },

    async getAnalysis(release: ReleaseRef): Promise<AnalysisResult | null> {
      const stored = await getAnalysis(store, release.projectKey, release.versionId);
      if (!stored) return null;
      if (stored.algorithmVersion !== ALGORITHM_VERSION) return null;
      return stored;
    },

    async startAnalysis(release: ReleaseRef): Promise<void> {
      if (!deps.queue) throw new Error('Analysis queue is not configured.');
      await createAnalysisJob(store, release, {
        queue: deps.queue,
        force: false,
        now: deps.now?.(),
      });
    },

    async getLiveWarnings(projectKey: string, issueKey?: string): Promise<WatchWarning[]> {
      if (!(await watchEnabled(store, projectKey.toUpperCase()))) return [];
      if (issueKey) {
        const warnings = await getIssueWarnings(store, issueKey.toUpperCase());
        return warnings.filter((w) => !w.dismissed);
      }
      const warnings = await getProjectWarnings(store, projectKey.toUpperCase());
      return warnings.filter((w) => !w.dismissed);
    },
  };
}
