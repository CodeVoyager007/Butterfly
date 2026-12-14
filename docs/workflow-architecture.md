# Workflow Architecture (Master)

This is the master document for how Butterfly is built and how the team works.  
**Humema Israr** owns this workflow. Everyone pushes code in their own area straight to `main` (team decision, Dec 15).

## 1. Project goal (what we are building)
Butterfly replays Jira + Confluence history for one release, finds the small moment that caused the delay, shows evidence + days saved, and warns when the same pattern repeats.

**Demo anchor:** `PAY / v2.3` (from `scripts/seed/story-v2.3.mjs`).

## 2. Team ownership (who pushes what)

| Person | Role | Owns (pushes to main) | Must not change alone |
| --- | --- | --- | --- |
| **Humema Israr** | QA, docs, architecture | `docs/`, `scripts/seed/`, `src/shared/`, `.github/`, README/docs updates, test/triage | Backend/AI/frontend logic (except small QA fixes agreed in issue) |
| **Ayesha Mughal** | AI lead | `src/ai/`, Rovo agent/actions in `manifest.yml` | Shared types without telling all 4 |
| **Faria Mustaqim** | Backend lead | `src/backend/`, `src/index.ts`, core `manifest.yml` | AI/frontend folders |
| **Sadaqat** | Frontend lead | `static/frontend/` | Backend/AI/shared contracts |

**Shared files (coordination required):**
- `src/shared/types.ts` — contract for everyone. Tell **all 4** in the group before changing it.
- `manifest.yml` — Faria Mustaqim owns core modules, Ayesha Mughal owns Rovo sections.
- `README.md` — Humema Israr owns; others tell her first.

## 3. System architecture (how code fits together)

```mermaid
flowchart TB
    subgraph Sources[Atlassian Data]
        J[Jira\nissues, changelog, comments, links]
        C[Confluence\npages, versions, comments]
    end

    subgraph App[Butterfly Forge App]
        UI[Frontend\nstatic/frontend\nSadaqat]
        RES[Resolvers/Entry\nsrc/index.ts\nFaria Mustaqim]
        BE[Backend\ncollect, timeline, waits, critical path, what-if\nsrc/backend\nFaria Mustaqim]
        AI[AI\nlabels, explanations, Rovo\nsrc/ai\nAyesha Mughal]
        TYPES[Shared Contracts\nsrc/shared/types.ts\nHumema Israr + all]
        STORE[(Forge KVS cache)]
        TRIG[Scheduled trigger\nwatch mode]
        ROVO[Rovo Agent + Actions]
    end

    UI <-->|invoke resolver| RES
    ROVO <-->|agent/action| RES
    RES --> BE
    BE --> J
    BE --> C
    BE <--> AI
    BE <--> STORE
    TRIG --> BE
    UI --- TYPES
    BE --- TYPES
    AI --- TYPES
```

### Runtime flow
```mermaid
flowchart LR
    A[Pick release v2.3] --> B[Collect Jira + Confluence]
    B --> C[Build timeline]
    C --> D[Detect waits\ndata rules + AI labels]
    D --> E[Build waiting map]
    E --> F[Critical path score]
    F --> G[What-if days saved]
    F --> H[AI explanation + confidence]
    G --> I[AnalysisResult cached in KVS]
    H --> I
    I --> J[UI replay + findings]
    I --> K[Rovo cited answer]
```

## 4. Team workflow (how code moves)

```mermaid
flowchart LR
    T[Task/Issue assigned] --> P[git pull --rebase\norigin main]
    P --> W[Work in your folder]
    W --> C[Local checks\ntypecheck/lint/test]
    C --> PR[Pull again, then\ngit push origin main]
    PR --> R{Push rejected?}
    R -- Yes --> P
    R -- No --> M[Change is on main]
    M --> D[Evening deploy to dev site]
    D --> Q[Humema Israr QA smoke test]
    Q -- Pass --> Done[Done]
    Q -- Fail --> Bug[Bug issue P0/P1/P2]
    Bug --> T
```

## 5. Push rules (everyone pushes to `main`)

- `main` must keep working. Always `git pull --rebase origin main` before starting and before pushing.
- Never `git push --force` or `git reset --hard` on `main`.
- Keep commits small (several a day), only in your own folder.
- Before push:
  - `npm run typecheck` passes
  - relevant tests pass
  - no secrets/tokens/log spam
  - UI change = screenshot/GIF
- Commit message: `area: what changed` (e.g. `backend: add what-if`).
- Review rule: **Humema Israr checks the day's commits every evening** and files bugs as issues.
- Full steps and conflict help: `CONTRIBUTING.md` section 2.

## 6. Handoff contracts (so parallel work does not break)

| Producer | Consumer | Contract | Where |
| --- | --- | --- | --- |
| Humema Israr | All | Data shapes | `src/shared/types.ts` |
| Humema Israr | All | Demo story + fixture | `scripts/seed/story-v2.3.mjs`, `src/shared/mock/*`, `docs/demo-data.md` |
| Faria Mustaqim | Ayesha Mughal | Events/comments to label | `TimelineEvent[]` |
| Ayesha Mughal | Faria Mustaqim | Labels/explanations | `CommentLabel[]`, `Finding` text/confidence |
| Faria Mustaqim | Sadaqat | Resolver responses | `ResolverContracts` (`getTimeline/getFindings/getWhatIf`) |
| Sadaqat | Team | UI states/components | `static/frontend/` |

**Rule:** if real data is not ready, use mock data in the same shape.

## 7. Milestone gates (when to merge what)

| Gate | Date | What must be ready | Owner |
| --- | --- | --- | --- |
| G0 Setup | Dec 15 | repo + types + Forge run + Rovo/LLM check | Humema Israr/Faria Mustaqim |
| G1 Demo data | Dec 16-17 | v2.3 story + fixture/mock ready | Humema Israr |
| G2 Vertical slice | Dec 18 | pick release → timeline → 1 finding | Faria Mustaqim/Sadaqat |
| G3 Core complete | Dec 19 | replay + waiting map + what-if + links | Faria Mustaqim/Ayesha Mughal/Sadaqat |
| G4 Rovo + explain | Dec 20 | "Why did v2.3 slip?" cited answer | Ayesha Mughal |
| G5 Feature freeze | Dec 21 14:00 PKT | only P0/P1 fixes, full QA pass | Humema Israr |
| G6 Submit | Dec 22 | video + Devpost + deployed app | All |

## 8. Definition of Done
A feature is done only when:
- acceptance criteria met
- matches shared types
- typecheck/tests pass
- works on dev site (`forge tunnel`)
- evidence attached (screenshot/log)
- Humema Israr QA verified for demo-path changes

## 9. Daily working rhythm
- **Daily standup (15 min):** done / next / blocked.
- **Integration check (daily):** merge-safe `main`, smoke test v2.3 path.
- **Bug triage (daily, Humema Israr):** P0 same day, P1 next day, P2 later.
- **End-of-day:** board updated, blockers visible.

## 10. Demo path (must always work)
1. Open app → select `PAY / v2.3`
2. Timeline replays day by day
3. Red slip line appears
4. Top butterfly = unanswered spec question (Day 3) with source link
5. What-if shows days saved
6. Rovo/Ask: "Why did v2.3 slip?" gives cited answer

If anything breaks this path, it is **P0**.