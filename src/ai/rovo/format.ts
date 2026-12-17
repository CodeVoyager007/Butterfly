/**
 * Pure helpers that shape Butterfly data for Rovo and for the pages/tickets Rovo creates.
 * No LLM, no network. All numbers are copied from the analysis, never computed here
 * (except rounding for display).
 */
import type { AnalysisResult, Finding, SourceLink, WatchWarning } from '../../shared/types';
import { DEFAULTS } from '../../shared/types';
import { fmt } from '../explain';

export interface RovoFinding {
  rank: number;
  waitId: string;
  kind: Finding['kind'];
  day: number;
  headline: string;
  explanation: string;
  daysAdded: number;
  daysSavedIfFixed: number;
  confidence: Finding['confidence'];
  heldIssueKeys: string[];
  sourceLinks: SourceLink[];
}

export interface RovoFindingsAnswer {
  status: 'ok';
  release: {
    projectKey: string;
    versionId: string;
    name: string;
    plannedEndDate: string;
    actualEndDate: string | null;
    daysLate: number;
  };
  /** Real delays, rank 1 first. */
  findings: RovoFinding[];
  /** Waits that looked guilty but did not move the release date. */
  lookedGuiltyButWasNot: RovoFinding[];
  analyzedAt: string;
}

function toRovoFinding(f: Finding): RovoFinding {
  return {
    rank: f.rank,
    waitId: f.waitId,
    kind: f.kind,
    day: Math.floor(f.day),
    headline: f.headline,
    explanation: f.explanation,
    daysAdded: f.daysAdded,
    daysSavedIfFixed: f.daysSavedIfFixed,
    confidence: f.confidence,
    heldIssueKeys: f.heldIssueKeys,
    sourceLinks: f.sourceLinks.slice(0, 5),
  };
}

export function findingsForRovo(
  analysis: AnalysisResult,
  limit: number = DEFAULTS.maxFindingsShown,
): RovoFindingsAnswer {
  const sorted = [...analysis.findings].sort((a, b) => a.rank - b.rank);
  const r = analysis.release;
  return {
    status: 'ok',
    release: {
      projectKey: r.projectKey,
      versionId: r.versionId,
      name: r.name,
      plannedEndDate: r.plannedEndDate,
      actualEndDate: r.actualEndDate,
      daysLate: r.daysLate,
    },
    findings: sorted.filter((f) => !f.redHerring).slice(0, limit).map(toRovoFinding),
    lookedGuiltyButWasNot: sorted.filter((f) => f.redHerring).slice(0, 3).map(toRovoFinding),
    analyzedAt: analysis.analyzedAt,
  };
}

export function warningsForRovo(warnings: WatchWarning[]) {
  const live = warnings
    .filter((w) => !w.dismissed)
    .sort((a, b) => b.daysWaiting - a.daysWaiting)
    .slice(0, 10);
  return {
    status: 'ok' as const,
    count: live.length,
    warnings: live.map((w) => ({
      issueKey: w.issueKey,
      kind: w.kind,
      daysWaiting: w.daysWaiting,
      message: w.message,
      sourceLinks: w.sourceLinks.slice(0, 3),
    })),
  };
}

// ---------------------------------------------------------------------------
// Follow-up ticket (Jira, Atlassian Document Format)
// ---------------------------------------------------------------------------

type AdfNode = Record<string, unknown>;

function adfText(text: string, href?: string): AdfNode {
  return href ? { type: 'text', text, marks: [{ type: 'link', attrs: { href } }] } : { type: 'text', text };
}

function adfParagraph(...content: AdfNode[]): AdfNode {
  return { type: 'paragraph', content };
}

/** Jira summary: one line, max 255 chars, never empty. */
export function cleanSummary(summary: string, fallback: string): string {
  const one = summary.replace(/\s+/g, ' ').trim();
  const s = one || fallback;
  return s.length > 255 ? `${s.slice(0, 252)}...` : s;
}

export function followUpDescription(finding: Finding | undefined, releaseName: string | undefined): AdfNode {
  const content: AdfNode[] = [
    adfParagraph(
      adfText(
        finding
          ? `Created by Butterfly from the ${releaseName ?? 'release'} analysis, so this does not happen again.`
          : 'Created by Butterfly.',
      ),
    ),
  ];
  if (finding) {
    content.push(adfParagraph(adfText(finding.headline)));
    content.push(adfParagraph(adfText(finding.explanation)));
    if (finding.daysSavedIfFixed > 0 && !finding.redHerring) {
      content.push(
        adfParagraph(
          adfText(
            `Last time this cost ${fmt(finding.daysSavedIfFixed)} ${finding.daysSavedIfFixed === 1 ? 'day' : 'days'}.`,
          ),
        ),
      );
    }
    const links = finding.sourceLinks.slice(0, 5);
    if (links.length > 0) {
      content.push(adfParagraph(adfText('Evidence:')));
      content.push({
        type: 'bulletList',
        content: links.map((l) => ({ type: 'listItem', content: [adfParagraph(adfText(l.label, l.url))] })),
      });
    }
  }
  return { type: 'doc', version: 1, content };
}

// ---------------------------------------------------------------------------
// Retro page (Confluence storage format, XHTML)
// ---------------------------------------------------------------------------

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function dateOnly(iso: string | null): string {
  return iso ? iso.slice(0, 10) : 'not released yet';
}

function linkList(links: SourceLink[]): string {
  if (links.length === 0) return '';
  const items = links
    .slice(0, 5)
    .map((l) => `<li><a href="${escapeXml(l.url)}">${escapeXml(l.label)}</a></li>`)
    .join('');
  return `<ul>${items}</ul>`;
}

const ACTION_ITEM: Record<Finding['kind'], string> = {
  unanswered_question: `Name an owner who answers open spec questions within ${DEFAULTS.watchQuestionThresholdDays} days.`,
  review_wait: 'Add a second reviewer so reviews never wait on one person.',
  blocker_link: 'Check open blocking links at every stand-up.',
  undocumented_decision: 'Write every decision made in a comment into the spec the same day.',
  stuck_status: `Flag in-progress tickets with no activity for ${DEFAULTS.stuckStatusDays} days.`,
};

export function retroPageTitle(analysis: AnalysisResult, now: Date = new Date()): string {
  const stamp = now.toISOString().slice(0, 16).replace('T', ' ');
  return `Butterfly retro: ${analysis.release.projectKey} ${analysis.release.name} (${stamp} UTC)`;
}

export function retroPageBody(analysis: AnalysisResult): string {
  const { findings, lookedGuiltyButWasNot, release } = findingsForRovo(analysis);
  const parts: string[] = [];
  parts.push(
    `<p>Butterfly replayed the Jira and Confluence history of <strong>${escapeXml(release.name)}</strong> ` +
      `to find the moments that made it late. Numbers come from the replay, not from AI.</p>`,
  );
  parts.push(
    '<table><tbody>' +
      `<tr><th>Planned end</th><td>${dateOnly(release.plannedEndDate)}</td></tr>` +
      `<tr><th>Actual end</th><td>${dateOnly(release.actualEndDate)}</td></tr>` +
      `<tr><th>Days late</th><td>${fmt(release.daysLate)}</td></tr>` +
      '</tbody></table>',
  );

  if (findings.length === 0) {
    parts.push('<p>No delay was found for this release.</p>');
  } else {
    parts.push('<h2>What made it late</h2>');
    for (const f of findings) {
      const label = f.rank === 1 ? 'The butterfly' : `Finding ${f.rank}`;
      const confidence = f.confidence === 'confirmed' ? 'Confirmed by the data' : 'Likely (based on AI reading of comments)';
      parts.push(
        `<h3>${label}: Day ${f.day}</h3>` +
          `<p><strong>${escapeXml(f.headline)}</strong></p>` +
          `<p>${escapeXml(f.explanation)}</p>` +
          `<p>Fixing it would have shipped the release ${fmt(f.daysSavedIfFixed)} ${f.daysSavedIfFixed === 1 ? 'day' : 'days'} earlier. ${confidence}.</p>` +
          (f.heldIssueKeys.length ? `<p>Tickets that waited: ${escapeXml(f.heldIssueKeys.join(', '))}</p>` : '') +
          linkList(f.sourceLinks),
      );
    }
  }

  if (lookedGuiltyButWasNot.length > 0) {
    parts.push('<h2>Looked guilty, but was not</h2><ul>');
    for (const f of lookedGuiltyButWasNot) {
      parts.push(`<li>${escapeXml(f.headline)} ${escapeXml(f.explanation)}</li>`);
    }
    parts.push('</ul>');
  }

  parts.push(
    '<h2>Next time</h2>' +
      '<p>Butterfly now watches live issues for the same patterns and warns on the issue panel before a wait grows.</p>' +
      '<h2>Action items</h2>',
  );
  const kinds = [...new Set(findings.map((f) => f.kind))];
  const tasks = (kinds.length ? kinds : (['unanswered_question'] as const))
    .map((k) => `<ac:task><ac:task-status>incomplete</ac:task-status><ac:task-body>${escapeXml(ACTION_ITEM[k])}</ac:task-body></ac:task>`)
    .join('');
  parts.push(`<ac:task-list>${tasks}</ac:task-list>`);
  return parts.join('');
}
