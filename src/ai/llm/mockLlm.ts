/**
 * Offline LLM stand-ins for dry runs and unit tests. No network, no key.
 *
 * - keywordMockClient: a dumb keyword guesser. It WILL get some labels wrong. Use it to check the
 *   pipeline and the scorer, never as a measure of prompt quality.
 * - oracleMockClient: answers from the expected labels file. Should score 100%; if it doesn't,
 *   the bug is in our code (candidates, parsing, scoring), not in the prompt.
 */
import type { CommentLabelKind } from '../../shared/types';
import { parseJsonFromText, type JsonRequest, type LlmClient } from './types';

interface PromptComment {
  eventId: string;
  text: string;
}

function payload(req: JsonRequest): Record<string, unknown> {
  return parseJsonFromText(req.user) as Record<string, unknown>;
}

export function guessLabel(text: string): CommentLabelKind {
  const t = text.toLowerCase();
  if (/\bany update\b/.test(t) && t.includes('?')) return 'question';
  if (
    /(waiting|can't start|cannot start|blocked|until we know|depends? on|out until|crash|reopen)/.test(
      t,
    )
  )
    return 'blocker';
  if (t.includes('?') || /\b(can you|could you|any update)\b/.test(t)) return 'question';
  if (/^(yes|no)\b|\b(required|we will|decided|agreed|need manager approval)\b/.test(t))
    return 'decision';
  return 'chat';
}

function explainReply(req: JsonRequest): unknown {
  const p = payload(req) as {
    facts?: Record<string, unknown>;
    evidence?: Array<{ label: string }>;
  };
  const day = p.facts?.day ?? 0;
  const first = p.evidence?.[0]?.label ?? 'A wait';
  return {
    headline: `Day ${day}: ${first} held up ${p.facts?.heldTicketCount ?? 0} tickets.`,
    explanation: `Fixing it could have saved ${p.facts?.daysSavedIfFixed ?? 0} days.`,
  };
}

export function keywordMockClient(): LlmClient {
  return {
    name: 'mock:keywords',
    async completeJson(req: JsonRequest): Promise<unknown> {
      if (req.name === 'label_comments') {
        const comments = (payload(req).comments ?? []) as PromptComment[];
        return {
          labels: comments.map((c) => ({
            eventId: c.eventId,
            label: guessLabel(c.text),
            score: 0.5,
            reason: 'keyword guess',
            mentionsIssueKeys: [],
          })),
        };
      }
      if (req.name === 'match_answer') {
        const candidates = (payload(req).candidates ?? []) as PromptComment[];
        const hit = candidates.find(
          (c) => guessLabel(c.text) === 'decision' || /^\s*on it\b(?!.*\?)/i.test(c.text),
        );
        return { answeredByEventId: hit?.eventId ?? 'none', score: 0.5, reason: 'keyword guess' };
      }
      if (req.name === 'explain_finding') return explainReply(req);
      throw new Error(`mock: unknown request ${req.name}`);
    },
  };
}

export interface ExpectedLabel {
  eventId: string;
  text: string;
  expectedLabel: CommentLabelKind;
  expectedAnsweredByEventId?: string;
  answersEventId?: string;
  expectedDecisionUndocumented?: boolean;
}

export function oracleMockClient(expected: ExpectedLabel[]): LlmClient {
  const byId = new Map(expected.map((e) => [e.eventId, e]));
  return {
    name: 'mock:oracle',
    async completeJson(req: JsonRequest): Promise<unknown> {
      if (req.name === 'label_comments') {
        const comments = (payload(req).comments ?? []) as PromptComment[];
        return {
          labels: comments.map((c) => ({
            eventId: c.eventId,
            label: byId.get(c.eventId)?.expectedLabel ?? 'chat',
            score: 0.95,
            reason: 'oracle',
            mentionsIssueKeys: [],
          })),
        };
      }
      if (req.name === 'match_answer') {
        const p = payload(req) as { question: PromptComment; candidates: PromptComment[] };
        const want = byId.get(p.question.eventId)?.expectedAnsweredByEventId;
        const ok = want && p.candidates.some((c) => c.eventId === want);
        return { answeredByEventId: ok ? want : 'none', score: 0.95, reason: 'oracle' };
      }
      if (req.name === 'explain_finding') return explainReply(req);
      throw new Error(`mock: unknown request ${req.name}`);
    },
  };
}
