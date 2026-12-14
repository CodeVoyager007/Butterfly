# Butterfly

**Find the one small moment that made your release late.**

**Team:** Humema Israr (QA, docs & architecture) · Ayesha Mughal (AI) · Faria Mustaqim (Backend) · Sadaqat (Frontend)

Butterfly rewinds a project's Jira and Confluence history day by day and finds the moment that
caused the slip: an unanswered spec question, a ticket stuck waiting for review, a decision made in a
comment and never written down. It then shows how many days earlier the team would have shipped if
that moment had gone differently, and watches live projects so the same pattern is caught early.

Built on Atlassian Forge for **Codegeist 2026** ("Build with Context"), track *Apps for Software
Teams*, plus the *Best Rovo Agent* bonus.

## Features

| Feature | What it does | Status |
| --- | --- | --- |
| Rewind | Timeline slider that replays the release board day by day | Must have |
| Find the butterfly | Waiting map + critical path → ranked root causes with source links | Must have |
| What if | "Answered on day 3 → ship ~N days earlier", calculated, not guessed | Must have |
| Rovo agent | "Why did v2.3 slip?" with cited answers | Must have |
| Never again | Watch mode warnings on live issues | Should have |
| Retro page | One-click Confluence retro page (human approves) | Should have |

## How it works (short)

1. **Collect** Jira changelog, comments, links and Confluence page versions/comments for one release.
2. **Timeline**: merge into one time-sorted event stream (feeds the slider).
3. **Spot waits**: from data (stuck in review, blocker links) and from AI (is this comment a question,
   and was it answered?).
4. **Waiting map**: connect each wait to the tickets it held up.
5. **Score + what-if**: remove each wait, recalculate the release end date, days saved = score.
6. **Explain**: Forge LLM writes one sentence per finding, with links and a confidence label.

Numbers come from plain calculation. AI only reads text and explains. Full detail:
[docs/architecture.md](docs/architecture.md).

## Repo map

```
manifest.yml          Forge app, modules, Rovo agent            (Faria Mustaqim, with Ayesha Mughal for Rovo)
src/
  index.ts            resolvers and handlers entry              (Faria Mustaqim)
  backend/            collect, timeline, waits, critical path   (Faria Mustaqim)
  ai/                 labels, answer matching, explanations      (Ayesha Mughal)
  shared/types.ts     data contracts, EVERYONE imports these     (Humema Israr, agreed by all)
  shared/mock/        fake JSON in the real shapes for the UI    (Humema Israr)
static/frontend/      Custom UI (React + Vite)                   (Sadaqat)
scripts/seed/         demo data: story, fixture, Jira seeding    (Humema Israr)
docs/                 architecture, workflow, test plan, Devpost (Humema Israr)
```

## Docs

- [Workflow architecture (master)](docs/workflow-architecture.md): who owns what, how code flows, gates, DoD.
- [Architecture](docs/architecture.md): components, data flow, algorithm, Forge modules, storage.
- [Workflow](docs/workflow.md): user journey, team hand-offs, day-by-day, Git flow.
- [Demo data](docs/demo-data.md): the v2.3 story and how it is loaded.
- [Test plan](docs/test-plan.md): what QA checks and when.
- [Decisions](docs/decisions.md): decisions made and open questions.
- [Devpost checklist](docs/devpost-checklist.md).
- [Contributing](CONTRIBUTING.md): daily Git routine (everyone pushes to `main`), folder ownership, rules.

## Getting started

```bash
npm install -g @forge/cli
forge login
npm install
npm run typecheck          # shared types compile
npm run demo:fixture       # build the v2.3 demo history
npm run demo:check         # sanity check the demo story numbers
forge deploy && forge install   # once manifest.yml exists
forge tunnel               # live reload while developing
```

## Team

| Person | Role |
| --- | --- |
| Humema Israr | QA, docs and architecture |
| Ayesha Mughal | AI lead (Forge LLM, Rovo) |
| Faria Mustaqim | Backend lead (Forge functions, data, math) |
| Sadaqat | Frontend lead (Custom UI) |

Deadline: **Dec 22, 12:00 PM PT** (Dec 23, 1:00 AM Karachi).
