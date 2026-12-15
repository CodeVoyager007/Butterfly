# Butterfly frontend — Sadaqat

Premium dark release-intelligence UI for Atlassian Forge Custom UI. Built with React, TypeScript, Vite, React Router, Atlaskit Lozenge and `@forge/bridge`.

## Run locally

From the repository root:

```bash
npm install
npm run --workspace static/frontend dev
npm run --workspace static/frontend typecheck
npm run --workspace static/frontend build
```

Vite serves the frontend on `http://127.0.0.1:5173`. The production build is written to `static/frontend/build` for the Forge Custom UI resource. The frontend uses hash-based React Router navigation so deep links remain compatible with the embedded Forge iframe.

## Data and integration boundary

All domain interfaces are imported from `src/shared/types.ts`. The frontend reads the prepared, type-shaped fixtures from `src/shared/mock/` while the backend is unavailable:

| Fixture | Shared type | Used by |
| --- | --- | --- |
| `v2.3-timeline.json` | `Timeline` | Rewind replay and issue board |
| `v2.3-analysis.expected.json` | `AnalysisResult` | Findings, waiting chain and what-if context |
| `warnings.mock.json` | `WatchWarning[]` | Live Watch preview |

The Rewind, Findings and What-if screens call only the existing `ResolverContracts` names through `invoke()`. Fixture data remains visible as a deliberate fallback when those resolvers are not available. URLs containing `{{SITE}}` are resolved from `view.getContext()`.

The Rovo screen is explicitly a fixture-grounded interaction preview until the Forge Rovo agent hand-off is connected. Retro approval is a front-end review gate only; Confluence page creation must be connected to the approved Forge action before it can publish. No mock action is presented as a successful backend operation.

## Product screens

- Overview — release KPIs derived from the fixture, timeline preview, dependency preview, What-if context, Rovo entry and Live Watch preview.
- Rewind — day slider, event selection, evidence links and reconstructed issue board.
- Find the Butterfly — ranked findings, confidence labels, waiting chain, held issues and source evidence.
- What If — resolver-backed scenario result with a clearly separated fixture estimate fallback.
- Rovo Agent — suggested prompts and evidence-backed fixture preview.
- Retro — retrospective draft and explicit human approval gate.
- Settings & Help — workspace context, local preferences, workflow guidance and data-trust notes.

## Design and accessibility

The UI uses a midnight palette with restrained violet, blue and cyan accents, responsive layouts, visible focusable native controls, semantic headings and status text. The butterfly artwork is drawn and animated with CSS; no remote image asset is required.

## Integration notes

- Do not add or change resolver names or shared interfaces from the frontend.
- Do not edit `src/backend/`, `src/ai/`, `src/shared/types.ts` or the Forge manifest from this frontend branch.
- The prepared fixture is a demo dataset, not live Jira production telemetry.
- Keep the frontend build output aligned with the Forge manifest resource path.
