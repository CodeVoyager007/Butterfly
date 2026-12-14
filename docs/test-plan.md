# Test Plan

Owner: **Humema Israr** (QA). Everyone runs checks in their area; Humema Israr verifies and signs off gates.

## 1. Quality goals
- The v2.3 demo path never breaks.
- Findings are evidence-backed (link opens to the right source).
- Days/what-if numbers match the fixture calculation.
- No P0/P1 bugs at feature freeze.

## 2. Test levels

### A. Automated / script checks
| Check | Command | When | Owner | Pass |
| --- | --- | --- | --- | --- |
| Typecheck | `npm run typecheck` | Before every push | Pusher | No TS errors |
| Unit tests (math/logic) | `npm test` | Before every push touching backend/ai | Faria Mustaqim/Ayesha Mughal | All pass |
| Demo fixture check | `npm run demo:check` | G1 and after story/scoring change | Humema Israr/Faria Mustaqim | Butterfly = Q1; red herrings ~0; end day matches |
| Fixture generation | `npm run demo:fixture` | After story change | Humema Israr | Mock JSON regenerated cleanly |

### B. Manual smoke (daily from G2)
Run on dev site (`forge tunnel` / deployed dev):

1. Open Butterfly app.
2. Select project `PAY`, release `v2.3`.
3. Timeline loads (no error state).
4. Drag slider across days; board/replay updates.
5. Release line turns red at expected slip point.
6. Findings panel shows ranked causes.
7. Top finding is the spec question (day ~3), unanswered ~6 days, holds 4 tickets.
8. Source link opens correct Jira/Confluence item.
9. What-if card shows days saved (> 0) and fixed-on day.
10. Red herrings visible/labeled and do not outrank butterfly.

### C. Rovo / AI checks (G4)
- Ask: "Why did v2.3 slip?" → answer names the spec question, cites source.
- Ask: "What is slowing down the current sprint?" → returns current warning/finding or clear no-risk message.
- Ask: "Is anything happening now that looks like last release's delay?" → references v2.4 pattern when seeded.
- Prompt label test set (31 comments in `src/shared/mock/comment-labels.expected.json`): question/decision/blocker/chat labeled as expected.
- No AI-generated number contradicts calculated `daysSavedIfFixed`.

### D. Watch mode checks (if in scope)
- Seed v2.4 question.
- Warning appears on relevant issue after threshold (2 days).
- Message includes past impact ("delayed v2.3 by 9 days").
- Dismiss warning works and persists.

## 3. Gate acceptance tests

| Gate | Must pass |
| --- | --- |
| G0 | App installs; `types.ts` compiles; LLM test call works (logged); Rovo yes/no recorded |
| G1 | `demo:check` passes; fixture JSON loads in frontend |
| G2 | End-to-end vertical slice on v2.3 (pick -> timeline -> 1 finding) |
| G3 | Replay, ranked findings, what-if, source links all correct on v2.3 |
| G4 | Rovo/query returns cited answer; explanations render; no P0 |
| G5 | Full smoke + Rovo checks pass twice; P0=0 P1=0; demo rehearsal < 5 min |
| G6 | Submission build works from clean deploy |

## 4. Bug workflow

- Log every bug as GitHub Issue using Bug template.
- Labels: `bug`, `P0|P1|P2`, `area:backend|ai|frontend|seed|docs`.
- Humema Israr triages daily.
- Fixing dev moves issue to In Review; Humema Israr verifies then closes.

### Severity guide
- **P0:** demo path broken, crash, wrong butterfly, cannot deploy.
- **P1:** wrong number/link, missing evidence, confusing UX in core flow.
- **P2:** cosmetic, copy, minor edge case.

## 5. Regression focus areas (high risk)

- Timeline ordering (timezone/day-boundary off-by-one).
- What-if math (negative days, chain double-counting).
- Source links (wrong URL / missing permission).
- AI label drift (question not detected, answer not matched).
- Rovo action creating wrong/duplicate ticket or page (must require confirmation).
- Cache stale after algorithm change (`ALGORITHM_VERSION` bump).

## 6. Evidence to capture for Devpost
- Screenshot: timeline replay with red slip line.
- Screenshot: top finding with evidence link.
- Screenshot: what-if card.
- Screenshot: Rovo answer with citation.
- Screenshot: watch warning (if shipped).
- Short clip/GIF: slider drag to butterfly moment.