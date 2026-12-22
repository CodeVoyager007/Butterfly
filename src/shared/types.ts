/**
 * Butterfly shared data contracts.
 *
 * EVERY part of the app imports from this file: backend (Humema Israr), AI (Ayesha Mughal),
 * frontend (Sadaqat), demo data + tests (Humema Israr).
 *
 * Rules:
 *  - Change this file only through a PR that tags the whole team.
 *  - Add fields as optional first (`field?: T`) so nobody's code breaks.
 *  - All times are ISO 8601 strings in UTC, e.g. "2026-11-03T09:15:00Z".
 *  - "Day" numbers are release-relative: day 0 = release start date.
 *
 * Who makes / uses each type is noted above it. See docs/architecture.md section 5.
 */

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

/** ISO 8601 UTC timestamp string. */
export type ISODateTime = string;

/** Release-relative day index. Day 0 = release start. Can be fractional in math, integer in UI. */
export type DayIndex = number;

export interface Person {
  accountId: string;
  displayName: string;
  avatarUrl?: string;
}

/** A clickable link back to the exact Jira / Confluence source. */
export interface SourceLink {
  kind: 'issue' | 'comment' | 'page' | 'page_version' | 'page_comment';
  label: string; // e.g. "PAY-12 comment by Ali" or "Payments spec v4"
  url: string; // full URL on the site
}

// ---------------------------------------------------------------------------
// Release
// Owner: Humema Israr (backend/collect)   Used by: Sadaqat, Ayesha Mughal, Rovo
// ---------------------------------------------------------------------------

export interface ReleaseRef {
  projectKey: string; // "PAY"
  versionId: string; // Jira fix version id
  name: string; // "v2.3"
}

export interface ReleaseSummary extends ReleaseRef {
  startDate: ISODateTime; // first issue created or sprint start, whichever earlier
  plannedEndDate: ISODateTime; // Jira version releaseDate as originally planned
  actualEndDate: ISODateTime | null; // when the last issue was done / version released; null = live
  daysLate: number; // actualEnd - plannedEnd in days rounded to one decimal (0 if on time or live)
  issueKeys: string[];
  confluencePageIds: string[]; // pages linked from the release's issues
  /** Board columns in order, so the replay can draw them. */
  columns: BoardColumn[];
}

export interface BoardColumn {
  name: string; // "To Do", "In Progress", "In Review", "Done"
  statuses: string[]; // Jira status names that map to this column
}

// ---------------------------------------------------------------------------
// Timeline
// Owner: Humema Israr (backend/timeline)   Used by: Sadaqat (slider), Ayesha Mughal (labels)
// ---------------------------------------------------------------------------

export type TimelineEventType =
  | 'issue_created'
  | 'status_change'
  | 'assignee_change'
  | 'comment' // Jira issue comment
  | 'link_added' // issue link, e.g. "is blocked by"
  | 'link_removed'
  | 'page_created'
  | 'page_edit' // new Confluence page version
  | 'page_comment' // Confluence footer or inline comment
  | 'release_date_change'; // fix version release date moved

export interface TimelineEvent {
  id: string; // stable, unique. Convention: "<type>:<issueKey|pageId>:<sourceId>"
  time: ISODateTime;
  day: DayIndex; // computed by backend so the UI does not have to
  type: TimelineEventType;
  issueKey?: string; // set for Jira events
  pageId?: string; // set for Confluence events
  pageTitle?: string;
  author: Person;
  /** Comment body as plain text (ADF flattened), or edit summary. Trimmed to 2,000 chars. */
  text?: string;
  /** status_change: from/to status. assignee_change: from/to name. release_date_change: dates. */
  from?: string;
  to?: string;
  /** link_added / link_removed */
  linkType?: string; // "blocks", "is blocked by", "relates to"
  linkedIssueKey?: string;
  /** Jira comment id or Confluence comment id / version number, for building links. */
  sourceId?: string;
  /** If this comment replies to / mentions another event (Confluence reply, Jira quote). */
  replyToEventId?: string;
  url: string;
}

/** Issue state at the start of the release, so the replay has a first frame. */
export interface IssueSnapshot {
  issueKey: string;
  summary: string;
  issueType: string; // "Story", "Bug", "Task"
  status: string;
  assignee?: Person;
  storyPoints?: number;
  /** Confluence pages linked from this issue (remote links). Used to tie spec comments to issues. */
  linkedPageIds?: string[];
  /** Issue keys this issue "is blocked by" at release start. Later changes come as link events. */
  blockedBy?: string[];
  url: string;
}

export interface Timeline {
  release: ReleaseSummary;
  initialIssues: IssueSnapshot[];
  events: TimelineEvent[]; // sorted by time ascending
  /** First day the projected end passed the planned end. The release line turns red here. */
  fellBehindOnDay: DayIndex | null;
}

// ---------------------------------------------------------------------------
// Comment labels (AI)
// Made by: Ayesha Mughal (ai/labels)   Used by: Humema Israr (waiting map), Sadaqat (icons)
// ---------------------------------------------------------------------------

export type CommentLabelKind = 'question' | 'decision' | 'blocker' | 'chat';

export interface CommentLabel {
  eventId: string; // TimelineEvent.id of the comment
  label: CommentLabelKind;
  /** For questions: the TimelineEvent.id of the comment that answered it, if any. */
  answeredByEventId?: string;
  answeredAt?: ISODateTime;
  /** For decisions: true if the decision was never written into a Confluence page. */
  decisionUndocumented?: boolean;
  /** Issues the question/blocker is about, beyond the one it was posted on (AI-extracted). */
  mentionsIssueKeys?: string[];
  /** 0..1 model confidence. Below 0.6 the finding is shown as "likely", never "confirmed". */
  score: number;
  /** One short reason from the model, for debugging and prompt tests. Not shown to users. */
  reason?: string;
}

// ---------------------------------------------------------------------------
// Waits + waiting map
// Owner: Humema Israr (backend/waits) using Ayesha Mughal's labels   Used by: Humema Israr, Sadaqat, Ayesha Mughal
// ---------------------------------------------------------------------------

export type WaitKind =
  | 'unanswered_question' // AI: question comment, answer came late or never
  | 'review_wait' // data: status sat in "In Review" (or similar)
  | 'blocker_link' // data: "is blocked by" link open while blocker was not done
  | 'undocumented_decision' // AI: decision only in a comment, caused rework/confusion later
  | 'stuck_status'; // data: no events at all on an in-progress issue for N days

/** Where the wait was detected. "data" waits can be "confirmed"; "ai" waits are at best "likely". */
export type WaitOrigin = 'data' | 'ai';

export interface Wait {
  id: string; // "wait:<kind>:<startEventId>"
  kind: WaitKind;
  origin: WaitOrigin;
  startEventId: string; // the question comment, the move into review, the link added...
  endEventId?: string; // the answer, the move out of review... undefined if never ended
  startTime: ISODateTime;
  endTime: ISODateTime; // if never ended: release actual end (or "now" for live)
  startDay: DayIndex;
  endDay: DayIndex;
  daysWaited: number; // endDay - startDay, 1 decimal
  /** Issues that could not progress because of this wait. */
  heldIssueKeys: string[];
  /**
   * Chained wait: this wait was started BY the end of another wait (e.g. the late answer to a
   * question was a decision that was never documented, which later caused rework).
   * What-if on the parent removes the whole chain. See docs/architecture.md §6.
   */
  parentWaitId?: string;
  /** For review_wait / rework: extra days added to the held issue beyond its normal flow. */
  extraDays?: number;
  /** Where the wait happened (issue key or Confluence page id) for display. */
  locationIssueKey?: string;
  locationPageId?: string;
}

/** Edge in the waiting map: `from` held up `to`. Used to draw the waiting chain view. */
export interface WaitEdge {
  from: { type: 'wait'; id: string } | { type: 'issue'; key: string };
  to: { type: 'issue'; key: string };
  days: number;
}

export interface WaitingMap {
  waits: Wait[];
  edges: WaitEdge[];
  /** Ordered issue keys + waits on the critical path, from release end backwards. */
  criticalPath: Array<{ type: 'wait'; id: string } | { type: 'issue'; key: string }>;
}

// ---------------------------------------------------------------------------
// Findings (the butterflies)
// Owner: Humema Israr (score, what-if) + Ayesha Mughal (explanation)   Used by: Sadaqat, Rovo
// ---------------------------------------------------------------------------

/**
 * "confirmed": wait is from data AND on the critical path.
 * "likely":    wait depends on an AI label, or AI score < 0.6, or only partly on the path.
 */
export type Confidence = 'confirmed' | 'likely';

export interface Finding {
  waitId: string;
  rank: number; // 1 = the butterfly
  kind: WaitKind;
  day: DayIndex; // day the wait started, "Day 3"
  /** Days this wait added to the release end. Same calculation as what-if (see architecture §6). */
  daysAdded: number;
  /** Days earlier the release could have shipped if this wait had not happened. */
  daysSavedIfFixed: number;
  /** One plain sentence from Forge LLM. Fallback template if LLM fails. */
  headline: string; // "Ali asked on the Payments spec ... unanswered for 6 days. 4 tickets waited."
  explanation: string; // 1 to 2 sentences, may mention the red herring if relevant
  confidence: Confidence;
  heldIssueKeys: string[];
  /** Child waits included in this finding's what-if (the chain started by this moment). */
  chainWaitIds?: string[];
  sourceLinks: SourceLink[]; // first link = the exact moment (comment / version)
  /** True if it looked guilty (big, noisy) but calculation says it did not delay the release. */
  redHerring?: boolean;
}

export interface WhatIfResult {
  waitId: string;
  originalEndDate: ISODateTime;
  newEndDate: ISODateTime;
  daysSaved: number;
  /** Day the wait would have ended in the scenario, e.g. "answered on day 3". */
  fixedOnDay: DayIndex;
}

/** Everything the findings panel needs, in one response. */
export interface AnalysisResult {
  release: ReleaseSummary;
  waitingMap: WaitingMap;
  findings: Finding[]; // sorted by rank, top 5 shown, red herrings included at the end
  analyzedAt: ISODateTime;
  /** Bump when the algorithm changes so cached results are recomputed. */
  algorithmVersion: number;
}

// ---------------------------------------------------------------------------
// Watch mode
// Owner: Humema Israr (scheduled trigger) + Ayesha Mughal (patterns)   Used by: Sadaqat (issue panel), Rovo
// ---------------------------------------------------------------------------

export interface WatchPattern {
  id: string; // "unanswered-question-2d"
  kind: WaitKind;
  thresholdDays: number; // warn when a live wait reaches this
  /** Learned from past findings: the biggest delay this pattern caused before. */
  pastFindingWaitId?: string;
  pastReleaseName?: string; // "v2.3"
  pastDaysAdded?: number; // 9
}

export interface WatchWarning {
  id: string; // "warn:<issueKey>:<startEventId>"
  issueKey: string;
  patternId: string;
  kind: WaitKind;
  startEventId: string;
  daysWaiting: number;
  message: string; // "This question has waited 2 days. Last time, a wait like this delayed v2.3 by 9 days."
  sourceLinks: SourceLink[];
  createdAt: ISODateTime;
  dismissed?: boolean;
}

// ---------------------------------------------------------------------------
// Analysis job (heavy work runs async, UI polls)
// ---------------------------------------------------------------------------

export type JobState = 'queued' | 'collecting' | 'labeling' | 'scoring' | 'explaining' | 'done' | 'failed';

export interface AnalysisJobStatus {
  jobId: string;
  release: ReleaseRef;
  state: JobState;
  progress: number; // 0..100
  message?: string; // "Reading 28 issues..."
  error?: string;
  startedAt: ISODateTime;
  finishedAt?: ISODateTime;
}

// ---------------------------------------------------------------------------
// Resolver contracts: frontend `invoke(name, payload)` ↔ backend resolver.
// Humema Israr implements, Sadaqat calls. Names are fixed; add new ones here first.
// ---------------------------------------------------------------------------

export interface ResolverContracts {
  getWatchMode: { payload: Record<string, never>; result: boolean };
  setWatchMode: { payload: { enabled: boolean }; result: boolean };
  getReleaseAnalysis: { payload: { releaseId: string; projectKey?: string }; result: AnalysisResult };
  requestConfluenceApproval: {
    payload: { projectKey: string; releaseId: string; releaseName: string; content: string; spaceKey?: string };
    result: { approvalId: string; pageUrl: string; status: 'created'; message: string };
  };
  listReleases: { payload: { projectKey?: string }; result: ReleaseSummary[] };
  startAnalysis: { payload: ReleaseRef & { force?: boolean }; result: AnalysisJobStatus };
  getJobStatus: { payload: { jobId: string }; result: AnalysisJobStatus };
  getTimeline: { payload: ReleaseRef; result: Timeline };
  getFindings: { payload: ReleaseRef; result: AnalysisResult };
  getWhatIf: { payload: ReleaseRef & { waitId: string }; result: WhatIfResult };
  getIssueWarnings: { payload: { issueKey?: string; projectKey?: string; releaseId?: string }; result: WatchWarning[] };
  dismissWarning: { payload: { warningId: string }; result: { ok: true } };
}

export type ResolverName = keyof ResolverContracts;

/** Every resolver returns this envelope so the UI can show errors consistently. */
export type ResolverResponse<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string } };

export type ErrorCode =
  | 'NOT_FOUND'
  | 'NOT_ANALYZED_YET' // call startAnalysis first
  | 'RATE_LIMITED'
  | 'PERMISSION_DENIED'
  | 'LLM_FAILED' // findings still returned with template explanations
  | 'INTERNAL';

// ---------------------------------------------------------------------------
// Rovo action inputs (Ayesha Mughal). Rovo asks the user to confirm before these run.
// ---------------------------------------------------------------------------

export interface CreateFollowUpTicketInput {
  projectKey: string;
  waitId: string;
  summary: string; // "Answer: Do refunds need manager approval?"
}

export interface CreateRetroPageInput {
  projectKey: string;
  versionId: string;
  spaceKey: string;
}

// ---------------------------------------------------------------------------
// Storage keys (Forge KVS). Keep all keys here so nobody collides.
// ---------------------------------------------------------------------------

export const STORAGE_KEYS = {
  watchEnabled: (projectKey: string) => 'watch-enabled:' + projectKey,
  retro: (project: string, space: string, version: string, account: string) =>
    ['retro', project, space, version, account].join(':'),
  timeline: (projectKey: string, versionId: string) => `timeline:${projectKey}:${versionId}`,
  timelineChunk: (projectKey: string, versionId: string, n: number) =>
    `timeline:${projectKey}:${versionId}:chunk:${n}`,
  labels: (projectKey: string, versionId: string) => `labels:${projectKey}:${versionId}`,
  analysis: (projectKey: string, versionId: string) => `analysis:${projectKey}:${versionId}`,
  job: (jobId: string) => `job:${jobId}`,
  patterns: (projectKey: string) => `patterns:${projectKey}`,
  warnings: (issueKey: string) => `warnings:${issueKey}`,
  settings: (projectKey: string) => `settings:${projectKey}`,
} as const;

export const ALGORITHM_VERSION = 2;

/** Tunables. Kept here so QA and the demo can change them in one place. */
export const DEFAULTS = {
  watchQuestionThresholdDays: 2,
  watchReviewThresholdDays: 2,
  stuckStatusDays: 3,
  minFindingDays: 0.5, // waits that save less than this are not shown as findings
  maxFindingsShown: 5,
  aiConfirmedMinScore: 0.6,
  reviewStatuses: ['In Review', 'Code Review', 'Review'],
  doneStatuses: ['Done', 'Closed', 'Resolved'],
} as const;
