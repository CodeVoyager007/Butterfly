/**
 * Routes release history between the fixture demo source and live Jira based on settings.demoMode:
 *  - true: fixture only
 *  - false: Jira only
 *  - unset: fixture v2.3 when the release matches, otherwise live Jira (and listReleases merges
 *    fixture releases ahead of Jira releases, deduped by versionId)
 */
import type { ReleaseSummary, Timeline } from '../../shared/types';
import type { HistorySource } from './HistorySource';
import { getSettings, type KeyValueStore } from '../storage';

export interface HybridHistorySourceOptions {
  store: KeyValueStore;
  fixture: HistorySource;
  jira: HistorySource;
}

export function createHybridHistorySource(opts: HybridHistorySourceOptions): HistorySource {
  const { store, fixture, jira } = opts;

  const demoMode = async (projectKey: string): Promise<boolean | undefined> => {
    const settings = await getSettings(store, projectKey);
    return settings.demoMode;
  };

  return {
    async listReleases(projectKey: string): Promise<ReleaseSummary[]> {
      const mode = await demoMode(projectKey);
      if (mode === true) return fixture.listReleases(projectKey);
      if (mode === false) return jira.listReleases(projectKey);
      const fixtureReleases = await fixture.listReleases(projectKey).catch(() => []);
      try {
        const jiraReleases = await jira.listReleases(projectKey);
        const fixtureIds = new Set(fixtureReleases.map((r) => r.versionId));
        return [
          ...fixtureReleases,
          ...jiraReleases.filter((r) => !fixtureIds.has(r.versionId)),
        ];
      } catch (err) {
        if (fixtureReleases.length > 0) return fixtureReleases;
        throw err;
      }
    },

    async getRelease(projectKey: string, versionId: string): Promise<ReleaseSummary | undefined> {
      const mode = await demoMode(projectKey);
      if (mode === true) return fixture.getRelease(projectKey, versionId);
      if (mode === false) return jira.getRelease(projectKey, versionId);
      const fixtureRelease = await fixture.getRelease(projectKey, versionId);
      if (fixtureRelease) return fixtureRelease;
      return jira.getRelease(projectKey, versionId);
    },

    async getTimeline(projectKey: string, versionId: string): Promise<Timeline> {
      const mode = await demoMode(projectKey);
      if (mode === true) return fixture.getTimeline(projectKey, versionId);
      if (mode === false) return jira.getTimeline(projectKey, versionId);
      const fixtureRelease = await fixture.getRelease(projectKey, versionId);
      if (fixtureRelease) return fixture.getTimeline(projectKey, versionId);
      return jira.getTimeline(projectKey, versionId);
    },

    async getLiveTimeline(projectKey: string, now?: Date): Promise<Timeline | undefined> {
      const mode = await demoMode(projectKey);
      if (mode === true) {
        return fixture.getLiveTimeline ? fixture.getLiveTimeline(projectKey, now) : undefined;
      }
      return jira.getLiveTimeline ? jira.getLiveTimeline(projectKey, now) : undefined;
    },
  };
}
