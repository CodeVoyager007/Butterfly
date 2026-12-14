# Contributing to Butterfly

Four people, eight days. These rules exist so nobody blocks anybody.

## 1. Golden rules

1. **Everyone pushes straight to `main`** (team decision, Dec 15). No feature branches for now.
2. **Always pull before you start and before you push** (section 2). Never force-push `main`.
3. `main` must keep working: run the checks before every push (section 4).
4. Never commit tokens, `.env`, or anything from `id.atlassian.com`. Use `.env.example` as a template.
5. Data shapes live in `src/shared/types.ts`. **Tell all four people in the group before changing it.**
6. Stick to *Must have* features until Dec 19. Anything else → GitHub issue labelled `later`.

## 2. Daily Git routine (direct to `main`)

Start of work:

```bash
git checkout main
git pull --rebase origin main
```

After each small piece of work (aim for several commits a day, not one big one at night):

```bash
git add <your files>
git commit -m "backend: build timeline from changelog"
git pull --rebase origin main     # get everyone else's work on top
npm run typecheck                 # + npm run lint, npm test (section 4)
git push origin main
```

If `git push` is rejected ("fetch first"), someone pushed before you: run
`git pull --rebase origin main` again, then push.

### If the pull shows a conflict

1. `git status` shows the conflicted files.
2. Open each one; keep the right parts between `<<<<<<<` and `>>>>>>>` (VS Code shows
   *Accept Current / Incoming / Both* buttons).
3. `git add <file>` then `git rebase --continue`.
4. Not sure whose change is right? Stop and ask the file's owner. `git rebase --abort` undoes the pull.

**Never** use `git push --force`, `git reset --hard` or delete and re-clone the folder to "fix" a
conflict: that can wipe a teammate's work.

## 3. Folder ownership (this is what prevents conflicts)

Because everyone shares `main`, stay inside your own folder. If you need a change in someone else's
folder, ask them in the group.

| Folder | Owner |
| --- | --- |
| `src/backend/`, `src/index.ts`, `manifest.yml` | Faria Mustaqim |
| `src/ai/`, Rovo modules in `manifest.yml` | Ayesha Mughal |
| `static/frontend/` | Sadaqat |
| `src/shared/`, `scripts/seed/`, `docs/`, `.github/` | Humema Israr |

Shared files (`src/shared/types.ts`, `manifest.yml`, `package.json`): message the group first, change,
push quickly, so the window for conflicts stays small.

## 4. Before every push

- [ ] `git pull --rebase origin main` done
- [ ] `npm run typecheck` passes
- [ ] `npm run lint` passes
- [ ] `npm test` passes (backend math and AI prompt tests, once they exist)
- [ ] No secrets, no `.env`, no `console.log` spam
- [ ] UI change? Post a screenshot in the group

## 5. Commits

Short, present tense, area prefix:

```
backend: build waiting map from blocker links
ai: label comments as question/decision/blocker/chat
frontend: add play/pause to rewind slider
docs: add watch mode sequence diagram
```

## 6. Review (without PRs)

Humema Israr checks the day's commits on `main` every evening (GitHub → *Commits*), deploys to the dev
site and smoke-tests it. Problems become GitHub issues.

## 7. Bugs

Every bug is a GitHub issue using the **Bug** template, labelled with its area
(`backend`, `ai`, `frontend`, `seed`) and a severity (`P0` demo-breaking, `P1` visible, `P2` minor).
Humema Israr triages bugs daily and fixes small ones herself.

## 8. Daily check-in (15 min)

Each person answers: what I finished, what I'm doing next, what I'm waiting on (and from whom).
Waiting-on items go into the GitHub Project board's **Blocked** column. Yes, we're using our own idea
on ourselves.

## 9. If we switch to branches later

If direct pushes start causing trouble, switch to branches named `<area>/<short-name>`
(e.g. `backend/critical-path`) with pull requests. The PR template in `.github/` is ready for that.
