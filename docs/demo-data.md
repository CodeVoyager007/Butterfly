# Demo data: v2.3 "The Refunds Release"

This is the single source of truth for the hackathon demo story. The demo must be reproducible from this story.

## 1. The story (what the demo shows)

**Release:** `PAY / v2.3` (Payments)  
**Planned end:** day 21 (2026-11-23)  
**Actual end:** day 32 (2026-12-04)  
**Late by:** 11 days

### The twist
The team blames **testing** (PAY-25) and a loud **Safari P1 bug** (PAY-28).  
The real butterfly is a small spec question asked early.

### The butterfly (real cause)
- **Day 3.4** — Ali comments on the *Payments spec: Refunds* Confluence page:
  > "Do refunds need manager approval? If yes, above what amount? This changes the API, the admin screen and the emails."
- The question goes unanswered for **6.0 days** (Ali nudges on day 6.6, still nothing).
- **Day 9.4** — Zara answers in a Jira comment on PAY-8 (not on the spec):
  > "Yes: refunds above $500 need manager approval. Below that, automatic."
- **Held up:** PAY-7, PAY-8, PAY-9, PAY-10 (refund track), then PAY-11 integration.
- **Chain reaction:** decision stays undocumented in spec → PAY-11 rework (3 days) after QA finds $800 refund bypassing approval.

### Red herrings (look guilty, are not)
- **PAY-28 (P1 Safari crash):** noisy, 9 comments, fixed in ~1 day, in parallel with QA. Impact on release end: ~0.
- **PAY-25 (QA regression):** took planned 3 days; it started late because upstream work was late. Impact as root cause: ~0.

### Expected finding (what Butterfly should say)
> "Ali asked on the Payments spec 'Do refunds need manager approval?' on day 3. It went unanswered for 6 days. 4 refund tickets waited, and the late answer caused rework in PAY-11. If answered on day 3, v2.3 could have shipped about 9 days earlier."  
(Exact number is validated by fixture/check script; explanation text may vary slightly.)

### The numbers (proved by `npm run demo:check`)

| What | Value |
| --- | --- |
| Plan with no waits ends | day 21 (= planned) |
| Actual end | day 32.4 → **11 days late** |
| Butterfly Q1 + its chain D1, what-if | **saves 9.4 days** ("about 9") |
| Q1 alone waited | 6.0 days; D1 rework added 3 more |
| R11 (review wait, reviewer away) | saves 2 days, rank #2, `confirmed` |
| R12 (long review on PAY-12) | saves 0, red herring |
| PAY-28 P1 Safari bug | saves 0, red herring |
| PAY-25 QA | took exactly its planned 3 days |
| Release line turns red | **day 7** (burndown rule, architecture §6.5). Say "day 7" in the video, not "day 9". |

### How it is loaded (decision, Dec 15)

Jira/Confluence timestamps cannot be backdated, so a November history cannot be created for real.

1. **v2.3 replay = demo mode.** Backend `FixtureHistorySource` reads `src/shared/mock/v2.3-timeline.json`;
   the real pipeline (labels, waits, what-if, explanations) runs on it.
2. **Real tickets exist too.** `scripts/seed/seed-jira.mjs` creates PAY-1..PAY-28 in a fresh `PAY`
   project in the same order, so keys match the fixture and every source link opens a real ticket.
3. **v2.4 live sprint = real data**, seeded with real timestamps on Dec 18/19 for watch mode.

## 2. Data shape
The story is defined in code at:
- `scripts/seed/story-v2.3.mjs` — canonical story (issues, waits, comments, people, pages).

Generated/derived artifacts:
- `src/shared/mock/*.json` — fixture timeline/analysis for frontend and demo mode.
- Demo check script — validates expected numbers (critical path, butterfly, red herrings).

## 3. Contents summary

### People
Ali (dev), Zara (PM, spec owner), Omar (tech lead/reviewer), Sana (QA), Bilal (dev), Hina (frontend).

### Confluence pages
- `Payments spec: Refunds` (main page; question + missing decision)
- `Payments API reference`

### Issue set (28 issues, PAY-1..PAY-28)
- Setup/foundation: PAY-1..3
- Card flow: PAY-4..6,15,16,18
- Refund track (held by butterfly): PAY-7..11
- Parallel/other work: PAY-12..14,17,19..24
- QA/release tail: PAY-25,26
- QA-found bugs (red herring + rework trigger): PAY-27,28

### Waits (expected)
| Wait | Kind | Origin | Held | Notes |
| --- | --- | --- | --- | --- |
| Q1 | unanswered_question | ai | PAY-7,8,9,10 | THE butterfly |
| D1 | undocumented_decision | ai | PAY-11 | chained to Q1; causes rework |
| R11 | review_wait | data | PAY-11 | extra review (Omar away) |
| R12 | review_wait | data | PAY-12 | long review but not on critical path |

## 4. How to use

```bash
npm run demo:fixture   # generate mock JSON from story
npm run demo:check     # verify story math (butterfly, red herrings, days)
```

For frontend development before backend is ready:
- import mock JSON from `src/shared/mock/` (same shapes as `src/shared/types.ts`).

For the live demo:
- v2.3 replay always runs in demo mode (fixture), because history cannot be backdated. Seeded PAY tickets make the links real.

## 5. Live watch-mode story (v2.4)

A smaller follow-up sprint where the same pattern starts again.

- Version: `v2.4`
- Question on spec by Ali:
  > "For partial refunds, does the $500 approval limit apply to each partial refund or to the total refunded?"
- Held issues: Partial refunds API, Partial refunds in admin panel.
- Seed with real timestamps on Dec 18-19 so by demo day it has waited 2+ days.
- Expected warning:
  > "This question has waited 2 days. Last time, a wait like this delayed v2.3 by 9 days."

## 6. Demo-data rules
- Do not invent new IDs in code/UI; use the story constants.
- If the story changes, update `story-v2.3.mjs`, regenerate fixture, rerun `demo:check`, and update this doc.
- Any number shown in demo/video must match the checked fixture output.
## 7. Dev site (seeded Dec 15)

| What | Value |
| --- | --- |
| Site | https://humemaisrar09.atlassian.net (free developer site, owner Humema Israr) |
| Jira project | `PAY` (Payments, company-managed Scrum), PAY-1..PAY-28 in fix version `v2.3` |
| Confluence space | `PAYDOCS` (Payments Docs), page "Payments spec: Refunds" linked from PAY-7..PAY-11 |
| v2.4 live sprint | not seeded yet: run on Dec 18 or 19 |

Real IDs for demo mode (spec page `393217`, v2.3 version `10000` on site vs `10023` in the fixture) are in
[src/shared/demo-site.json](../src/shared/demo-site.json).

Teammates need an invite to this site (Humema Israr: site admin → invite by email) so Faria Mustaqim can
install the Forge app here.

Commands (need `.env`, see `.env.example`):

```bash
npm run demo:seed -- setup   # create PAY project + PAYDOCS space if missing
npm run demo:seed -- check   # read-only readiness check
npm run demo:seed -- v2.3    # 28 tickets + spec page (resumable, refuses a non-empty project)
npm run demo:seed -- v2.4    # live sprint + unanswered question (Dec 18/19)
```
