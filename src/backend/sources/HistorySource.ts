/**
 * HistorySource: the only thing that knows where release history comes from.
 * Demo mode uses FixtureHistorySource; the live site uses JiraHistorySource.
 */
import type { ReleaseSummary, Timeline } from '../../shared/types';

export interface HistorySource {
  readonly name?: 'fixture' | 'jira';
  listReleases(projectKey: string): Promise<ReleaseSummary[]>;
  getRelease(projectKey: string, versionId: string): Promise<ReleaseSummary | undefined>;
  getTimeline(projectKey: string, versionId: string): Promise<Timeline>;
  /** Watch mode: open issues + recent history for active versions (live source only). */
  getLiveTimeline?(projectKey: string, now?: Date): Promise<Timeline | undefined>;
}
