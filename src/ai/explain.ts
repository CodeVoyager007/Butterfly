/**
 * explainFinding: Finding numbers in, headline + explanation out.
 * Never changes the numbers. If the LLM fails, or its text has a number that is not in the input,
 * or it is empty / too long, we use the template sentence instead.
 */
import type { Finding, WaitKind } from '../shared/types';
import { clip } from './context';
import type { LlmClient } from './llm/types';
import {
  EXPLAIN_OUTPUT_SCHEMA,
  EXPLAIN_SYSTEM_PROMPT,
  buildExplainUserMessage,
  type ExplainPromptInput,
} from './prompts/explainFinding';

export interface ExplainContext {
  /** Evidence, first item = the exact moment. Label like the SourceLink label, text = comment text if any. */
  evidence?: Array<{ label: string; text?: string }>;
  /** Extra facts from the math the text may use, e.g. { daysWaited: 6, who: "Ali Raza", where: "Payments spec: Refunds" }. */
  extraFacts?: Record<string, string | number>;
}

export interface ExplainResult {
  headline: string;
  explanation: string;
  source: 'llm' | 'template';
  /** Why the template was used, for logs. */
  fallbackReason?: string;
}

type FindingInput = Pick<
  Finding,
  | 'waitId'
  | 'kind'
  | 'day'
  | 'daysAdded'
  | 'daysSavedIfFixed'
  | 'heldIssueKeys'
  | 'confidence'
  | 'redHerring'
>;

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

const KIND_SUBJECT: Record<WaitKind, string> = {
  unanswered_question: 'a question went unanswered',
  review_wait: 'work waited for review',
  blocker_link: 'work waited on a blocking ticket',
  undocumented_decision: 'a decision was never written into the spec',
  stuck_status: 'work sat with no activity',
};

export function templateText(
  finding: FindingInput,
  ctx: ExplainContext = {},
): { headline: string; explanation: string } {
  const day = fmt(Math.floor(finding.day));
  const who = typeof ctx.extraFacts?.who === 'string' ? ctx.extraFacts.who : undefined;
  const where = typeof ctx.extraFacts?.where === 'string' ? ctx.extraFacts.where : undefined;
  const n = finding.heldIssueKeys.length;
  const tickets = n === 1 ? `1 ticket (${finding.heldIssueKeys[0]})` : `${n} tickets`;

  let subject = KIND_SUBJECT[finding.kind];
  if (finding.kind === 'unanswered_question' && who)
    subject = `${who} asked a question${where ? ` on ${where}` : ''} that went unanswered`;
  const headline =
    n > 0
      ? `Day ${day}: ${capitalize(subject)}, and ${tickets} waited on it.`
      : `Day ${day}: ${capitalize(subject)}.`;

  const explanation = finding.redHerring
    ? 'It looked like a big problem, but it did not move the release date.'
    : finding.daysSavedIfFixed > 0
      ? `Without this wait, the release could have shipped ${fmt(finding.daysSavedIfFixed)} ${finding.daysSavedIfFixed === 1 ? 'day' : 'days'} earlier.`
      : 'It did not change the release date.';
  return { headline, explanation };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const WORD_NUMBERS: Record<string, number> = {
  // "one" is left out on purpose: "no one", "the one moment" are common and harmless.
  zero: 0,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  hundred: 100,
  twice: 2,
};

/** All numbers in a text, as normalized strings ("1,500" -> "1500", "9.40" -> "9.4"). Word numbers too. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? []) {
    const num = Number(m.replace(/,/g, ''));
    if (Number.isFinite(num)) out.add(String(num));
  }
  for (const w of text.toLowerCase().match(/\b[a-z]+\b/g) ?? []) {
    if (w in WORD_NUMBERS) out.add(String(WORD_NUMBERS[w]));
  }
  return out;
}

/** Numbers in `output` that do not appear anywhere in `input`. Empty list = safe. */
export function inventedNumbers(output: string, input: string): string[] {
  const allowed = numbersIn(input);
  // Issue keys like PAY-12 put "12" in the input already, which is fine.
  return [...numbersIn(output)].filter((n) => !allowed.has(n));
}

export function buildExplainInput(
  finding: FindingInput,
  ctx: ExplainContext = {},
): ExplainPromptInput {
  const facts: ExplainPromptInput['facts'] = {
    kind: finding.kind,
    day: Math.floor(finding.day),
    daysAdded: finding.daysAdded,
    daysSavedIfFixed: finding.daysSavedIfFixed,
    heldIssueKeys: finding.heldIssueKeys,
    heldTicketCount: finding.heldIssueKeys.length,
    confidence: finding.confidence,
    redHerring: finding.redHerring ?? false,
    ...(ctx.extraFacts ?? {}),
  };
  return {
    facts,
    evidence: (ctx.evidence ?? [])
      .slice(0, 5)
      .map((e) => ({ label: e.label, text: e.text ? clip(e.text, 400) : undefined })),
  };
}

export async function explainFinding(
  finding: FindingInput,
  llm: LlmClient | undefined,
  ctx: ExplainContext = {},
  log: (msg: string) => void = () => {},
): Promise<ExplainResult> {
  const fallback = (reason: string): ExplainResult => {
    log(`explainFinding ${finding.waitId}: template used (${reason})`);
    return { ...templateText(finding, ctx), source: 'template', fallbackReason: reason };
  };
  if (!llm) return fallback('no LLM');

  const input = buildExplainInput(finding, ctx);
  const user = buildExplainUserMessage(input);
  let raw: unknown;
  try {
    raw = await llm.completeJson({
      name: 'explain_finding',
      system: EXPLAIN_SYSTEM_PROMPT,
      user,
      schema: EXPLAIN_OUTPUT_SCHEMA,
      maxTokens: 1000,
    });
  } catch (err) {
    return fallback(`LLM failed: ${(err as Error).message}`);
  }
  const r = (raw ?? {}) as Record<string, unknown>;
  const headline = typeof r.headline === 'string' ? tidy(r.headline) : '';
  const explanation = typeof r.explanation === 'string' ? tidy(r.explanation) : '';
  if (!headline || !explanation) return fallback('empty text');
  if (headline.length > 280 || explanation.length > 400) return fallback('text too long');
  const invented = inventedNumbers(`${headline} ${explanation}`, JSON.stringify(input));
  if (invented.length > 0) return fallback(`numbers not in input: ${invented.join(', ')}`);
  return { headline, explanation, source: 'llm' };
}

function tidy(s: string): string {
  return s
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}
