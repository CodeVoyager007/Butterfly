# Contributing to Butterfly

Four people, eight days. These rules exist so nobody blocks anybody.

## 1. Golden rules

1. `main` is always deployable. **No direct pushes to `main`.**
2. Everything goes through a pull request. **Humema Israr reviews every PR, plus one more teammate approves.**
3. Never commit tokens, `.env`, or anything from `id.atlassian.com`. Use `.env.example` as a template.
4. Data shapes live in `src/shared/types.ts`. **Change them only via a PR that tags all four people.**
5. Stick to *Must have* features until Dec 19. Anything else → GitHub issue labelled `later`.

## 2. Branches

Format: `<area>/<short-name>`

| Area | Owner | Examples |
| --- | --- | --- |
| `backend/` | Faria Mustaqim | `backend/collect-jira`, `backend/critical-path` |
| `ai/` | Ayesha Mughal | `ai/question-detection`, `ai/rovo-agent` |
| `frontend/` | Sadaqat | `frontend/rewind-slider`, `frontend/findings-panel` |
| `docs/`, `qa/`, `seed/` | Humema Israr | `docs/architecture`, `seed/v23-story`, `qa/fix-slider-crash` |
| `shared/` | anyone, all 4 review | `shared/add-wait-kind` |

Keep branches small and short-lived (1 to 2 days). Rebase on `main` before opening the PR:

```bash
git checkout main && git pull
git checkout -b backend/timeline-builder
# ...work...
git fetch origin && git rebase origin/main
git push -u origin backend/timeline-builder
```

## 3. Folder ownership

Work only inside your folder unless agreed. If you need something in someone else's folder, open an
issue or ask in the daily check-in.

| Folder | Owner |
| --- | --- |
| `src/backend/`, `src/index.ts`, `manifest.yml` | Faria Mustaqim |
| `src/ai/`, Rovo modules in `manifest.yml` | Ayesha Mughal |
| `static/frontend/` | Sadaqat |
| `src/shared/`, `scripts/seed/`, `docs/`, `.github/` | Humema Israr |

## 4. Commits

Short, present tense, area prefix:

```
backend: build waiting map from blocker links
ai: label comments as question/decision/blocker/chat
frontend: add play/pause to rewind slider
docs: add watch mode sequence diagram
```

## 5. Pull request checklist

The PR template asks for this. Before requesting review:

- [ ] `npm run typecheck` passes
- [ ] `npm test` passes (backend math and AI prompt tests)
- [ ] Tried it on the dev site with `forge tunnel` (or says why not)
- [ ] Screenshot or GIF for any UI change
- [ ] No secrets, no `console.log` spam

## 6. Bugs

Every bug is a GitHub issue using the **Bug** template, labelled with its area
(`backend`, `ai`, `frontend`, `seed`) and a severity (`P0` demo-breaking, `P1` visible, `P2` minor).
Humema Israr triages bugs daily and fixes small ones herself.

## 7. Daily check-in (15 min)

Each person answers: what I finished, what I'm doing next, what I'm waiting on (and from whom).
Waiting-on items go into the GitHub Project board's **Blocked** column. Yes, we're using our own idea
on ourselves.
