# static/frontend — Sadaqat

Forge Custom UI (React + Vite + `@forge/bridge` + `@atlaskit/*` + Framer Motion). This folder is an npm
workspace of the monorepo: give it its own `package.json` (name `butterfly-frontend`) and build to
`static/frontend/build` (the manifest `resources` path).

Read first: [docs/workflow.md](../../docs/workflow.md) §A (user journey and screens table).

## Data
Call only the resolvers in `ResolverContracts` (`src/shared/types.ts`) via `invoke()`.
Until the backend is ready, import mocks with the same types:

| Mock | Type | For |
| --- | --- | --- |
| `src/shared/mock/v2.3-timeline.json` | `Timeline` | slider, board replay, red line (`fellBehindOnDay` = 7) |
| `src/shared/mock/v2.3-analysis.expected.json` | `AnalysisResult` | findings, waiting chain, what-if |
| `src/shared/mock/warnings.mock.json` | `WatchWarning[]` | issue panel |

URLs contain `{{SITE}}`; replace with the site base URL from `@forge/bridge` `view.getContext()`.

## Replay rule
Board state on day `d` = `initialIssues` + every `status_change` / `issue_created` event with
`day <= d`. Comments with `day` in `(d-1, d]` pop up on their card.

## Done when
Every screen has loading, empty and error states (`ResolverResponse` error codes), and the v2.3 demo
path works end-to-end with screenshots posted in the team group.
