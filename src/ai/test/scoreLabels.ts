/**
 * Score CommentLabel[] against src/shared/mock/comment-labels.expected.json.
 * Pass = label accuracy >= 90% AND the butterfly pair is 100% right.
 */
import type { CommentLabel, CommentLabelKind } from '../../shared/types';
import type { ExpectedLabel } from '../llm/mockLlm';

export const BUTTERFLY_QUESTION_ID = 'page_comment:PAGE_REFUNDS_SPEC:c-spec-q';
export const BUTTERFLY_ANSWER_ID = 'comment:PAY-8:c-answer';
export const TARGET_ACCURACY = 0.9;

export interface Miss {
  eventId: string;
  text: string;
  check: 'label' | 'answeredBy' | 'decisionUndocumented';
  expected: string;
  got: string;
  reason?: string;
}

export interface LabelScore {
  total: number;
  labelCorrect: number;
  labelAccuracy: number;
  answerChecks: number;
  answerCorrect: number;
  undocumentedChecks: number;
  undocumentedCorrect: number;
  /** confusion[expected][got] = count */
  confusion: Record<CommentLabelKind, Record<CommentLabelKind | 'missing', number>>;
  butterfly: { pass: boolean; problems: string[] };
  misses: Miss[];
  pass: boolean;
}

const KINDS: CommentLabelKind[] = ['question', 'decision', 'blocker', 'chat'];

export function scoreLabels(expected: ExpectedLabel[], labels: CommentLabel[]): LabelScore {
  const got = new Map(labels.map((l) => [l.eventId, l]));
  const confusion = Object.fromEntries(
    KINDS.map((k) => [k, { question: 0, decision: 0, blocker: 0, chat: 0, missing: 0 }]),
  ) as LabelScore['confusion'];
  const misses: Miss[] = [];
  let labelCorrect = 0;
  let answerChecks = 0;
  let answerCorrect = 0;
  let undocumentedChecks = 0;
  let undocumentedCorrect = 0;

  for (const e of expected) {
    const l = got.get(e.eventId);
    confusion[e.expectedLabel][l?.label ?? 'missing']++;
    if (l?.label === e.expectedLabel) labelCorrect++;
    else
      misses.push({
        eventId: e.eventId,
        text: e.text,
        check: 'label',
        expected: e.expectedLabel,
        got: l?.label ?? 'missing',
        reason: l?.reason,
      });

    if (e.expectedAnsweredByEventId !== undefined) {
      answerChecks++;
      if (l?.answeredByEventId === e.expectedAnsweredByEventId) answerCorrect++;
      else
        misses.push({
          eventId: e.eventId,
          text: e.text,
          check: 'answeredBy',
          expected: e.expectedAnsweredByEventId,
          got: l?.answeredByEventId ?? 'none',
        });
    }
    if (e.expectedDecisionUndocumented !== undefined) {
      undocumentedChecks++;
      if (l?.decisionUndocumented === e.expectedDecisionUndocumented) undocumentedCorrect++;
      else
        misses.push({
          eventId: e.eventId,
          text: e.text,
          check: 'decisionUndocumented',
          expected: String(e.expectedDecisionUndocumented),
          got: String(l?.decisionUndocumented ?? 'unset'),
        });
    }
  }

  const problems: string[] = [];
  const q = got.get(BUTTERFLY_QUESTION_ID);
  const a = got.get(BUTTERFLY_ANSWER_ID);
  if (q?.label !== 'question')
    problems.push(`butterfly question labeled "${q?.label ?? 'missing'}", expected "question"`);
  if (q?.answeredByEventId !== BUTTERFLY_ANSWER_ID)
    problems.push(
      `butterfly question answeredBy "${q?.answeredByEventId ?? 'none'}", expected "${BUTTERFLY_ANSWER_ID}"`,
    );
  if (a?.label !== 'decision')
    problems.push(`butterfly answer labeled "${a?.label ?? 'missing'}", expected "decision"`);
  if (a?.decisionUndocumented !== true)
    problems.push(
      `butterfly answer decisionUndocumented "${a?.decisionUndocumented ?? 'unset'}", expected true`,
    );

  const total = expected.length;
  const labelAccuracy = total ? labelCorrect / total : 0;
  const butterfly = { pass: problems.length === 0, problems };
  return {
    total,
    labelCorrect,
    labelAccuracy,
    answerChecks,
    answerCorrect,
    undocumentedChecks,
    undocumentedCorrect,
    confusion,
    butterfly,
    misses,
    pass: labelAccuracy >= TARGET_ACCURACY && butterfly.pass,
  };
}

export function formatScore(s: LabelScore, llmName: string): string {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const lines: string[] = [];
  lines.push(`Butterfly label test  (LLM: ${llmName})`);
  lines.push('');
  lines.push(
    `Labels:        ${s.labelCorrect}/${s.total}  ${pct(s.labelAccuracy)}  (target ${pct(TARGET_ACCURACY)})`,
  );
  lines.push(`Answer links:  ${s.answerCorrect}/${s.answerChecks}`);
  lines.push(`Undocumented:  ${s.undocumentedCorrect}/${s.undocumentedChecks}`);
  lines.push(`Butterfly pair: ${s.butterfly.pass ? 'PASS' : 'FAIL'}`);
  for (const p of s.butterfly.problems) lines.push(`  - ${p}`);
  lines.push('');
  lines.push('Confusion (rows = expected, cols = got):');
  lines.push(
    `  ${'expected'.padEnd(10)}${['question', 'decision', 'blocker', 'chat', 'missing'].map((k) => k.padStart(9)).join('')}`,
  );
  for (const k of KINDS) {
    const row = s.confusion[k];
    lines.push(
      `  ${k.padEnd(10)}${(['question', 'decision', 'blocker', 'chat', 'missing'] as const).map((c) => String(row[c]).padStart(9)).join('')}`,
    );
  }
  lines.push('');
  if (s.misses.length === 0) lines.push('Misses: none');
  else {
    lines.push(`Misses (${s.misses.length}):`);
    for (const m of s.misses) {
      const star =
        m.eventId === BUTTERFLY_QUESTION_ID || m.eventId === BUTTERFLY_ANSWER_ID
          ? ' [BUTTERFLY]'
          : '';
      lines.push(`  - ${m.eventId}${star}  ${m.check}: expected ${m.expected}, got ${m.got}`);
      lines.push(`      "${m.text}"`);
      if (m.reason) lines.push(`      model reason: ${m.reason}`);
    }
  }
  lines.push('');
  lines.push(`RESULT: ${s.pass ? 'PASS' : 'FAIL'}`);
  return lines.join('\n');
}
