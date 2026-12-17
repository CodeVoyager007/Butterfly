/**
 * Rovo action handlers (manifest `action` modules, keys in docs/architecture.md section 2).
 *
 *   get-release-findings     GET     why did a release slip, with evidence links
 *   get-live-risks           GET     watch-mode warnings on live issues
 *   create-follow-up-ticket  CREATE  Jira issue for one finding (Rovo asks the user to confirm)
 *   create-retro-page        CREATE  Confluence retro page (Rovo asks the user to confirm)
 *
 * Rules:
 *  - Never invent numbers. Everything comes from the AnalysisResult.
 *  - Never trust inputs for who the user is: writes run asUser, so Atlassian checks permissions.
 *  - Always return a plain object with `status`, so the agent can explain failures in words.
 */
import type { AnalysisResult, CreateFollowUpTicketInput, CreateRetroPageInput, ReleaseRef } from '../../shared/types';
import { getRovoDataSource, type RovoDataSource } from './dataSource';
import { forgeWriter, type AtlassianWriter } from './atlassianWriter';
import {
  cleanSummary,
  findingsForRovo,
  followUpDescription,
  retroPageBody,
  retroPageTitle,
  warningsForRovo,
} from './format';

/** What Rovo passes in: the action inputs plus a `context` (site, user, current Jira issue...). */
export interface RovoContext {
  cloudId?: string;
  moduleKey?: string;
  accountId?: string;
  jira?: { issueKey?: string; projectKey?: string; url?: string };
  confluence?: { spaceKey?: string; contentId?: string };
}

type Payload<T> = Partial<T> & { context?: RovoContext };

export interface ActionDeps {
  data?: RovoDataSource;
  writer?: AtlassianWriter;
  now?: () => Date;
  log?: (msg: string) => void;
}

/** Project key from input, else from where the user is in Jira, else the only demo project. */
function projectKeyFrom(input: string | undefined, ctx?: RovoContext): string {
  const key = (input ?? ctx?.jira?.projectKey ?? '').trim().toUpperCase();
  if (key) return key;
  const issue = ctx?.jira?.issueKey;
  if (issue && issue.includes('-')) return issue.split('-')[0].toUpperCase();
  return 'PAY';
}

type Lookup =
  | { ok: true; release: ReleaseRef; analysis: AnalysisResult }
  | { ok: false; answer: { status: 'not_found' | 'not_analyzed' | 'missing_input'; message: string } };

async function loadAnalysis(data: RovoDataSource, projectKey: string, version: string | undefined): Promise<Lookup> {
  const v = (version ?? '').trim();
  if (!v) {
    return {
      ok: false,
      answer: { status: 'missing_input', message: 'Ask the user which release (for example v2.3).' },
    };
  }
  const release = await data.findRelease(projectKey, v);
  if (!release) {
    return {
      ok: false,
      answer: { status: 'not_found', message: `There is no release "${v}" in project ${projectKey}.` },
    };
  }
  const analysis = await data.getAnalysis(release);
  if (!analysis) {
    if (data.startAnalysis) await data.startAnalysis(release);
    return {
      ok: false,
      answer: {
        status: 'not_analyzed',
        message: `Butterfly has not analysed ${release.name} yet.${data.startAnalysis ? ' The analysis has started. Ask again in about a minute.' : ' Open the Butterfly project page to run it.'}`,
      },
    };
  }
  return { ok: true, release, analysis };
}

function errorAnswer(err: unknown, log?: (m: string) => void) {
  const message = err instanceof Error ? err.message : String(err);
  log?.(`Rovo action failed: ${message}`);
  const status = (err as { status?: number })?.status;
  if (status === 401 || status === 403) {
    return { status: 'permission_denied' as const, message: 'You do not have permission to do this here.' };
  }
  return { status: 'error' as const, message: 'Butterfly could not finish this. Please try again.' };
}

// ---------------------------------------------------------------------------
// GET actions
// ---------------------------------------------------------------------------

export async function getReleaseFindings(
  payload: Payload<{ version: string; projectKey: string }>,
  deps: ActionDeps = {},
) {
  try {
    const data = deps.data ?? getRovoDataSource();
    const projectKey = projectKeyFrom(payload?.projectKey, payload?.context);
    const found = await loadAnalysis(data, projectKey, payload?.version);
    if (!found.ok) return found.answer;
    return findingsForRovo(found.analysis);
  } catch (err) {
    return errorAnswer(err, deps.log);
  }
}

export async function getLiveRisks(payload: Payload<{ projectKey: string; issueKey: string }>, deps: ActionDeps = {}) {
  try {
    const data = deps.data ?? getRovoDataSource();
    const issueKey = (payload?.issueKey ?? payload?.context?.jira?.issueKey ?? '').trim().toUpperCase() || undefined;
    const projectKey = projectKeyFrom(payload?.projectKey ?? issueKey?.split('-')[0], payload?.context);
    const warnings = await data.getLiveWarnings(projectKey, issueKey);
    const answer = warningsForRovo(warnings);
    return {
      ...answer,
      scope: issueKey ? `issue ${issueKey}` : `project ${projectKey}`,
      ...(answer.count === 0 ? { message: 'No live risks right now.' } : {}),
    };
  } catch (err) {
    return errorAnswer(err, deps.log);
  }
}

// ---------------------------------------------------------------------------
// CREATE actions (Rovo shows a confirmation card first)
// ---------------------------------------------------------------------------

export async function createFollowUpTicket(
  payload: Payload<CreateFollowUpTicketInput & { version: string }>,
  deps: ActionDeps = {},
) {
  try {
    const data = deps.data ?? getRovoDataSource();
    const writer = deps.writer ?? forgeWriter();
    const projectKey = projectKeyFrom(payload?.projectKey, payload?.context);
    const waitId = (payload?.waitId ?? '').trim();

    let finding: AnalysisResult['findings'][number] | undefined;
    let releaseName: string | undefined;
    if (payload?.version) {
      const found = await loadAnalysis(data, projectKey, payload.version);
      if (!found.ok) return found.answer;
      releaseName = found.release.name;
      if (waitId) {
        finding = found.analysis.findings.find((f) => f.waitId === waitId);
        if (!finding) {
          return {
            status: 'not_found' as const,
            message: `No finding ${waitId} in ${found.release.name}. Call get-release-findings first and use its waitId.`,
          };
        }
      }
    }

    const fallbackSummary = finding ? `Follow up: ${finding.headline}` : 'Butterfly follow-up';
    const summary = cleanSummary(payload?.summary ?? '', fallbackSummary);
    const created = await writer.createIssue({
      projectKey,
      summary,
      description: followUpDescription(finding, releaseName),
      labels: ['butterfly'],
    });
    return {
      status: 'created' as const,
      issueKey: created.key,
      url: created.url,
      summary,
      linkedFinding: finding?.waitId,
    };
  } catch (err) {
    return errorAnswer(err, deps.log);
  }
}

export async function createRetroPage(
  payload: Payload<CreateRetroPageInput & { version: string }>,
  deps: ActionDeps = {},
) {
  try {
    const data = deps.data ?? getRovoDataSource();
    const writer = deps.writer ?? forgeWriter();
    const projectKey = projectKeyFrom(payload?.projectKey, payload?.context);
    const spaceKey = (payload?.spaceKey ?? payload?.context?.confluence?.spaceKey ?? '').trim();
    if (!spaceKey) {
      return { status: 'missing_input' as const, message: 'Ask the user which Confluence space to use.' };
    }
    const found = await loadAnalysis(data, projectKey, payload?.versionId ?? payload?.version);
    if (!found.ok) return found.answer;

    const now = deps.now?.() ?? new Date();
    const title = retroPageTitle(found.analysis, now);
    const created = await writer.createPage({ spaceKey, title, storageBody: retroPageBody(found.analysis) });
    return { status: 'created' as const, title, url: created.url, pageId: created.id };
  } catch (err) {
    return errorAnswer(err, deps.log);
  }
}
