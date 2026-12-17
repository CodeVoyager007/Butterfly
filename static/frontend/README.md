# Butterfly frontend

React + Vite Forge Custom UI for the Butterfly release intelligence experience.

## Local development

From the repository root (Node.js 22+):

```bash
npm install
npm --workspace static/frontend run dev
```

Build the Forge Custom UI resource:

```bash
npm --workspace static/frontend run build
```

Vite writes the production bundle to `static/frontend/build`, matching the Forge manifest resource path.

## Screens

- **Overview** — release selector, late-release summary, leading finding and navigation.
- **Rewind** — day-by-day release slider, Jira board status replay, daily comments and issue detail.
- **Find the Butterfly** — ranked findings, waiting chain, source evidence and what-if result.
- **Live Watch** — issue warning list, source links and dismiss action; issue-panel context opens this view.
- **Rovo assistant** — release Q&A surface and editable Jira/Confluence action previews. Actual create actions remain with the Rovo agent and its confirmation flow.

## Data boundary

The frontend calls only names declared in `src/shared/types.ts` through `@forge/bridge` `invoke()`. It does not call Jira or Confluence REST APIs directly.

Until resolvers are available, it uses the existing typed demo fixtures:

- `src/shared/mock/v2.3-timeline.json`
- `src/shared/mock/v2.3-analysis.expected.json`
- `src/shared/mock/warnings.mock.json`

Resolver failures fall back to the v2.3 fixture for the demo path. The UI labels the source as demo rather than presenting fixture values as live Jira data.

## Replay rule

Board state on day `d` is the initial issue snapshot plus status, assignee and link events with `day <= d`. Daily Jira and Confluence comments are shown in the activity panel for the selected day.

## Before merge

- Run the workspace build.
- Test the project page and Jira issue panel inside Forge.
- Confirm live resolver payloads match `ResolverContracts`.
- Capture screenshots for the v2.3 demo path.
