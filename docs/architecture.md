# Butterfly architecture

Owner: Humema Israr. Last updated: Dec 15, 2026. Change by telling Humema Israr, then push to `main`.

All diagrams are Mermaid: they render on GitHub. To export a PNG for Devpost, paste into
<https://mermaid.live> and download.

**Goal:** explain *why* a release slipped by replaying Jira + Confluence history, finding waits,
scoring their impact on the critical path, and explaining the top cause with evidence.

**Core rule:** numbers come from deterministic calculation; AI only labels text and explains.

---

## 1. Big picture

Butterfly is **one Forge app** (one `manifest.yml`) with three entry points into the same backend:
the Jira project page (Custom UI), the Jira issue panel (watch warnings), and the Rovo agent.

```mermaid
flowchart LR
  subgraph Atlassian["Atlassian Cloud (customer site)"]
    JIRA[(Jira<br/>issues, changelog,<br/>comments, links, versions)]
    CONF[(Confluence<br/>page versions,<br/>comments)]
    ROVO([Rovo chat])
  end

  subgraph Forge["Butterfly Forge app (runs on Atlassian infra)"]
    direction TB
    subgraph UI["Custom UI: static/frontend (Sadaqat)"]
      PP[Project page<br/>Release picker · Rewind slider<br/>Board replay · Findings · What-if]
      IP[Issue panel<br/>Watch warning]
    end

    RES[Resolvers: src/index.ts<br/>getTimeline · getFindings · getWhatIf ...]

    subgraph BE["Backend: src/backend (Faria Mustaqim)"]
      COL[Collector<br/>HistorySource]
      TL[Timeline builder]
      WM[Waiting map + critical path]
      WI[What-if / scoring]
      WATCH[Watch checker]
    end

    subgraph AI["AI: src/ai (Ayesha Mughal)"]
      LAB[Comment labeler<br/>question/decision/blocker/chat]
      ANS[Answer matcher]
      EXP[Explainer]
      PAT[Watch patterns]
      AG[Rovo agent + actions]
    end

    Q[[Async queue<br/>analysis job]]
    SCH[[scheduledTrigger<br/>hourly]]
    KVS[(Forge KVS<br/>timelines, labels,<br/>findings, warnings)]
    LLM{{Forge LLM}}
  end

  PP -- "invoke()" --> RES
  IP -- "invoke()" --> RES
  RES -- "startAnalysis" --> Q
  Q --> COL --> TL --> LAB --> ANS --> WM --> WI --> EXP
  COL -- requestJira --> JIRA
  COL -- requestConfluence --> CONF
  LAB & ANS & EXP --> LLM
  TL & ANS & WI & EXP --> KVS
  RES -- read cache --> KVS
  SCH --> WATCH --> PAT
  WATCH --> KVS
  ROVO <--> AG
  AG -- reads findings --> KVS
  AG -- "create ticket (user approves)" --> JIRA
  AG -- "retro page (user approves)" --> CONF
```

If the LLM fails, findings still appear with a template sentence.

---

## 2. Forge modules (what goes in `manifest.yml`)

Faria Mustaqim owns the manifest; Ayesha Mughal adds the Rovo parts. Verify exact keys against `forge create` output
and the Forge docs on day 1 (gate G0): Forge LLM is new and its manifest shape may differ.

| Module | Key (suggested) | Purpose | Owner |
| --- | --- | --- | --- |
| `jira:projectPage` | `butterfly-project-page` | Main UI: picker, rewind, findings, what-if | Sadaqat |
| `jira:issuePanel` | `butterfly-issue-panel` | Watch mode warning on a live issue | Sadaqat |
| `function` | `resolver` | Resolver handler for both UIs | Faria Mustaqim |
| `consumer` + `queue` (`@forge/events`) | `analysis-queue` | Runs the heavy analysis async (avoids the ~25 s resolver limit) | Faria Mustaqim |
| `scheduledTrigger` | `watch-trigger` (interval `hour`) | Watch mode checks | Faria Mustaqim |
| `rovo:agent` | `butterfly-agent` | "Why did v2.3 slip?" | Ayesha Mughal |
| `action` | `get-release-findings` (GET) | Agent reads findings | Ayesha Mughal |
| `action` | `get-live-risks` (GET) | Agent reads watch warnings | Ayesha Mughal |
| `action` | `create-follow-up-ticket` (CREATE) | Rovo asks user to confirm first | Ayesha Mughal |
| `action` | `create-retro-page` (CREATE) | Rovo asks user to confirm first | Ayesha Mughal |
| `resources` | `main` → `static/frontend/build` | Custom UI bundle | Sadaqat |
| LLM | per Forge LLM docs | Model access for `@forge/llm` | Ayesha Mughal |

**Scopes** (start minimal, add when a call fails with 403):
`read:jira-work`, `write:jira-work` (follow-up ticket), `read:jira-user`,
`read:confluence-content.all`, `read:page:confluence`, `write:confluence-content` (retro page),
`storage:app`.

**Resolvers** (names fixed in `ResolverContracts`, types.ts): `listReleases`, `startAnalysis`,
`getJobStatus`, `getTimeline`, `getFindings`, `getWhatIf`, `getIssueWarnings`, `dismissWarning`.
All return the `ResolverResponse<T>` envelope.

---

## 3. Folder layout and module boundaries

This is a **monorepo**: one Git repo, one Forge app. Root `package.json` holds the Forge backend
dependencies; `static/frontend` is an npm workspace with its own `package.json` (React + Vite).

```
src/
  index.ts                     resolver definitions + exports for consumer, trigger, Rovo actions
  shared/
    types.ts                   THE contract (section 5)
    mock/                      generated demo JSON in contract shapes
  backend/
    sources/
      HistorySource.ts         interface: getRelease, getIssues, getChangelog, getComments, getPages...
      JiraHistorySource.ts     live: requestJira / requestConfluence
      FixtureHistorySource.ts  demo: reads src/shared/mock/v2.3-timeline.json
    collect.ts                 pulls everything for one release via a HistorySource
    timeline.ts                merge + sort → Timeline
    waits.ts                   detect waits (data + AI labels) → Wait[]
    waitingMap.ts              edges + critical path → WaitingMap
    whatIf.ts                  shift-and-propagate simulation → days saved
    findings.ts                rank, confidence, hand to AI explainer → Finding[]
    jobs.ts                    analysis job state machine (queue consumer)
    watch.ts                   scheduled watch checks → WatchWarning[]
    storage.ts                 KVS helpers, chunking, STORAGE_KEYS
  ai/
    labelComments.ts           batch label comments → CommentLabel[]
    matchAnswers.ts            question → answering comment
    explain.ts                 Finding → headline + explanation
    patterns.ts                past findings → WatchPattern[]
    rovo/agentPrompt.md        agent instructions
    rovo/actions.ts            Rovo action handlers
    prompts/                   prompt text + JSON output schemas
static/frontend/               React app (workspace, built by Vite)
scripts/seed/                  demo story, reference scheduler, fixture builder, Jira seeder
```

**Rules of the boundary**

- `src/ai` never calls Jira/Confluence directly. It gets text in, returns labels/sentences out.
- `src/backend` never calls the LLM directly. It calls functions exported by `src/ai`.
- The frontend only talks to resolvers named in `ResolverContracts`. No direct REST.
- `HistorySource` is the only place that knows where data comes from. That is what makes demo mode,
  unit tests and the live site all run the same code.

---

## 4. Analysis pipeline (sequence)

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant UI as Project page (React)
  participant R as Resolver
  participant Q as Async queue consumer
  participant HS as HistorySource
  participant AI as src/ai (Forge LLM)
  participant K as Forge KVS

  U->>UI: pick project + release v2.3
  UI->>R: getFindings(v2.3)
  R->>K: analysis:PAY:10023 ?
  alt cached and algorithmVersion matches
    K-->>R: AnalysisResult
    R-->>UI: ok + data (instant)
  else not analysed yet
    R-->>UI: error NOT_ANALYZED_YET
    UI->>R: startAnalysis(v2.3)
    R->>Q: push job, save job status "queued"
    R-->>UI: AnalysisJobStatus
    loop every 2 s
      UI->>R: getJobStatus(jobId)
    end
    Q->>HS: release, issues, changelogs, comments, links, pages
    Q->>K: timeline (chunked) — state "collecting"
    Q->>AI: label comments (batches of ~20) — state "labeling"
    AI-->>Q: CommentLabel[] (+ answer matches)
    Q->>Q: waits → waiting map → critical path → what-if per wait — state "scoring"
    Q->>AI: explain top findings — state "explaining"
    AI-->>Q: headline + explanation (or template on failure)
    Q->>K: AnalysisResult, state "done"
    UI->>R: getTimeline + getFindings
    R-->>UI: Timeline + AnalysisResult
  end
  U->>UI: drag slider / click a finding
  UI->>R: getWhatIf(waitId)
  R-->>UI: WhatIfResult (from cache, computed in scoring step)
```

---

## 5. Data contracts (summary of `src/shared/types.ts`)

```mermaid
classDiagram
  direction LR
  class ReleaseSummary {
    projectKey, versionId, name
    startDate, plannedEndDate, actualEndDate
    daysLate, issueKeys[], confluencePageIds[]
    columns: BoardColumn[]
  }
  class Timeline {
    release: ReleaseSummary
    initialIssues: IssueSnapshot[]
    events: TimelineEvent[]
    fellBehindOnDay
  }
  class TimelineEvent {
    id, time, day, type
    issueKey | pageId
    author, text, from, to
    linkType, linkedIssueKey, url
  }
  class CommentLabel {
    eventId
    label: question|decision|blocker|chat
    answeredByEventId, answeredAt
    decisionUndocumented, score
  }
  class Wait {
    id, kind, origin: data|ai
    startEventId, endEventId
    startDay, endDay, daysWaited
    heldIssueKeys[], parentWaitId
  }
  class WaitingMap {
    waits: Wait[]
    edges: WaitEdge[]
    criticalPath[]
  }
  class Finding {
    waitId, rank, day
    daysAdded, daysSavedIfFixed
    headline, explanation
    confidence: confirmed|likely
    heldIssueKeys[], chainWaitIds[]
    sourceLinks[], redHerring
  }
  class AnalysisResult {
    release, waitingMap
    findings: Finding[]
    algorithmVersion
  }
  class WatchWarning {
    issueKey, patternId, kind
    daysWaiting, message, sourceLinks[]
  }
  Timeline --> ReleaseSummary
  Timeline --> TimelineEvent
  CommentLabel ..> TimelineEvent : labels a comment
  Wait ..> TimelineEvent : starts/ends at
  WaitingMap --> Wait
  Finding ..> Wait : explains
  AnalysisResult --> WaitingMap
  AnalysisResult --> Finding
  WatchWarning ..> Finding : "last time..."
```

| Type | Made by | Used by |
| --- | --- | --- |
| `TimelineEvent`, `Timeline` | Faria Mustaqim | Sadaqat (slider, replay), Ayesha Mughal (comment text) |
| `CommentLabel` | Ayesha Mughal | Faria Mustaqim (waits) |
| `Wait`, `WaitingMap` | Faria Mustaqim | Faria Mustaqim, Sadaqat (chain view), Ayesha Mughal (explanations) |
| `Finding`, `WhatIfResult`, `AnalysisResult` | Faria Mustaqim + Ayesha Mughal (text) | Sadaqat, Rovo |
| `WatchPattern`, `WatchWarning` | Ayesha Mughal (patterns), Faria Mustaqim (trigger) | Sadaqat (issue panel), Rovo |

---

## 6. The algorithm (Faria Mustaqim: this is the part judges will poke at)

### 6.1 Timeline

- Collect issue changelog (status, assignee), comments, issue links, fix version date changes.
- Collect linked Confluence page versions and comments (pages found via issue remote links).
- Normalize into `TimelineEvent[]`, sort by `time`, compute release-relative `day`.
- **Planned end** = fix version release date as first set. **Actual end** = latest Done among the
  version's issues (or the version release event, whichever is later). Shown in the UI.

### 6.2 Detect waits

| Wait kind | Origin | Start | End | Held issues |
| --- | --- | --- | --- | --- |
| `unanswered_question` | AI label | question comment | answering comment (`answeredByEventId`) or release end | issue the question is on + issues that mention it (`mentionsIssueKeys`) + issues linked to the same Confluence page that show no progress during the wait |
| `review_wait` | data | status → In Review | status leaves In Review | that issue. Only time **beyond the normal review time** for that team counts (`extraDays`) |
| `blocker_link` | data | link "is blocked by X" added, X not done | X done or link removed | the blocked issue |
| `undocumented_decision` | AI label | decision comment with `decisionUndocumented` | issue reopened / rework done | issue(s) reopened that cite the decision. `parentWaitId` = the question it answered |
| `stuck_status` | data | last event on an In Progress issue | next event | that issue (only if ≥ `DEFAULTS.stuckStatusDays`) |

"Held, with no progress" = the held issue has no move to In Progress/In Review during the wait, or
has a blocker-type comment pointing at the wait. This keeps the AI part small and checkable.

### 6.3 Waiting map

- Edges `wait → issue` for every held issue, and `issue → issue` for dependencies.
- **Chains:** link waits with `parentWaitId` when one wait starts the next (question answered late →
  the answer is an undocumented decision → rework). A chain is one "moment" for the what-if.

### 6.4 What-if = shift and propagate (this is also the score)

For a wait `w` **plus its whole chain** of children:

1. Rebuild a schedule from history: for each issue, `start`, its own working time (In Progress +
   normal review), dependencies (`blockedBy` + holding waits).
2. Remove `w` and its chain. Each held issue may now start as soon as its dependencies and any
   *other* waits allow.
3. Keep each issue's own working time the same. Recompute `done` in dependency order (topological sort).
4. `newEnd = max(done)`; `daysSaved = oldEnd − newEnd` (never negative, 1 decimal).

`daysAdded = daysSavedIfFixed`. Because the chain is included, a moment can save **more** days than its
own wait lasted (the demo question waits 6 days but saves ~9, because the late answer also caused 3 days
of rework). Do **not** cap at the wait's own duration.

Rank by `daysSaved`, then `daysWaited`, then number of held issues. Waits saving less than
`DEFAULTS.minFindingDays` are not findings, **unless** they look guilty (long wait, many comments, P1):
those are returned with `redHerring: true` so the UI can show "looked guilty, wasn't".

**Critical path** = walk back from the issue with the latest `done`: at each issue, step to whatever
bound its start (the latest-ending holding wait, or the latest-finishing dependency). Stop at day 0.

### 6.5 "Fell behind" day (red release line)

First day `d` where remaining story points > ideal straight-line burndown + 20% of total points.
Ideal remaining = `total × (1 − d / plannedDays)`. On the demo data this is **day 7**.

### 6.6 Confidence

- `confirmed`: wait origin is `data`, evidence is direct, **and** it is on the critical path.
- `likely`: depends on an AI label, AI `score < DEFAULTS.aiConfirmedMinScore`, or impact is indirect.

### 6.7 Reference implementation and oracle

`scripts/seed/schedule.mjs` is a ~60-line version of 6.4 running on the story model.
`npm run demo:check` proves the demo numbers (11.4 days late, butterfly saves 9.4, red herrings 0).
Faria Mustaqim's Vitest suite should load `src/shared/mock/v2.3-timeline.json`, run the real pipeline (with
labels from `comment-labels.expected.json` instead of the LLM), and compare with
`v2.3-analysis.expected.json`: same rank order, days within ±0.5.

---

## 7. AI design (Ayesha Mughal)

**AI is used only for:** comment labelling, answer matching, one/two-sentence explanations, and composing
Rovo answers from retrieved findings.
**AI is NOT used for:** days-late math, critical path, what-if numbers, or inventing evidence links.
Every AI output must reference real `eventId`s/URLs.

```mermaid
flowchart LR
  C[Comments from timeline<br/>batches of ~20, with issue key,<br/>author, time, 2 previous comments] --> L[labelComments<br/>Forge LLM + JSON schema]
  L --> V{valid JSON?}
  V -- no --> R[retry once, then label = chat, score 0]
  V -- yes --> CL[CommentLabel list]
  CL --> M[matchAnswers<br/>for each question: later comments<br/>on same issue/page or mentioning it]
  M --> CL2[answeredByEventId, answeredAt]
  F[Top findings + source text] --> E[explain<br/>max 2 sentences, no numbers invented]
  E --> G{numbers in text<br/>match the Finding?}
  G -- no --> T[template sentence]
  G -- yes --> OUT[headline + explanation]
```

- **JSON output schemas** for every call; validate before use.
- **Numbers guard:** the explainer gets the numbers as input and must not change them; any number in
  the output that is not in the input → fall back to the template.
- **Prompt tests:** `src/shared/mock/comment-labels.expected.json` has 31 labelled comments from the
  demo story (target ≥ 90% correct, 100% on the butterfly question and its answer).
- **Cost/limits:** label each comment once, cache in KVS (`labels:<project>:<version>`).

### Rovo agent

```mermaid
sequenceDiagram
  actor U as User in Rovo
  participant A as Butterfly agent
  participant G as get-release-findings (GET)
  participant C as create-retro-page (CREATE)
  participant K as KVS
  participant CF as Confluence
  U->>A: Why did v2.3 slip?
  A->>G: projectKey=PAY, version=v2.3
  G->>K: analysis:PAY:10023
  K-->>G: AnalysisResult
  G-->>A: top findings + sourceLinks
  A-->>U: "Day 3 question on the spec, unanswered 6 days... [links]"
  U->>A: Write a retro page
  A->>U: Rovo confirmation: create page in PAYDOCS?
  U->>A: Approve
  A->>C: spaceKey, versionId
  C->>CF: create page (findings, what-if, links)
  CF-->>A: page URL
  A-->>U: link to retro page
```

If a release has not been analysed, the GET action starts the job and tells the user to ask again in a
minute (Rovo actions also have a time limit).

---

## 8. Watch mode

```mermaid
sequenceDiagram
  participant T as scheduledTrigger (hourly)
  participant W as watch.ts
  participant HS as HistorySource
  participant AI as labelComments
  participant K as KVS
  participant P as Issue panel
  T->>W: run
  W->>HS: open issues in active versions + comments since last run
  W->>AI: label NEW comments only
  W->>K: patterns:PAY (learned from past findings)
  W->>W: open question older than threshold? review > 2 days?
  W->>K: warnings:<issueKey>
  P->>K: getIssueWarnings(issueKey) on open
  P-->>P: "This question has waited 2 days. Last time, a wait like this delayed v2.3 by 9 days."
```

Patterns are simple rules (kind + threshold) enriched with the biggest past finding of that kind, so the
message can say "last time this cost N days". For the demo, `DEFAULTS.watchQuestionThresholdDays` can
be lowered to make a warning appear on a freshly seeded question.

---

## 9. Storage (Forge KVS)

All keys come from `STORAGE_KEYS` in types.ts. Bump `ALGORITHM_VERSION` when scoring changes.

| Key | Value | Written | Notes |
| --- | --- | --- | --- |
| `timeline:<proj>:<ver>` | `Timeline` minus events + chunk count | analysis job | |
| `timeline:<proj>:<ver>:chunk:<n>` | `TimelineEvent[]` (~200 per chunk) | analysis job | KVS values have a size limit (~240 KB); always chunk |
| `labels:<proj>:<ver>` | `CommentLabel[]` | labeler | Reused across re-analysis |
| `analysis:<proj>:<ver>` | `AnalysisResult` (+ what-ifs) | analysis job | Recompute if `algorithmVersion` changed |
| `job:<id>` | `AnalysisJobStatus` | job | UI polls |
| `patterns:<proj>` | `WatchPattern[]` | after analysis | |
| `warnings:<issueKey>` | `WatchWarning[]` | watch trigger | |
| `settings:<proj>` | `{ demoMode, thresholds }` | admin | `demoMode` switches HistorySource |

---

## 10. Observability

- Job states: `queued → collecting → labeling → scoring → explaining → done | failed`, with `progress`
  and `message` so the UI can show what's happening.
- Log resolver/job errors with `forge logs` (never log tokens or full comment bodies).
- UI shows friendly errors from the `ResolverResponse` envelope (`ErrorCode`).

---

## 11. Demo mode

Jira and Confluence do not let us backdate changelog or comment timestamps, so a v2.3 history from
November cannot be created for real in December. Therefore:

- **v2.3 replay runs on `FixtureHistorySource`** (`settings:<proj>.demoMode = true`), using
  `src/shared/mock/v2.3-timeline.json`, generated from `scripts/seed/story-v2.3.mjs`. The same
  pipeline (labels, waits, what-if, explanations) runs on it; only the data source differs.
- **Real issues still exist** on the dev site (seeded PAY-1..PAY-28 with the same keys), so every
  source link opens a real ticket/page.
- **v2.4 live sprint and watch mode run on `JiraHistorySource`** with real timestamps.

Full detail: [demo-data.md](demo-data.md).

---

## 12. Limits and risks

| Risk | Design answer |
| --- | --- |
| Resolver time limit (~25 s) | Heavy work in async queue consumer; UI polls `getJobStatus` |
| Jira/Confluence rate limits | One release at a time; changelog/comments paged; results cached in KVS; never re-fetch in UI |
| KVS value size | Chunk timeline events |
| LLM wrong/fails | Labels only affect `likely` findings; numbers never from LLM; template fallback |
| Messy real data | Call it "most likely cause, with evidence"; always show links and confidence |
| Can't backdate Jira timestamps | Demo mode via `FixtureHistorySource` (section 11) |
| Rovo not on dev site | Check at G0; if missing, the agent demo uses a site with Rovo enabled |
