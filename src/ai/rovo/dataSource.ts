/**
 * Where the Rovo actions get their data. This is the seam between src/ai and the backend.
 *
 * - Today (demo / until the backend lands): fixtureDataSource() reads the mock JSON in
 *   src/shared/mock and fills the link placeholders from src/shared/demo-site.json.
 * - Later (Humema): call setRovoDataSource() once in src/index.ts with a source that reads
 *   `analysis:<proj>:<ver>` and `warnings:<issueKey>` from KVS (STORAGE_KEYS in types.ts).
 *
 * src/ai never reads KVS or Jira itself for findings. It only asks this interface.
 */
import type { AnalysisResult, ReleaseRef, WatchWarning } from '../../shared/types';
import analysisFixture from '../../shared/mock/v2.3-analysis.expected.json';
import warningsFixture from '../../shared/mock/warnings.mock.json';
import demoSite from '../../shared/demo-site.json';

export interface RovoDataSource {
  /** Find a release by name ("v2.3", "2.3") or version id. null = no such release. */
  findRelease(projectKey: string, version: string): Promise<ReleaseRef | null>;
  /** Cached analysis for a release. null = not analysed yet. */
  getAnalysis(release: ReleaseRef): Promise<AnalysisResult | null>;
  /** Optional: start an analysis job (backend). Rovo then tells the user to ask again soon. */
  startAnalysis?(release: ReleaseRef): Promise<void>;
  /** Live watch warnings for a project, or for one issue when issueKey is given. */
  getLiveWarnings(projectKey: string, issueKey?: string): Promise<WatchWarning[]>;
  /** Base URL of the site, e.g. "https://x.atlassian.net", for links in created tickets/pages. */
  siteUrl?: string;
}

/** "V 2.3" / "v2.3" / "2.3" -> "2.3". Used to match release names loosely. */
export function normalizeVersion(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .replace(/^(release|version|ver)\s*/, '')
    .replace(/^v\s*/, '')
    .trim();
}

/** Replace demo placeholders ({{SITE}}, PAGE_REFUNDS_SPEC...) with real site values. */
export function fillPlaceholders<T>(value: T, placeholders: Record<string, string | null>): T {
  let text = JSON.stringify(value);
  for (const [key, real] of Object.entries(placeholders)) {
    if (real) text = text.split(key).join(real);
  }
  return JSON.parse(text) as T;
}

/** True if a URL still holds a placeholder that has no real value (link would be broken). */
export function hasUnresolvedPlaceholder(url: string, placeholders: Record<string, string | null>): boolean {
  if (url.includes('{{')) return true;
  return Object.entries(placeholders).some(([key, real]) => !real && url.includes(key));
}

function dropBrokenLinks<T extends { sourceLinks: Array<{ url: string }> }>(
  items: T[],
  placeholders: Record<string, string | null>,
): T[] {
  return items.map((i) => ({
    ...i,
    sourceLinks: i.sourceLinks.filter((l) => !hasUnresolvedPlaceholder(l.url, placeholders)),
  }));
}

/** Demo data source: v2.3 analysis + live warnings from the mock files. */
export function fixtureDataSource(): RovoDataSource {
  const placeholders = demoSite.placeholders as Record<string, string | null>;
  const filled = fillPlaceholders(analysisFixture as unknown as AnalysisResult, placeholders);
  const analysis: AnalysisResult = { ...filled, findings: dropBrokenLinks(filled.findings, placeholders) };
  const warnings = dropBrokenLinks(
    fillPlaceholders(warningsFixture as unknown as WatchWarning[], placeholders),
    placeholders,
  );
  const siteVersionId = demoSite.versions['v2.3'].siteVersionId;
  const projectKey = demoSite.projectKey;

  return {
    siteUrl: demoSite.site,
    async findRelease(proj, version) {
      if (proj.toUpperCase() !== projectKey) return null;
      const v = normalizeVersion(version);
      const r = analysis.release;
      if (v === normalizeVersion(r.name) || version === r.versionId || version === siteVersionId) {
        return { projectKey: r.projectKey, versionId: r.versionId, name: r.name };
      }
      return null;
    },
    async getAnalysis(release) {
      return release.projectKey === projectKey && release.versionId === analysis.release.versionId
        ? analysis
        : null;
    },
    async getLiveWarnings(proj, issueKey) {
      if (proj.toUpperCase() !== projectKey) return [];
      return warnings.filter((w) => !w.dismissed && (!issueKey || w.issueKey === issueKey));
    },
  };
}

let current: RovoDataSource | undefined;

/** Backend plugs its KVS-backed source in here (src/index.ts). */
export function setRovoDataSource(source: RovoDataSource): void {
  current = source;
}

export function getRovoDataSource(): RovoDataSource {
  current ??= fixtureDataSource();
  return current;
}
