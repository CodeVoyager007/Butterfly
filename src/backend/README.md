# src/backend — Faria Mustaqim

Read first: [docs/architecture.md](../../docs/architecture.md) §2 (modules), §4 (pipeline), §6 (algorithm), §9 (storage).

## You produce
`Timeline`, `Wait`, `WaitingMap`, `Finding` (numbers), `WhatIfResult`, `AnalysisResult`,
`AnalysisJobStatus`, `WatchWarning` — all from `src/shared/types.ts`.

## You consume
- `CommentLabel[]` from `src/ai/labelComments.ts` (until ready: build them from
  `src/shared/mock/comment-labels.expected.json`).
- Explanation text from `src/ai/explain.ts` (until ready: template sentence).

## Suggested files
`sources/HistorySource.ts`, `sources/JiraHistorySource.ts`, `sources/FixtureHistorySource.ts`,
`collect.ts`, `timeline.ts`, `waits.ts`, `waitingMap.ts`, `whatIf.ts`, `findings.ts`, `jobs.ts`,
`watch.ts`, `storage.ts`.

## Done when
- Vitest: running the pipeline on `src/shared/mock/v2.3-timeline.json` gives the same ranking as
  `v2.3-analysis.expected.json`, days within ±0.5 (#1 butterfly 9.4, #2 review 2, red herrings 0).
- `scripts/seed/schedule.mjs` is the reference for what-if; read it before writing `whatIf.ts`.
- `FixtureHistorySource` swaps the fixture placeholders (`{{SITE}}`, `PAGE_REFUNDS_SPEC`, version
  `10023`) for the real dev-site values in `src/shared/demo-site.json`.
- All resolvers in `ResolverContracts` return `ResolverResponse<T>`.
