# Running the AI prompt test (Windows)

Needs Node 22.9 or newer (`node -v`).

## 1. Install

```powershell
npm install
```

## 2. Dry run, no key, no cost

```powershell
npm run ai:test -- --llm=oracle    # answers from the expected file, must say 31/31 PASS
npm run ai:test -- --llm=mock      # dumb keyword guesser, only checks the pipeline
npm test                           # unit tests
npm run typecheck
```

The mock score means nothing about the prompt. Only `--llm=anthropic` or Forge measures the prompt.

## 3. Real model on your laptop

```powershell
Copy-Item .env.example .env
notepad .env        # fill in ANTHROPIC_API_KEY=... (key from console.anthropic.com)
npm run ai:test -- --llm=anthropic --explain
```

`.env` is gitignored, never commit it. Optional: set `LOCAL_LLM_MODEL` in `.env` to the same
model Forge LLM uses, so your laptop test matches the app.

Output: accuracy, a confusion table, every miss with the model's reason, the butterfly pair check
(must be PASS), and `ai-test-report.json` with all labels.

Flags: `--explain` (finding text), `--batch=N`, `--out=FILE`, `--strict` (exit 1 on fail).

## 4. Inside Forge (once the demo site works)

The manifest has a DEV ONLY web trigger `ai-check` that calls Forge LLM from the deployed app:

```powershell
forge webtrigger create     # pick ai-check, copy the URL
curl.exe "<url>"            # explains the v2.3 butterfly with Forge LLM, shows "source": "llm" if it worked
curl.exe "<url>?mode=labels"   # full 31-comment test inside Forge (may hit the 25 s limit)
forge logs
```

Model: `forge variables set FORGE_LLM_MODEL <id>`, or it picks an active Sonnet, then Haiku.
Remove the `ai-check` web trigger from manifest.yml before the Devpost submission.

## What is where

| File                    | What it does                                                                |
| ----------------------- | --------------------------------------------------------------------------- |
| `labelComments.ts`      | label comments in batches of 20, retry once, then chat/score 0              |
| `matchAnswers.ts`       | find the comment that answered each question (can be on another issue/page) |
| `explain.ts`            | headline + explanation, numbers guard, template fallback                    |
| `prompts/`              | prompt text and JSON schemas                                                |
| `llm/forgeLlm.ts`       | Forge LLM client (the app)                                                  |
| `llm/anthropicLocal.ts` | laptop client, key from env. Never import it from Forge code                |
| `llm/mockLlm.ts`        | offline mock and oracle                                                     |
| `patterns.ts`           | watch patterns from past findings + warning text (no LLM, numbers exact)    |
| `rovo/actions.ts`       | the 4 Rovo action handlers                                                  |
| `rovo/dataSource.ts`    | where Rovo reads findings/warnings: demo JSON now, KVS once backend is in   |
| `rovo/format.ts`        | Rovo answer shape, ticket text, retro page HTML                             |
| `rovo/atlassianWriter.ts` | creates the Jira ticket / Confluence page as the user                     |
| `devCheck.ts`           | DEV ONLY web trigger to test Forge LLM on the site                          |
| `test/`                 | scorer, laptop runner, self test, unit tests                                |

`decisionUndocumented` is a data rule, not AI: a decision counts as undocumented when no related
Confluence page got a new version within 3 days (`DOC_WINDOW_DAYS`). If the issue has no linked
page, the field is left unset.
