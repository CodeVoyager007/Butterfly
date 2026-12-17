/**
 * Laptop runner for the prompt test set.
 *
 *   npm run ai:test -- --llm=mock          offline keyword guesser (checks the pipeline, not the prompt)
 *   npm run ai:test -- --llm=oracle        offline, answers from the expected file (should be 100%)
 *   npm run ai:test -- --llm=anthropic     real model, needs ANTHROPIC_API_KEY in .env
 *
 * Extra flags:
 *   --explain        also write headline/explanation for the 3 findings in v2.3-analysis.expected.json
 *   --out=FILE       save labels + score as JSON (default: ai-test-report.json in the repo root)
 *   --batch=N        comments per LLM call (default 20)
 *   --strict         exit with code 1 when the test fails (for CI)
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import analysisJson from '../../shared/mock/v2.3-analysis.expected.json';
import type { AnalysisResult } from '../../shared/types';
import { explainFinding } from '../explain';
import { keywordMockClient, oracleMockClient } from '../llm/mockLlm';
import type { LlmClient } from '../llm/types';
import { demoTimeline, expectedLabels, runLabelSelfTest } from './selfTest';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return undefined;
  return hit.includes('=') ? hit.split('=').slice(1).join('=') : 'true';
}

async function makeClient(kind: string): Promise<LlmClient> {
  if (kind === 'mock') return keywordMockClient();
  if (kind === 'oracle') return oracleMockClient(expectedLabels);
  if (kind === 'anthropic') {
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      console.warn('Note: ANTHROPIC_API_KEY is not set. Put it in .env (see src/ai/RUNNING.md).');
    }
    const { anthropicLocalClient } = await import('../llm/anthropicLocal');
    return anthropicLocalClient();
  }
  throw new Error(`Unknown --llm=${kind}. Use mock, oracle or anthropic.`);
}

async function main() {
  const kind = arg('llm') ?? 'mock';
  const llm = await makeClient(kind);
  const batchSize = Number(arg('batch') ?? 20);
  const log = (m: string) => console.log(`  [log] ${m}`);

  console.log(`Labeling ${expectedLabels.length} comments with ${llm.name}...\n`);
  const { labels, score, report, ms } = await runLabelSelfTest(llm, { batchSize, log });
  if (
    labels.length > 0 &&
    labels.every((l) => l.score === 0 && l.reason?.startsWith('LLM failed'))
  ) {
    console.error(
      '\nThe LLM never answered (see [log] lines above), so there is no score. Fix the error and run again.',
    );
    process.exit(1);
  }
  console.log(report);
  console.log(`(took ${(ms / 1000).toFixed(1)} s)`);

  const explanations: unknown[] = [];
  if (arg('explain')) {
    console.log('\nFinding text:');
    const analysis = analysisJson as unknown as AnalysisResult;
    const textById = new Map(demoTimeline.events.map((e) => [e.url, e.text]));
    for (const f of analysis.findings) {
      const evidence = f.sourceLinks.map((s) => ({ label: s.label, text: textById.get(s.url) }));
      const res = await explainFinding(f, llm, { evidence }, log);
      explanations.push({ waitId: f.waitId, ...res });
      console.log(
        `\n  #${f.rank} ${f.waitId}  [${res.source}${res.fallbackReason ? `: ${res.fallbackReason}` : ''}]`,
      );
      console.log(`    headline:    ${res.headline}`);
      console.log(`    explanation: ${res.explanation}`);
    }
  }

  const out = path.resolve(repoRoot, arg('out') ?? 'ai-test-report.json');
  writeFileSync(
    out,
    JSON.stringify(
      { llm: llm.name, ranAt: new Date().toISOString(), score, labels, explanations },
      null,
      2,
    ),
  );
  console.log(`\nSaved ${path.relative(repoRoot, out)}`);
  if (arg('strict') && !score.pass) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
  process.exit(1);
});
