/**
 * Demo history source: reads src/shared/mock/v2.3-timeline.json and fills the fixture
 * placeholders from src/shared/demo-site.json (site URL, Confluence page ids, version id).
 *
 * Important: event `id`s are identifiers, not display URLs. They must stay identical to the
 * comment-labels prompt-test ids even when a page placeholder maps to a real Confluence page id.
 */
import type { Timeline, TimelineEvent } from '../../shared/types';
import type { HistorySource } from './HistorySource';
import demoSite from '../../shared/demo-site.json';
import timelineFixture from '../../shared/mock/v2.3-timeline.json';

type DemoSite = {
  site: string;
  projectKey: string;
  placeholders: Record<string, string | null>;
  versions: Record<string, { fixtureVersionId?: string; siteVersionId?: string | null }>;
};

const demo = demoSite as unknown as DemoSite;

function fillString(value: string): string {
  let out = value;
  for (const [key, real] of Object.entries(demo.placeholders)) {
    if (real) out = out.split(key).join(real);
  }
  return out;
}

function fillPageId(value: string): string {
  const real = demo.placeholders[value];
  return real ?? value;
}

function filledTimeline(): Timeline {
  const raw = timelineFixture as unknown as Timeline;
  const versionInfo = demo.versions[raw.release.name];
  const siteVersionId = versionInfo?.siteVersionId ?? undefined;
  const versionId = siteVersionId || versionInfo?.fixtureVersionId || raw.release.versionId;
  const urlVersionId = raw.release.versionId;
  const fillEvent = (e: TimelineEvent): TimelineEvent => {
    const filledUrl = fillString(e.url);
    const url =
      versionId !== urlVersionId
        ? filledUrl.replace(`/versions/${urlVersionId}`, `/versions/${versionId}`)
        : filledUrl;
    return {
      ...e,
      ...(e.pageId ? { pageId: fillPageId(e.pageId) } : {}),
      url,
    };
  };
  return {
    ...raw,
    release: {
      ...raw.release,
      versionId,
      confluencePageIds: raw.release.confluencePageIds.map(fillPageId),
    },
    initialIssues: raw.initialIssues.map((issue) => ({
      ...issue,
      ...(issue.linkedPageIds
        ? { linkedPageIds: issue.linkedPageIds.map(fillPageId) }
        : {}),
      url: fillString(issue.url),
    })),
    events: raw.events.map(fillEvent),
  };
}

function rawTimeline(): Timeline {
  return timelineFixture as unknown as Timeline;
}

export function createFixtureHistorySource(): HistorySource {
  const timeline = filledTimeline();
  const release = timeline.release;

  return {
    name: 'fixture',
    async listReleases(projectKey: string) {
      return projectKey.toUpperCase() === release.projectKey.toUpperCase() ? [release] : [];
    },
    async getRelease(projectKey: string, versionId: string) {
      if (projectKey.toUpperCase() !== release.projectKey.toUpperCase()) return undefined;
      const rawId = rawTimeline().release.versionId;
      if (
        versionId === release.versionId ||
        versionId === rawId ||
        versionId.toLowerCase() === release.name.toLowerCase()
      ) {
        return release;
      }
      return undefined;
    },
    async getTimeline(projectKey: string, versionId: string) {
      const found = await this.getRelease(projectKey, versionId);
      if (!found) {
        throw new Error(`No fixture release ${projectKey} ${versionId}`);
      }
      return timeline;
    },
  };
}

/** Raw fixture with placeholder ids (used by the fallback label oracle). */
export function rawFixtureTimeline(): Timeline {
  return rawTimeline();
}

export function demoPlaceholders(): Record<string, string | null> {
  return demo.placeholders;
}
