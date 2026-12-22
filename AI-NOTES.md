# AI notes (Ayesha, Dec 16)

Everything on the AI side of Butterfly: comment labels, answer matching, finding text, watch
patterns, the Rovo agent with its 4 actions, and the Forge LLM module.

## What was added

| File | What it is |
| --- | --- |
| `src/ai/labelComments.ts`, `matchAnswers.ts`, `explain.ts`, `context.ts`, `prompts/` | Label comments (question/decision/blocker/chat), find the answer to each question, write headline + explanation with a numbers guard and a template fallback |
| `src/ai/llm/` | One LLM interface: `forgeLlm.ts` (the app), `anthropicLocal.ts` (laptop test only), `mockLlm.ts` (tests) |
| `src/ai/patterns.ts` | Watch patterns from past findings, warning text ("Last time, a wait like this delayed v2.3 by 9 days."). No LLM, so numbers are exact |
| `src/ai/rovo/actions.ts` | The 4 Rovo action handlers |
| `src/ai/rovo/dataSource.ts` | Where Rovo reads findings and warnings. Today: v2.3 demo JSON with real site links. Later: the backend plugs in KVS |
| `src/ai/rovo/format.ts` | Rovo answer shape, follow-up ticket text, retro page (Confluence storage format, escaped) |
| `src/ai/rovo/atlassianWriter.ts` | Creates the Jira ticket and the Confluence page **as the user** (`asUser`) |
| `src/ai/devCheck.ts` | DEV ONLY web trigger `ai-check`: proves Forge LLM works on the deployed app |
| `src/ai/test/` | 28 unit tests + the 31-comment prompt test runner |
| `src/ai/index.ts` | Everything the backend imports from `src/ai` |
| `src/index.ts` | Forge entry. Only an AI block for now, marked for Humema |
| `manifest.yml` | Rovo agent `butterfly-agent`, actions `get-release-findings` (GET), `get-live-risks` (GET), `create-follow-up-ticket` (CREATE), `create-retro-page` (CREATE), `llm` module, dev web trigger. AI blocks are marked |
| `package.json` | Added `@forge/api`, `@forge/llm`, dev: `@anthropic-ai/sdk`, `tsx`, `@types/node`, script `ai:test` |
| `.gitignore`, `.env.example` | `ai-test-report.json` ignored, laptop test key lines |

Removed: `ROVO-TEST-NOTES.md` (the throwaway test notes).

CREATE actions: Rovo shows the user a confirmation card before they run, and the agent prompt also
says to tell the user what will be created first.

## Verified here

- `npm run typecheck`: clean
- `npm test`: 28/28 pass (actions, links, red herring handling, escaping, patterns, manifest wiring)
- `npm run ai:test -- --llm=oracle`: 31/31 PASS, butterfly pair PASS
- `npx eslint src`: clean
- `manifest.yml` passes the Forge manifest validator from `@forge/manifest` 13.11 (same checks as `forge lint` schema step)
- Prompt examples share no text with the 31 test comments

## NOT verified (do these on your laptop)

- `forge lint` itself (needs login)
- Forge LLM at runtime: call shape, model choice. Check with the `ai-check` web trigger below
- Real model accuracy on the 31 comments (`--llm=anthropic` needs an API key and costs a little)
- Rovo actually calling the actions on the demo site, and the confirmation card text
- Creating a real ticket and page (scopes, issue type, page URL)

## Run it (Windows PowerShell)

1. Unzip `butterfly-ai-full.zip` to a NEW folder, for example `D:\butterfly-ai` (do not unzip over `D:\butterfly`).
2. Install and check:
   ```powershell
   cd D:\butterfly-ai\butterfly
   npm install
   npm run typecheck
   npm test
   npm run ai:test -- --llm=oracle
   ```
3. Register your own copy of the app (this writes a new app id into manifest.yml):
   ```powershell
   forge register
   ```
4. Deploy and install on your demo site (Jira and Confluence, so retro pages work):
   ```powershell
   forge deploy
   forge install --site one-atlas-jxaw.atlassian.net --product jira
   forge install --site one-atlas-jxaw.atlassian.net --product confluence
   ```
   If `forge deploy` asks to confirm new scopes or a major version, say yes.
5. Test Forge LLM:
   ```powershell
   forge webtrigger create
   curl.exe "<the url it prints>"
   ```
   Good result: `"source": "llm"`. If you see `"source": "template"`, read `logs` in the reply and run `forge logs`.
6. Test Rovo on the demo site: open Rovo chat, pick the Butterfly agent, ask "Why did v2.3 slip?",
   then "What is at risk right now?", then "Write a retro page for v2.3 in space <your space key>".
   Links point to Humema's seeded site (`src/shared/demo-site.json`), that is expected for now.
7. Optional, real model on the 31 comments (needs a key from console.anthropic.com):
   ```powershell
   Copy-Item .env.example .env
   notepad .env
   npm run ai:test -- --llm=anthropic --explain
   ```
8. Commit and push under your own name. All files are already staged, so do NOT run `git add`:
   that keeps your personal app id (from `forge register`) out of the commit.
   ```powershell
   git status
   git commit -m "ai: Rovo agent and actions, Forge LLM, watch patterns, question detection"
   git push -u origin ai/full
   ```
9. Open a PR from `ai/full` to `main` on GitHub and tag Humema Israr for the manifest and index.ts.

## For Humema Israr (backend)

- `manifest.yml` and `src/index.ts`: keep the blocks marked `AI`. Add your modules around them.
  The `ai-check` web trigger is DEV ONLY: remove it before submission.
- Plug real data into Rovo: in `src/index.ts` call `setRovoDataSource({...})` with a source that reads
  `STORAGE_KEYS.analysis` and `STORAGE_KEYS.warnings` from KVS (interface in `src/ai/rovo/dataSource.ts`).
  If `startAnalysis` is given, the GET action starts a job when a release has no analysis yet.
- Watch trigger: after each analysis call `mergeWatchPatterns(old, buildWatchPatterns(analysis))` and save to
  `patterns:<proj>`. Hourly: for each live wait, `patternFor(kind)`, `shouldWarn`, `buildWarning`.
- Labels: `labelComments(timeline, forgeLlmClient())`. Explanations: `explainFinding(finding, forgeLlmClient(), ctx)`.
- Scopes the AI needs: `read:jira-work`, `write:jira-work`, `read:space:confluence`, `write:page:confluence`.
- One team app id: agree whose `forge register` id goes on main.

## For Humema (types.ts, no change made)

- `CreateFollowUpTicketInput` and `CreateRetroPageInput` have no `version`. The actions accept an extra
  optional `version` so the ticket can link the finding. If you want it in the contract, add `version?: string`.
- `v2.3-analysis.expected.json` has an extra `_redHerrings` key that is not in `AnalysisResult` (harmless).
