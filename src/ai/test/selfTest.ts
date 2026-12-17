/**
 * Runs the 31-comment prompt test with any LlmClient. Used by the laptop runner, and you can call
 * runLabelSelfTest(forgeLlmClient()) from a Forge function (webtrigger / resolver) to see the same
 * report in `forge logs` once the demo site works.
 */
import expectedJson from '../../shared/mock/comment-labels.expected.json';
import timelineJson from '../../shared/mock/v2.3-timeline.json';
import type { CommentLabel, Timeline } from '../../shared/types';
import { labelComments, type LabelOptions } from '../labelComments';
import type { LlmClient } from '../llm/types';
import type { ExpectedLabel } from '../llm/mockLlm';
import { formatScore, scoreLabels, type LabelScore } from './scoreLabels';

export const expectedLabels = expectedJson as ExpectedLabel[];
export const demoTimeline = timelineJson as unknown as Timeline;

export async function runLabelSelfTest(
  llm: LlmClient,
  opts: LabelOptions = {},
): Promise<{ labels: CommentLabel[]; score: LabelScore; report: string; ms: number }> {
  const started = Date.now();
  const labels = await labelComments(demoTimeline, llm, opts);
  const score = scoreLabels(expectedLabels, labels);
  return { labels, score, report: formatScore(score, llm.name), ms: Date.now() - started };
}
