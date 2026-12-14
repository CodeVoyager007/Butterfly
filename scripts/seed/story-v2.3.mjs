// The v2.3 demo story: a payments team ships 11 days late.
// The team blamed testing. The real butterfly: a spec question on day 3, unanswered for 6 days.
//
// This file is the single source of truth for demo data. Everything else is generated from it:
//   - build-fixture.mjs  → src/shared/mock/*.json (timeline + expected findings)
//   - check-fixture.mjs  → proves the story numbers with the reference scheduler
//   - seed-jira.mjs      → creates the same issues on the dev site
//
// Units: days are release-relative (day 0 = START_DATE). Fractions are fine (0.5 = 12 hours).

export const START_DATE = '2026-11-02T00:00:00Z'; // Monday, day 0
export const PLANNED_END_DAY = 21; // 2026-11-23
export const EXPECTED_ACTUAL_END_DAY = 32; // 2026-12-04 → 11 days late

export const PROJECT = { key: 'PAY', name: 'Payments', versionName: 'v2.3', versionId: '10023' };

export const SPEC_PAGE = {
  id: 'PAGE_REFUNDS_SPEC', // replaced with the real page id by seed-confluence / FixtureHistorySource
  title: 'Payments spec: Refunds',
};
export const DOCS_PAGE = { id: 'PAGE_API_DOCS', title: 'Payments API reference' };

export const PEOPLE = {
  ali: { accountId: 'demo-ali', displayName: 'Ali Raza' }, // developer, asks the question
  zara: { accountId: 'demo-zara', displayName: 'Zara Khan' }, // product manager, owns the spec
  omar: { accountId: 'demo-omar', displayName: 'Omar Siddiqui' }, // tech lead, main reviewer
  sana: { accountId: 'demo-sana', displayName: 'Sana Malik' }, // QA
  bilal: { accountId: 'demo-bilal', displayName: 'Bilal Ahmed' }, // developer
  hina: { accountId: 'demo-hina', displayName: 'Hina Javed' }, // frontend developer
};

// work = days In Progress, review = normal days In Review (0 = no review step).
// deps = must be Done before this starts. earliest = cannot start before this day.
// anchor = start relative to another issue's start (bugs found during QA).
// pages = linked Confluence pages.
export const ISSUES = [
  { key: 'PAY-1', type: 'Task', summary: 'Payments service skeleton', points: 2, assignee: 'bilal', work: 2, review: 1, earliest: 0 },
  { key: 'PAY-2', type: 'Task', summary: 'Payment database schema', points: 2, assignee: 'ali', work: 2, review: 1, earliest: 0 },
  { key: 'PAY-3', type: 'Story', summary: 'Card payment API', points: 5, assignee: 'bilal', work: 4, review: 1, deps: ['PAY-1', 'PAY-2'] },
  { key: 'PAY-4', type: 'Story', summary: 'Card payment form UI', points: 3, assignee: 'hina', work: 3, review: 1, deps: ['PAY-3'] },
  { key: 'PAY-5', type: 'Story', summary: '3-D Secure support', points: 3, assignee: 'bilal', work: 3, review: 1, deps: ['PAY-3'] },
  { key: 'PAY-6', type: 'Story', summary: 'Payment receipt email', points: 2, assignee: 'ali', work: 2, review: 1, deps: ['PAY-3'] },
  // ---- refunds track: the four tickets held by the butterfly question ----
  { key: 'PAY-7', type: 'Story', summary: 'Refund API endpoint', points: 5, assignee: 'ali', work: 4, review: 1, deps: ['PAY-2'], earliest: 3, pages: ['spec'] },
  { key: 'PAY-8', type: 'Story', summary: 'Refund approval workflow', points: 5, assignee: 'ali', work: 4, review: 1, deps: ['PAY-7'], pages: ['spec'] },
  { key: 'PAY-9', type: 'Story', summary: 'Refund screen in admin panel', points: 3, assignee: 'hina', work: 3, review: 1, deps: ['PAY-7'], pages: ['spec'] },
  { key: 'PAY-10', type: 'Story', summary: 'Refund notification emails', points: 2, assignee: 'bilal', work: 2, review: 1, deps: ['PAY-8'], pages: ['spec'] },
  { key: 'PAY-11', type: 'Story', summary: 'Refunds + payments end-to-end integration', points: 3, assignee: 'bilal', work: 3, review: 1, deps: ['PAY-4', 'PAY-8', 'PAY-9'], pages: ['spec'] },
  // ---- other work, mostly off the critical path ----
  { key: 'PAY-12', type: 'Story', summary: 'Payment logs dashboard', points: 3, assignee: 'hina', work: 3, review: 1, earliest: 5 },
  { key: 'PAY-13', type: 'Bug', summary: 'Currency shows 2 decimals for JPY', points: 1, assignee: 'ali', work: 1, review: 1, earliest: 6 },
  { key: 'PAY-14', type: 'Task', summary: 'Update payments API docs', points: 2, assignee: 'zara', work: 2, review: 1, earliest: 10, pages: ['docs'] },
  { key: 'PAY-15', type: 'Story', summary: 'Fraud check hook', points: 3, assignee: 'bilal', work: 3, review: 1, deps: ['PAY-3'] },
  { key: 'PAY-16', type: 'Story', summary: 'Webhook retries with backoff', points: 3, assignee: 'ali', work: 3, review: 1, deps: ['PAY-3'] },
  { key: 'PAY-17', type: 'Story', summary: 'Settlement report CSV export', points: 3, assignee: 'hina', work: 3, review: 1, earliest: 8 },
  { key: 'PAY-18', type: 'Story', summary: 'Saved cards', points: 5, assignee: 'hina', work: 4, review: 1, deps: ['PAY-3'] },
  { key: 'PAY-19', type: 'Task', summary: 'Admin role permissions for payments', points: 2, assignee: 'omar', work: 2, review: 1, earliest: 4 },
  { key: 'PAY-20', type: 'Story', summary: 'Accessible payment form (WCAG AA)', points: 2, assignee: 'hina', work: 2, review: 1, earliest: 9 },
  { key: 'PAY-21', type: 'Task', summary: 'Checkout analytics events', points: 2, assignee: 'ali', work: 2, review: 1, earliest: 11 },
  { key: 'PAY-22', type: 'Task', summary: 'Lint config for payments service', points: 1, assignee: 'omar', work: 1, review: 1, earliest: 1 },
  { key: 'PAY-23', type: 'Task', summary: 'Spike: payment provider sandbox limits', points: 2, assignee: 'bilal', work: 2, review: 1, earliest: 0 },
  { key: 'PAY-24', type: 'Task', summary: 'Load test card payments', points: 2, assignee: 'omar', work: 2, review: 1, deps: ['PAY-3'], earliest: 10 },
  // ---- the end of the release: the obvious suspect ----
  { key: 'PAY-25', type: 'Task', summary: 'QA regression testing for v2.3', points: 3, assignee: 'sana', work: 3, review: 0, deps: ['PAY-4', 'PAY-5', 'PAY-6', 'PAY-10', 'PAY-11', 'PAY-15', 'PAY-16', 'PAY-18'] },
  { key: 'PAY-26', type: 'Task', summary: 'Release v2.3 checklist', points: 1, assignee: 'omar', work: 1, review: 0, deps: ['PAY-25', 'PAY-27', 'PAY-28'] },
  // ---- bugs found during QA (created when QA starts, so they move with it in what-ifs) ----
  { key: 'PAY-27', type: 'Bug', summary: 'Refund amount rounds down by 1 cent', points: 1, assignee: 'ali', work: 0.5, review: 0.5, anchor: { key: 'PAY-25', offset: 0.2 }, createdAtStart: true },
  { key: 'PAY-28', type: 'Bug', summary: 'P1: Checkout crashes on Safari 17', points: 3, assignee: 'hina', work: 1, review: 0.3, anchor: { key: 'PAY-25', offset: 1 }, createdAtStart: true, priority: 'Highest' },
];

// Waits that really happened. effect:
//   hold        → held issues cannot start before the wait ends
//   extraReview → adds extraDays to the held issue's review
//   rework      → adds extraDays after the issue first reached Done (reopened)
export const WAITS = [
  {
    id: 'wait:unanswered_question:Q1',
    kind: 'unanswered_question',
    origin: 'ai',
    effect: 'hold',
    startDay: 3.4, // Ali's comment on the spec page, 09:36 on Nov 5
    endDay: 9.4, // Zara answers 6 days later... in a Jira comment on PAY-8, not on the spec
    held: ['PAY-7', 'PAY-8', 'PAY-9', 'PAY-10'],
    location: { pageId: 'spec' },
    isButterfly: true,
  },
  {
    id: 'wait:undocumented_decision:D1',
    kind: 'undocumented_decision',
    origin: 'ai',
    effect: 'rework',
    parent: 'wait:unanswered_question:Q1', // the answer itself was the undocumented decision
    extraDays: 3,
    held: ['PAY-11'],
    location: { issueKey: 'PAY-11' },
  },
  {
    id: 'wait:review_wait:R11',
    kind: 'review_wait',
    origin: 'data',
    effect: 'extraReview',
    extraDays: 2, // Omar on leave, nobody else reviewed
    held: ['PAY-11'],
    location: { issueKey: 'PAY-11' },
  },
  {
    id: 'wait:review_wait:R12',
    kind: 'review_wait',
    origin: 'data',
    effect: 'extraReview',
    extraDays: 3, // long review, but PAY-12 is not on the critical path → 0 days
    held: ['PAY-12'],
    location: { issueKey: 'PAY-12' },
  },
];

// Red herrings: things the team blamed. The calculation must give them ~0 days.
export const RED_HERRINGS = [
  { issueKey: 'PAY-28', why: 'Loud P1 bug with 9 comments, but fixed in a day in parallel with QA.' },
  { issueKey: 'PAY-25', why: 'QA took exactly its planned 3 days. It only started late.' },
];

// Comments and page events. day = release day (fractional). on = issue key or 'spec'/'docs'.
// role tells the AI prompt tests what the right label is.
export const COMMENTS = [
  { id: 'c-spec-1', day: 0.4, on: 'spec', type: 'page_edit', by: 'zara', text: 'First draft of the refunds spec: full and partial refunds, admin panel, emails.' },
  { id: 'c-1', day: 1.2, on: 'PAY-1', by: 'bilal', label: 'chat', text: 'Skeleton is up, using the same folder layout as orders-service.' },
  { id: 'c-2', day: 2.5, on: 'PAY-23', by: 'bilal', label: 'chat', text: 'Sandbox allows 25 requests per second, fine for load tests.' },
  // THE BUTTERFLY
  { id: 'c-spec-q', day: 3.4, on: 'spec', type: 'page_comment', by: 'ali', label: 'question', butterfly: true, text: 'Do refunds need manager approval? If yes, above what amount? This changes the API, the admin screen and the emails.' },
  { id: 'c-3', day: 3.7, on: 'PAY-7', by: 'ali', label: 'blocker', text: "Can't start the refund endpoint until we know if approval is needed. Asked on the spec page." },
  { id: 'c-4', day: 4.3, on: 'PAY-19', by: 'omar', label: 'chat', text: 'Adding a payments_admin role, will reuse it for refunds later.' },
  { id: 'c-5', day: 5.5, on: 'PAY-9', by: 'hina', label: 'blocker', text: 'Refund screen is waiting on the approval question on the spec, picking up the logs dashboard meanwhile.' },
  { id: 'c-6', day: 6.2, on: 'PAY-13', by: 'ali', label: 'chat', text: 'JPY has no minor unit, fixed with Intl.NumberFormat.' },
  { id: 'c-spec-nudge', day: 6.6, on: 'spec', type: 'page_comment', by: 'ali', label: 'question', replyTo: 'c-spec-q', text: '@Zara any update on the approval question? Four refund tickets are waiting on it.' },
  { id: 'c-7', day: 7.3, on: 'PAY-3', by: 'omar', label: 'chat', text: 'Looks good, merged. Nice test coverage.' },
  { id: 'c-8', day: 8.1, on: 'PAY-10', by: 'bilal', label: 'blocker', text: 'Emails depend on whether there is an approval step, waiting.' },
  // The late answer — and the undocumented decision (it never reaches the spec)
  { id: 'c-answer', day: 9.4, on: 'PAY-8', by: 'zara', label: 'decision', answers: 'c-spec-q', undocumented: true, text: 'Sorry, missed this! Yes: refunds above $500 need manager approval. Below that, automatic.' },
  { id: 'c-9', day: 10.4, on: 'PAY-14', by: 'zara', type: 'comment', label: 'chat', text: 'Starting the API docs update.' },
  { id: 'c-docs-1', day: 11.5, on: 'docs', type: 'page_edit', by: 'zara', text: 'Added card payment endpoints.' },
  { id: 'c-10', day: 8.1, on: 'PAY-12', by: 'hina', label: 'chat', text: 'Dashboard ready for review.' },
  { id: 'c-11', day: 10.2, on: 'PAY-12', by: 'hina', label: 'question', answeredBy: 'c-12', text: 'Omar can you review this when you get a chance?' },
  { id: 'c-12', day: 10.9, on: 'PAY-12', by: 'omar', label: 'chat', text: 'On it tomorrow.' },
  { id: 'c-13', day: 18.3, on: 'PAY-9', by: 'hina', label: 'chat', text: 'Admin refund screen done, used the spec page for the flow.' },
  { id: 'c-14', day: 22.4, on: 'PAY-11', by: 'bilal', label: 'chat', text: 'Integration ready for review.' },
  { id: 'c-15', day: 22.6, on: 'PAY-11', by: 'omar', label: 'blocker', text: "I'm out until Wednesday, will review when I'm back." },
  // The chain: the undocumented decision causes rework
  { id: 'c-16', day: 25.5, on: 'PAY-11', by: 'bilal', label: 'blocker', text: 'Reopening: admin refund screen lets $800 refunds through with no approval. The spec never mentions approval. Found the rule in a comment on PAY-8.' },
  { id: 'c-17', day: 25.7, on: 'PAY-11', by: 'zara', label: 'decision', text: 'Right, approval above $500 is required. I will add it to the spec.' },
  { id: 'c-spec-fix', day: 25.9, on: 'spec', type: 'page_edit', by: 'zara', text: 'Added: refunds above $500 need manager approval.' },
  { id: 'c-18', day: 27.5, on: 'PAY-11', by: 'bilal', label: 'chat', text: 'Approval step wired through API, admin screen and emails.' },
  // QA and the red herring bugs
  { id: 'c-19', day: 28.5, on: 'PAY-25', by: 'sana', label: 'chat', text: 'Starting regression for v2.3.' },
  { id: 'c-20', day: 29.4, on: 'PAY-28', by: 'sana', label: 'blocker', text: 'Checkout crashes on Safari 17 when 3-D Secure opens. P1.' },
  { id: 'c-21', day: 29.45, on: 'PAY-28', by: 'omar', label: 'chat', text: 'All hands on this one.' },
  { id: 'c-22', day: 29.6, on: 'PAY-28', by: 'hina', label: 'chat', text: 'Reproduced. The iframe sandbox attribute is missing allow-popups.' },
  { id: 'c-23', day: 29.8, on: 'PAY-28', by: 'zara', label: 'question', answeredBy: 'c-24', text: 'Do we need to tell customers?' },
  { id: 'c-24', day: 29.9, on: 'PAY-28', by: 'omar', label: 'decision', text: 'No, never reached production. Fix and move on.' },
  { id: 'c-25', day: 30.2, on: 'PAY-28', by: 'hina', label: 'chat', text: 'Fix pushed, one line.' },
  { id: 'c-26', day: 30.6, on: 'PAY-28', by: 'sana', label: 'chat', text: 'Verified on Safari 17 and 18.' },
  { id: 'c-27', day: 31.4, on: 'PAY-25', by: 'sana', label: 'chat', text: 'Regression passed.' },
  { id: 'c-28', day: 32.4, on: 'PAY-26', by: 'omar', label: 'chat', text: 'v2.3 released. Retro note: testing took forever this time.' },
];

// Release date moved in Jira when the team noticed (for the replay).
export const RELEASE_DATE_CHANGES = [{ day: 23.5, from: 21, to: 30, by: 'omar' }, { day: 30.5, from: 30, to: 32, by: 'omar' }];

// ---------------------------------------------------------------------------
// Live sprint for watch mode (v2.4): the same pattern starting again.
// Seeded with REAL timestamps by seed-jira.mjs. Seed it on Dec 18 or 19 so that by the demo
// recording (Dec 21/22) the question has genuinely waited 2+ days.
// ---------------------------------------------------------------------------
export const LIVE_SPRINT = {
  versionName: 'v2.4',
  issues: [
    { summary: 'Partial refunds API', type: 'Story', assignee: 'ali' },
    { summary: 'Partial refunds in admin panel', type: 'Story', assignee: 'hina' },
    { summary: 'Refund reason codes', type: 'Story', assignee: 'bilal' },
    { summary: 'Refund analytics events', type: 'Task', assignee: 'ali' },
  ],
  question: {
    on: 'spec',
    by: 'ali',
    text: 'For partial refunds, does the $500 approval limit apply to each partial refund or to the total refunded?',
    heldIssueIndexes: [0, 1],
  },
};
