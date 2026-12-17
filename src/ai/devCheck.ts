/**
 * DEV ONLY: a web trigger that proves Forge LLM works inside the deployed app.
 * Remove the `ai-check` webtrigger from manifest.yml before the Devpost submission.
 *
 *   forge webtrigger create        (pick ai-check, copy the URL)
 *   curl "<url>"                   explains the v2.3 butterfly finding with Forge LLM (1 call, fast)
 *   curl "<url>?mode=labels"       runs the full 31-comment test (several calls; may hit the 25 s limit,
 *                                  use the laptop test for accuracy instead)
 *   forge logs                     to see errors
 */
import analysisJson from '../shared/mock/v2.3-analysis.expected.json';
import type { AnalysisResult } from '../shared/types';
import { explainFinding } from './explain';
import { forgeLlmClient } from './llm/forgeLlm';
import { runLabelSelfTest } from './test/selfTest';

interface WebTriggerRequest {
  queryParameters?: Record<string, string[]>;
}

function json(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { 'Content-Type': ['application/json'] },
    body: JSON.stringify(body, null, 2),
  };
}

export async function aiCheck(request: WebTriggerRequest) {
  const mode = request?.queryParameters?.mode?.[0] ?? 'explain';
  const llm = forgeLlmClient();
  const started = Date.now();
  try {
    if (mode === 'labels') {
      const { score, report, ms } = await runLabelSelfTest(llm);
      return json(200, { mode, pass: score.pass, accuracy: score.labelAccuracy, ms, report });
    }
    const top = (analysisJson as unknown as AnalysisResult).findings[0];
    const logs: string[] = [];
    const result = await explainFinding(top, llm, {}, (m) => logs.push(m));
    return json(200, { mode: 'explain', source: result.source, result, logs, ms: Date.now() - started });
  } catch (err) {
    return json(500, { mode, error: (err as Error).message, ms: Date.now() - started });
  }
}
