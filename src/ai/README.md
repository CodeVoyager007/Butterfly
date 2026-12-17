# src/ai — Ayesha Mughal

Read first: [docs/architecture.md](../../docs/architecture.md) §7 (AI design, Rovo) and §8 (watch mode).

## You produce
- `CommentLabel[]` (label, answeredByEventId, decisionUndocumented, score).
- `headline` + `explanation` for each `Finding` (never change the numbers you are given).
- `WatchPattern[]` from past findings.
- Rovo agent + 4 actions (2 GET, 2 CREATE with confirmation).

## You consume
- Comment `TimelineEvent`s from the backend (until ready: `src/shared/mock/v2.3-timeline.json`,
  filter `type === 'comment' || type === 'page_comment'`).
- `AnalysisResult` from KVS for Rovo (until ready: `src/shared/mock/v2.3-analysis.expected.json`).

## Prompt test set
`src/shared/mock/comment-labels.expected.json`: 31 comments with `expectedLabel`, plus
`expectedAnsweredByEventId` for questions. Must get 100% on the butterfly question
(`page_comment:PAGE_REFUNDS_SPEC:c-spec-q`) and its answer (`comment:PAY-8:c-answer`,
`expectedDecisionUndocumented: true`). Target ≥ 90% overall.

## Rule
AI never computes days. If an output contains a number not in the input, use the template.

## Status
All AI parts are in this folder: comment labels, answer matching, finding text, watch patterns and the
Rovo agent actions (`rovo/`). How to run the prompt test: [RUNNING.md](RUNNING.md). Full notes:
[AI-NOTES.md](../../AI-NOTES.md). Backend entry points: `import { labelComments, explainFinding,
forgeLlmClient, buildWatchPatterns, buildWarning, setRovoDataSource } from '../ai'`.
