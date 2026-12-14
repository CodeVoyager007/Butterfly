# Butterfly workflow

Two workflows in one page:
**A. User journey** (what the app does for a user), and
**B. Team workflow** (how the four of us build it without blocking each other).

---

## A. User journey

### A1. From picking a release to finding the butterfly

```mermaid
flowchart TD
  S([Open Jira project → Butterfly tab]) --> P[Pick a release<br/>e.g. v2.3, 11 days late]
  P --> C{Already analysed?}
  C -- yes --> V[Load timeline + findings instantly]
  C -- no --> J[Start analysis<br/>progress: collecting → labeling → scoring → explaining]
  J --> V
  V --> RW[Rewind: drag slider day by day<br/>board replays, comments pop up]
  RW --> RED[Release line turns red<br/>on day 7: 'falling behind']
  RED --> F[Findings panel<br/>#1 the butterfly, ranked list]
  F --> CH[Click finding → waiting chain<br/>question → 4 held tickets → reopen → release]
  CH --> SRC[Open source link<br/>exact comment / page version]
  CH --> WI[What-if card<br/>'Answered on day 3 → ship ~9 days earlier']
  F --> RH[Red herrings shown as<br/>'looked guilty, wasn't': P1 bug, QA]
  WI --> ACT{Act on it}
  ACT --> RT[Rovo: 'Write the retro page'<br/>user approves → Confluence page]
  ACT --> FT[Rovo: create follow-up ticket<br/>user approves → Jira issue]
  ACT --> WM[Watch mode on for the next release]
```

### A2. Never again (live project)

```mermaid
flowchart LR
  Q[Someone asks a question<br/>on a spec or ticket] --> H[Hourly watch check]
  H --> D{Unanswered ≥ 2 days?<br/>or review ≥ 2 days?}
  D -- no --> H
  D -- yes --> W[Warning on the held issues<br/>'Last time, this cost v2.3 9 days']
  W --> A[Team answers / reassigns review]
  W --> R[Ask Rovo: 'Is anything happening now<br/>that looks like last release?']
```

### A3. Screens (for Sadaqat)

| Screen / part | Data it needs (resolver → type) | Empty / loading state |
| --- | --- | --- |
| Release picker | `listReleases` → `ReleaseSummary[]` | "No released versions yet" |
| Analysis progress | `startAnalysis`, `getJobStatus` → `AnalysisJobStatus` | progress bar + `message` |
| Rewind slider + board replay | `getTimeline` → `Timeline` | skeleton board |
| Release date line | `Timeline.release.plannedEndDate`, `fellBehindOnDay` | |
| Findings panel | `getFindings` → `AnalysisResult.findings` | "No delays found, nice!" |
| Waiting chain view | `AnalysisResult.waitingMap` (`edges`, `criticalPath`) | |
| What-if card | `Finding.daysSavedIfFixed` or `getWhatIf` → `WhatIfResult` | |
| Issue warning panel | `getIssueWarnings` → `WatchWarning[]` | panel hidden when empty |

Until the backend is ready, import the files in `src/shared/mock/` directly.

---

## B. Team workflow

### B1. Who hands what to whom

```mermaid
flowchart LR
  H[Humema Israr<br/>types · demo data · docs · QA]
  F[Faria Mustaqim<br/>backend]
  A[Ayesha Mughal<br/>AI + Rovo]
  S[Sadaqat<br/>frontend]

  H -- "types.ts (Dec 15)" --> F & A & S
  H -- "mock JSON (Dec 15)" --> S
  H -- "v2.3 fixture + expected findings (Dec 16)" --> F
  H -- "31 labelled comments (Dec 16)" --> A
  H -- "seeded dev site (Dec 17)" --> F & A & S
  F -- "comments TimelineEvent[] (Dec 17)" --> A
  A -- "CommentLabel[] (Dec 18)" --> F
  F -- "resolvers: timeline, findings, what-if (Dec 19)" --> S
  A -- "headline + explanation + confidence (Dec 19)" --> F
  F -- "AnalysisResult in KVS (Dec 19)" --> A
  F -- "watch trigger + warnings (Dec 20)" --> S
  F & A & S -- "commits on main" --> H
  H -- "bug issues" --> F & A & S
```

**Unblocking rule:** nobody waits on a real hand-off. Until it arrives, use the mock in
`src/shared/mock/` with the same type. When the real thing lands, swap the import.

### B2. Day-by-day

```mermaid
gantt
  title Butterfly build plan (Karachi dates)
  dateFormat YYYY-MM-DD
  axisFormat %b %d

  section Humema Israr
  Repo, types, demo method, architecture   :done, h1, 2026-12-15, 1d
  Seed dev site + workflow diagram         :h2, 2026-12-16, 2d
  Test timeline on real data               :h3, 2026-12-18, 1d
  Bug fixing round 1                       :h4, 2026-12-19, 1d
  Bug fixing round 2 + README              :h5, 2026-12-20, 1d
  Full test run, screenshots, Devpost text :h6, 2026-12-21, 1d

  section Ayesha Mughal
  Forge LLM + Rovo smoke test              :a1, 2026-12-15, 1d
  Question detection                       :a2, 2026-12-16, 1d
  Answer matching                          :a3, 2026-12-17, 1d
  Prompt tests (31 comments)               :a4, 2026-12-18, 1d
  Explanations + confidence                :a5, 2026-12-19, 1d
  Rovo agent + actions                     :a6, 2026-12-20, 1d
  Watch patterns                           :a7, 2026-12-21, 1d

  section Faria Mustaqim
  Forge app setup, first Jira calls        :f1, 2026-12-15, 1d
  Collect Jira + Confluence history        :f2, 2026-12-16, 1d
  Timeline builder                         :f3, 2026-12-17, 1d
  Waiting map + critical path              :f4, 2026-12-18, 1d
  What-if, storage, resolvers              :f5, 2026-12-19, 1d
  Watch scheduled trigger                  :f6, 2026-12-20, 1d
  Speed + API limits                       :f7, 2026-12-21, 1d

  section Sadaqat
  Custom UI setup, layout                  :s1, 2026-12-15, 1d
  Release picker, slider (mock)            :s2, 2026-12-16, 1d
  Board replay                             :s3, 2026-12-17, 1d
  Findings panel, waiting chain            :s4, 2026-12-18, 1d
  Connect to backend, what-if card         :s5, 2026-12-19, 1d
  Issue warning panel                      :s6, 2026-12-20, 1d
  Polish                                   :s7, 2026-12-21, 1d

  section All
  Record demo, final fixes, SUBMIT         :crit, x1, 2026-12-22, 1d
```

**Hard deadline:** Dec 22, 12:00 PM PT = **Dec 23, 1:00 AM Karachi**. Aim to submit by Dec 22,
9:00 PM Karachi so there's buffer for Devpost upload problems.

### B3. Git flow (everyone pushes to `main`)

Team decision (Dec 15): no feature branches for now. Everyone pulls, commits small, and pushes
straight to `main`. Full commands and conflict help: [CONTRIBUTING.md](../CONTRIBUTING.md) section 2.

```mermaid
flowchart LR
  P[git pull --rebase<br/>origin main] --> W[Work in YOUR folder]
  W --> C[Small commit<br/>area: message]
  C --> P2[git pull --rebase<br/>again]
  P2 --> X{Conflict?}
  X -- yes --> F[Fix the file, or ask its owner<br/>git rebase --continue]
  F --> K
  X -- no --> K{typecheck + lint<br/>+ tests pass?}
  K -- no --> W
  K -- yes --> PU[git push origin main]
  PU --> R{Rejected?<br/>someone pushed first}
  R -- yes --> P2
  R -- no --> D[Evening: Humema Israr deploys main<br/>to dev site + smoke test]
  D --> B[Bugs → GitHub issues]
```

Why this stays safe without branches: each person owns a folder (CONTRIBUTING section 3), commits are
small and frequent, and nobody force-pushes.

### B4. Definition of done (any task)

- Uses types from `src/shared/types.ts`, no local copies of shapes.
- Works on mock data **and** on the seeded dev site (or the commit message says why not yet).
- Has a test if it is math (Faria Mustaqim) or a prompt (Ayesha Mughal).
- Has a screenshot if it is UI (Sadaqat).
- Pushed to `main` with checks passing, and announced in the group.

### B5. Daily rhythm

| Time (Karachi) | What |
| --- | --- |
| 11:00 | 15-min check-in: done / next / waiting on |
| all day | small commits pushed to `main` (pull first!) |
| 21:00 | `main` deployed to dev site, Humema Israr smoke test, bugs filed |

### B6. Gates (checkpoints the test plan signs off)

| Gate | Date (Karachi) | Must be true | Signed off by |
| --- | --- | --- | --- |
| G0 | Dec 15 | Repo + types on `main`; app installs on dev site; Forge LLM test call works; Rovo visible (yes/no recorded) | Humema Israr |
| G1 | Dec 16 | `npm run demo:check` passes; mock JSON loads in the frontend | Humema Israr |
| G2 | Dec 18 | Vertical slice on v2.3: pick release → timeline → at least 1 finding | Humema Israr + Faria Mustaqim |
| G3 | Dec 19 | Replay, ranked findings, what-if and source links correct on v2.3 (match `v2.3-analysis.expected.json`) | Humema Israr |
| G4 | Dec 20 | Rovo answers "Why did v2.3 slip?" with citations; explanations render; no P0 bugs | Humema Israr + Ayesha Mughal |
| G5 | Dec 21 | Full smoke + Rovo checks pass twice; P0 = 0, P1 = 0; demo rehearsal under 5 min. **Feature freeze 14:00.** | Team |
| G6 | Dec 22 | Clean deploy works; video uploaded; Devpost submitted | Team |

If a gate slips, the fallback is decided at the check-in that day: cut the lowest-priority feature
(see feature priority table in the project doc), never the v2.3 demo path.
