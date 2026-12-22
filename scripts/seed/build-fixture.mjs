// Builds demo JSON files from story-v2.3.mjs, in the exact shapes of src/shared/types.ts.
// Run: npm run demo:fixture
//
// Output (src/shared/mock/):
//   v2.3-timeline.json          Timeline            → slider + board replay (Sadaqat), backend demo mode (Humema Israr)
//   v2.3-analysis.expected.json AnalysisResult      → findings panel mock (Sadaqat), test oracle (Humema Israr)
//   comment-labels.expected.json CommentLabel-like  → AI prompt tests (Ayesha Mughal)
//   warnings.mock.json          WatchWarning[]      → issue warning panel mock (Sadaqat)
//
// URLs use {{SITE}} (e.g. https://your-site.atlassian.net) and page ids like PAGE_REFUNDS_SPEC.
// The backend FixtureHistorySource replaces them with real values from seed state.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as story from './story-v2.3.mjs';
import { simulate, whatIfAll, round1 } from './schedule.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', '..', 'src', 'shared', 'mock');
mkdirSync(outDir, { recursive: true });

const SITE = '{{SITE}}';
const DAY_MS = 24 * 60 * 60 * 1000;
const start = new Date(story.START_DATE).getTime();
const at = (day) => new Date(start + Math.round(day * DAY_MS / 60000) * 60000).toISOString().replace('.000Z', 'Z');
const person = (k) => story.PEOPLE[k];
const pageOf = (p) => (p === 'spec' ? story.SPEC_PAGE : story.DOCS_PAGE);
const issueUrl = (key) => `${SITE}/browse/${key}`;
const commentUrl = (key, id) => `${SITE}/browse/${key}?focusedCommentId=${id}`;
const pageUrl = (p) => `${SITE}/wiki/pages/viewpage.action?pageId=${pageOf(p).id}`;

const base = simulate(story);
const { perWait } = whatIfAll(story);

// ---------------------------------------------------------------- columns
const columns = [
  { name: 'To Do', statuses: ['To Do'] },
  { name: 'In Progress', statuses: ['In Progress'] },
  { name: 'In Review', statuses: ['In Review'] },
  { name: 'Done', statuses: ['Done'] },
];

// ---------------------------------------------------------------- events
const events = [];
const push = (e) => events.push({ ...e, time: at(e.day), day: round1(e.day) });

for (const issue of story.ISSUES) {
  const r = base.issues.get(issue.key);
  const who = person(issue.assignee);
  const sc = (day, from, to, n) =>
    push({ id: `status_change:${issue.key}:${n}`, day, type: 'status_change', issueKey: issue.key, author: who, from, to, url: issueUrl(issue.key) });

  if (issue.createdAtStart) {
    push({ id: `issue_created:${issue.key}:0`, day: r.start - 0.05, type: 'issue_created', issueKey: issue.key, author: person('sana'), text: issue.summary, url: issueUrl(issue.key) });
  }
  sc(r.start, 'To Do', 'In Progress', 1);
  if (issue.review > 0) sc(r.reviewStart, 'In Progress', 'In Review', 2);
  if (r.rework > 0) {
    // Done, then reopened for rework, then done again.
    sc(r.reviewEnd, 'In Review', 'Done', 3);
    sc(r.reviewEnd + 0.05, 'Done', 'In Progress', 4);
    sc(r.reviewEnd + r.rework - 0.5, 'In Progress', 'In Review', 5);
    sc(r.done, 'In Review', 'Done', 6);
  } else {
    sc(r.done, issue.review > 0 ? 'In Review' : 'In Progress', 'Done', 3);
  }
  for (const d of issue.deps ?? []) {
    // Blocker links exist from day 0 (snapshot); removal shows when blocker is done.
    push({ id: `link_removed:${issue.key}:${d}`, day: base.issues.get(d).done + 0.01, type: 'link_removed', issueKey: issue.key, author: who, linkType: 'is blocked by', linkedIssueKey: d, url: issueUrl(issue.key) });
  }
}

for (const c of story.COMMENTS) {
  const type = c.type ?? (c.on === 'spec' || c.on === 'docs' ? 'page_comment' : 'comment');
  const onPage = c.on === 'spec' || c.on === 'docs';
  const sourceId = c.id;
  push({
    id: `${type}:${onPage ? pageOf(c.on).id : c.on}:${sourceId}`,
    day: c.day,
    type,
    ...(onPage ? { pageId: pageOf(c.on).id, pageTitle: pageOf(c.on).title } : { issueKey: c.on }),
    author: person(c.by),
    text: c.text,
    sourceId,
    ...(c.replyTo ? { replyToEventId: `page_comment:${story.SPEC_PAGE.id}:${c.replyTo}` } : {}),
    url: onPage ? pageUrl(c.on) + (type === 'page_comment' ? `&focusedCommentId=${sourceId}` : '') : commentUrl(c.on, sourceId),
  });
}

push({ id: `page_created:${story.SPEC_PAGE.id}:1`, day: 0.3, type: 'page_created', pageId: story.SPEC_PAGE.id, pageTitle: story.SPEC_PAGE.title, author: person('zara'), url: pageUrl('spec') });
push({ id: `page_created:${story.DOCS_PAGE.id}:1`, day: 10.5, type: 'page_created', pageId: story.DOCS_PAGE.id, pageTitle: story.DOCS_PAGE.title, author: person('zara'), url: pageUrl('docs') });

for (const [n, ch] of story.RELEASE_DATE_CHANGES.entries()) {
  push({ id: `release_date_change:${story.PROJECT.versionId}:${n}`, day: ch.day, type: 'release_date_change', author: person(ch.by), from: at(ch.from).slice(0, 10), to: at(ch.to).slice(0, 10), url: `${SITE}/projects/${story.PROJECT.key}/versions/${story.PROJECT.versionId}` });
}

events.sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
const eventIdOf = (commentId) => events.find((e) => e.sourceId === commentId)?.id;

// ---------------------------------------------------------------- fell behind
// Same rule as docs/architecture.md §6.4: red on the first day remaining points exceed the ideal
// straight-line burndown by more than 20% of the total.
const planned = story.ISSUES.filter((i) => !i.createdAtStart);
const totalPts = planned.reduce((s, i) => s + i.points, 0);
let fellBehindOnDay = null;
for (let d = 1; d <= Math.ceil(base.endDay); d++) {
  const remaining = planned.filter((i) => base.issues.get(i.key).done > d).reduce((s, i) => s + i.points, 0);
  const ideal = Math.max(0, totalPts * (1 - d / story.PLANNED_END_DAY));
  if (remaining - ideal > 0.2 * totalPts) { fellBehindOnDay = d; break; }
}

const actualEnd = at(base.endDay);
const release = {
  projectKey: story.PROJECT.key,
  versionId: story.PROJECT.versionId,
  name: story.PROJECT.versionName,
  startDate: story.START_DATE,
  plannedEndDate: at(story.PLANNED_END_DAY),
  actualEndDate: actualEnd,
  daysLate: Math.max(0, Math.round((base.endDay - story.PLANNED_END_DAY) * 10) / 10),
  issueKeys: story.ISSUES.map((i) => i.key),
  confluencePageIds: [story.SPEC_PAGE.id, story.DOCS_PAGE.id],
  columns,
};

const timeline = {
  release,
  initialIssues: story.ISSUES.filter((i) => !i.createdAtStart).map((i) => ({
    issueKey: i.key,
    summary: i.summary,
    issueType: i.type,
    status: 'To Do',
    assignee: person(i.assignee),
    storyPoints: i.points,
    linkedPageIds: (i.pages ?? []).map((p) => pageOf(p).id),
    blockedBy: i.deps ?? [],
    url: issueUrl(i.key),
  })),
  events,
  fellBehindOnDay,
};

// ---------------------------------------------------------------- waits + findings (expected)
const waitStart = (w) => {
  if (w.startDay !== undefined) return w.startDay;
  const r = base.issues.get(w.held[0]);
  return w.effect === 'rework' ? r.reviewEnd : r.reviewStart + story.ISSUES.find((i) => i.key === w.held[0]).review;
};
const waitEnd = (w) => (w.endDay !== undefined ? w.endDay : waitStart(w) + w.extraDays);
const startEventFor = {
  'wait:unanswered_question:Q1': eventIdOf('c-spec-q'),
  'wait:undocumented_decision:D1': eventIdOf('c-answer'),
  'wait:review_wait:R11': 'status_change:PAY-11:2',
  'wait:review_wait:R12': 'status_change:PAY-12:2',
};
const endEventFor = {
  'wait:unanswered_question:Q1': eventIdOf('c-answer'),
  'wait:undocumented_decision:D1': 'status_change:PAY-11:6',
  'wait:review_wait:R11': 'status_change:PAY-11:3',
  'wait:review_wait:R12': 'status_change:PAY-12:3',
};

const waits = story.WAITS.map((w) => ({
  id: w.id,
  kind: w.kind,
  origin: w.origin,
  startEventId: startEventFor[w.id],
  endEventId: endEventFor[w.id],
  startTime: at(waitStart(w)),
  endTime: at(waitEnd(w)),
  startDay: round1(waitStart(w)),
  endDay: round1(waitEnd(w)),
  daysWaited: round1(waitEnd(w) - waitStart(w)),
  heldIssueKeys: w.held,
  ...(w.parent ? { parentWaitId: w.parent } : {}),
  ...(w.extraDays ? { extraDays: w.extraDays } : {}),
  ...(w.location.issueKey ? { locationIssueKey: w.location.issueKey } : { locationPageId: pageOf(w.location.pageId).id }),
}));

const edges = [];
for (const w of story.WAITS) for (const k of w.held) edges.push({ from: { type: 'wait', id: w.id }, to: { type: 'issue', key: k }, days: round1(waitEnd(w) - waitStart(w)) });
for (const i of story.ISSUES) for (const d of i.deps ?? []) edges.push({ from: { type: 'issue', key: d }, to: { type: 'issue', key: i.key }, days: 0 });

const criticalPath = [
  { type: 'issue', key: 'PAY-26' },
  { type: 'issue', key: 'PAY-25' },
  { type: 'issue', key: 'PAY-11' },
  { type: 'wait', id: 'wait:undocumented_decision:D1' },
  { type: 'wait', id: 'wait:review_wait:R11' },
  { type: 'issue', key: 'PAY-8' },
  { type: 'issue', key: 'PAY-7' },
  { type: 'wait', id: 'wait:unanswered_question:Q1' },
];

const saved = (id) => perWait.find((p) => p.waitId === id).daysSaved;
const qWait = waits[0];
const findings = [
  {
    waitId: 'wait:unanswered_question:Q1',
    rank: 1,
    kind: 'unanswered_question',
    day: Math.floor(qWait.startDay),
    daysAdded: saved('wait:unanswered_question:Q1'),
    daysSavedIfFixed: saved('wait:unanswered_question:Q1'),
    headline: `Day ${Math.floor(qWait.startDay)}: Ali asked on the Payments spec "Do refunds need manager approval?" It went unanswered for ${Math.round(qWait.daysWaited)} days. 4 tickets waited on it.`,
    explanation: 'The answer finally came in a Jira comment on PAY-8 and never reached the spec, so the integration ticket was reopened 3 days later to add the approval step.',
    confidence: 'likely',
    heldIssueKeys: ['PAY-7', 'PAY-8', 'PAY-9', 'PAY-10'],
    chainWaitIds: ['wait:undocumented_decision:D1'],
    sourceLinks: [
      { kind: 'page_comment', label: 'Ali\'s question on "Payments spec: Refunds"', url: events.find((e) => e.sourceId === 'c-spec-q').url },
      { kind: 'comment', label: 'Zara\'s answer on PAY-8 (6 days later)', url: commentUrl('PAY-8', 'c-answer') },
      { kind: 'comment', label: 'PAY-11 reopened for missing approval', url: commentUrl('PAY-11', 'c-16') },
    ],
  },
  {
    waitId: 'wait:review_wait:R11',
    rank: 2,
    kind: 'review_wait',
    day: Math.floor(waits[2].startDay),
    daysAdded: saved('wait:review_wait:R11'),
    daysSavedIfFixed: saved('wait:review_wait:R11'),
    headline: `Day ${Math.floor(waits[2].startDay)}: PAY-11 waited ${waits[2].extraDays} extra days for review while the only reviewer was away.`,
    explanation: 'Nobody else picked up the review. A second reviewer would have saved 2 days.',
    confidence: 'confirmed',
    heldIssueKeys: ['PAY-11'],
    sourceLinks: [{ kind: 'comment', label: 'Omar: "I\'m out until Wednesday"', url: commentUrl('PAY-11', 'c-15') }],
  },
  {
    waitId: 'wait:review_wait:R12',
    rank: 3,
    kind: 'review_wait',
    day: Math.floor(waits[3].startDay),
    daysAdded: 0,
    daysSavedIfFixed: 0,
    headline: 'PAY-12 sat in review for 4 days, but it was not on the critical path.',
    explanation: 'Long wait, zero impact on the release date.',
    confidence: 'confirmed',
    heldIssueKeys: ['PAY-12'],
    redHerring: true,
    sourceLinks: [{ kind: 'issue', label: 'PAY-12', url: issueUrl('PAY-12') }],
  },
];

const analysis = {
  release,
  waitingMap: { waits, edges, criticalPath },
  findings,
  analyzedAt: at(base.endDay + 1),
  algorithmVersion: 2,
  // Not part of AnalysisResult: notes for the demo and tests.
  _redHerrings: story.RED_HERRINGS,
};

// ---------------------------------------------------------------- AI prompt test set
const labels = story.COMMENTS.filter((c) => c.label).map((c) => ({
  eventId: eventIdOf(c.id),
  text: c.text,
  expectedLabel: c.label,
  ...(c.answers ? { answersEventId: eventIdOf(c.answers) } : {}),
  ...(c.answeredBy ? { expectedAnsweredByEventId: eventIdOf(c.answeredBy) } : {}),
  ...(c.undocumented ? { expectedDecisionUndocumented: true } : {}),
}));
// The question's expected answer:
const q = labels.find((l) => l.eventId === eventIdOf('c-spec-q'));
q.expectedAnsweredByEventId = eventIdOf('c-answer');

// ---------------------------------------------------------------- watch mode mock
const warnings = [
  {
    id: 'warn:PAY-29:demo-live-question',
    issueKey: 'PAY-29',
    patternId: 'unanswered-question-2d',
    kind: 'unanswered_question',
    startEventId: 'page_comment:PAGE_REFUNDS_SPEC:live-q',
    daysWaiting: 2,
    message: `This question has waited 2 days. Last time, a wait like this delayed v2.3 by ${Math.round(saved('wait:unanswered_question:Q1'))} days.`,
    sourceLinks: [{ kind: 'page_comment', label: 'Question on "Payments spec: Refunds"', url: `${SITE}/wiki/pages/viewpage.action?pageId=PAGE_REFUNDS_SPEC&focusedCommentId=live-q` }],
    createdAt: '2026-12-20T09:00:00Z',
  },
];

const write = (name, data) => {
  writeFileSync(join(outDir, name), JSON.stringify(data, null, 2) + '\n');
  console.log(`wrote src/shared/mock/${name}`);
};
write('v2.3-timeline.json', timeline);
write('v2.3-analysis.expected.json', analysis);
write('comment-labels.expected.json', labels);
write('warnings.mock.json', warnings);
console.log(`\n${events.length} events, ${timeline.initialIssues.length} issues at start, ends day ${round1(base.endDay)}, fell behind on day ${fellBehindOnDay}`);
