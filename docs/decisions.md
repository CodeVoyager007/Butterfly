# Decisions

Record important decisions here so the team doesn't re-litigate them. Add new rows; don't rewrite history.

## Decision log

| Date | Decision | Why | Owner |
| --- | --- | --- | --- |
| 2026-12-14 | Build Butterfly: replay delay root-cause app on Forge | Strong Codegeist fit, clear demo story, no public duplicate found | Team |
| 2026-12-14 | Numbers from deterministic calculation; AI only labels/explains | Trustworthy, defensible to judges | Team |
| 2026-12-14 | `src/shared/types.ts` is the contract; tell all 4 before changing | Prevents integration breakage | Humema Israr |
| 2026-12-14 | v2.3 seeded story is the primary demo path | Realistic, reproducible, supports "innocent suspect" twist | Humema Israr |
| 2026-12-14 | Frontend uses fake/mock JSON until backend ready | Unblocks parallel work | Sadaqat/Faria Mustaqim |
| 2026-12-15 | Workflow gates + DoD + daily triage adopted | Tight deadline needs predictable integration | Humema Israr |
| 2026-12-15 | Feature freeze at Dec 21 14:00 PKT | Protect demo/submission quality | Team |

## Open questions (resolve ASAP)

| # | Question | Owner | Due | Status |
| --- | --- | --- | --- | --- |
| Q1 | Who submits on Devpost (must meet age-of-majority rule)? | Team | Dec 15 | Open |
| Q2 | Who records demo voice-over? | Team | Dec 18 | Open |
| Q3 | Is the name "Butterfly" final/available on Devpost? | Team | Dec 15 | Open |
| Q4 | Rovo available on dev site? (G0 test) | Ayesha Mughal/Humema Israr | Dec 15 | Open |
| Q5 | Demo data method | Humema Israr/Faria Mustaqim | Dec 15 | **Decided:** v2.3 = fixture demo mode + real seeded tickets for links; v2.4 = live seed (see demo-data.md) |
| Q6 | Slip metric definition | Faria Mustaqim/Humema Israr | Dec 15 | **Decided:** planned = fix version date as first set; actual = latest Done or version release (architecture §6.1) |
| Q7 | Exact Forge manifest modules to use for UI entry point | Faria Mustaqim | Dec 15 | Open |

## Change rule
If a decision affects shared types, demo story, or scope, post in the group and tag all four before pushing.
## Added Dec 15 (architecture)

| Date | Decision | Why | Owner |
| --- | --- | --- | --- |
| 2026-12-15 | Monorepo: one Forge app at root, `static/frontend` as npm workspace | One deploy, shared types imported everywhere | Humema Israr |
| 2026-12-15 | Heavy analysis runs in an async queue consumer, UI polls job status | Resolver time limit (~25 s) | Faria Mustaqim |
| 2026-12-15 | `HistorySource` interface with Jira and Fixture implementations | Demo mode, tests and live run the same pipeline | Faria Mustaqim |
| 2026-12-15 | What-if removes a wait plus its chain (`parentWaitId`); not capped at the wait's own length | A late answer can also cause rework; that's the butterfly effect | Faria Mustaqim/Humema Israr |
| 2026-12-15 | Release line turns red by burndown rule (remaining > ideal + 20%): day 7 on demo data | Simple, explainable | Faria Mustaqim/Sadaqat |
| 2026-12-15 | Video says "red around day 7", "about 9 days earlier" (9.4 calculated) | Must match what the app shows | Humema Israr |
| 2026-12-15 | Everyone pushes straight to `main` (pull --rebase first); no feature branches or PRs for now; CODEOWNERS removed | Team preference, small team, folder ownership keeps conflicts rare | Team |
