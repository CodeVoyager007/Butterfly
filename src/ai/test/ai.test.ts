import { describe, expect, it } from 'vitest';
import { isComment } from '../context';
import { buildExplainInput, explainFinding, inventedNumbers, templateText } from '../explain';
import { labelComments } from '../labelComments';
import { answerCandidates } from '../matchAnswers';
import { oracleMockClient } from '../llm/mockLlm';
import type { LlmClient } from '../llm/types';
import { BUTTERFLY_ANSWER_ID, BUTTERFLY_QUESTION_ID, scoreLabels } from './scoreLabels';
import { demoTimeline, expectedLabels, runLabelSelfTest } from './selfTest';

const finding = {
  waitId: 'wait:unanswered_question:Q1',
  kind: 'unanswered_question' as const,
  day: 3.4,
  daysAdded: 9.4,
  daysSavedIfFixed: 9.4,
  heldIssueKeys: ['PAY-7', 'PAY-8', 'PAY-9', 'PAY-10'],
  confidence: 'likely' as const,
};

const fixed = (reply: unknown): LlmClient => ({ name: 'fixed', completeJson: async () => reply });

describe('prompt test set wiring', () => {
  it('has 31 comments, all present in the demo timeline', () => {
    const ids = new Set(demoTimeline.events.filter(isComment).map((e) => e.id));
    expect(expectedLabels).toHaveLength(31);
    for (const e of expectedLabels) expect(ids.has(e.eventId)).toBe(true);
  });

  it('offers the butterfly answer as a candidate for the butterfly question', () => {
    const comments = demoTimeline.events.filter(isComment);
    const q = comments.find((c) => c.id === BUTTERFLY_QUESTION_ID)!;
    const ids = answerCandidates(q, comments, demoTimeline).map((c) => c.id);
    expect(ids).toContain(BUTTERFLY_ANSWER_ID);
  });

  it('oracle LLM scores 100% (so any real miss is the prompt, not our code)', async () => {
    const { score } = await runLabelSelfTest(oracleMockClient(expectedLabels));
    expect(score.labelAccuracy).toBe(1);
    expect(score.butterfly.pass).toBe(true);
    expect(score.pass).toBe(true);
  });
});

describe('labelComments fallbacks', () => {
  it('labels everything chat with score 0 when the LLM keeps returning junk', async () => {
    const labels = await labelComments(demoTimeline, fixed('not json at all'));
    expect(labels).toHaveLength(31);
    expect(labels.every((l) => l.label === 'chat' && l.score === 0)).toBe(true);
  });

  it('scorer flags the butterfly when it is wrong', () => {
    const s = scoreLabels(expectedLabels, []);
    expect(s.butterfly.pass).toBe(false);
    expect(s.pass).toBe(false);
  });
});

describe('explainFinding numbers guard', () => {
  it('finds numbers that are not in the input', () => {
    expect(inventedNumbers('Saved 12 days', '{"daysSaved":9.4}')).toEqual(['12']);
    expect(inventedNumbers('Saved 9.4 days on PAY-8', '{"daysSaved":9.4,"key":"PAY-8"}')).toEqual(
      [],
    );
    expect(inventedNumbers('It waited six days', '{"d":9.4}')).toEqual(['6']);
  });

  it('keeps good LLM text', async () => {
    const r = await explainFinding(
      finding,
      fixed({
        headline: 'Day 3: Ali asked about refunds and 4 tickets waited.',
        explanation: 'Fixing it saves 9.4 days.',
      }),
    );
    expect(r.source).toBe('llm');
  });

  it('falls back to the template when the LLM invents a number', async () => {
    const r = await explainFinding(
      finding,
      fixed({ headline: 'Day 3: a question waited 11 days.', explanation: 'It cost 9.4 days.' }),
    );
    expect(r.source).toBe('template');
    expect(r.fallbackReason).toContain('11');
  });

  it('falls back when the LLM throws', async () => {
    const broken: LlmClient = {
      name: 'broken',
      completeJson: async () => {
        throw new Error('boom');
      },
    };
    const r = await explainFinding(finding, broken);
    expect(r.source).toBe('template');
    expect(r.headline.startsWith('Day 3:')).toBe(true);
  });

  it('template only uses numbers from the finding', () => {
    const t = templateText(finding, {
      extraFacts: { who: 'Ali Raza', where: '"Payments spec: Refunds"' },
    });
    expect(
      inventedNumbers(`${t.headline} ${t.explanation}`, JSON.stringify(buildExplainInput(finding))),
    ).toEqual([]);
  });
});
