/**
 * Public API of src/ai. The backend imports from here only.
 * (Do not export anthropicLocal or the test runner from here: they are laptop-only.)
 */
export {
  labelComments,
  markUndocumentedDecisions,
  DOC_WINDOW_DAYS,
  type LabelOptions,
} from './labelComments';
export { matchAnswers, answerCandidates } from './matchAnswers';
export {
  explainFinding,
  templateText,
  inventedNumbers,
  type ExplainContext,
  type ExplainResult,
} from './explain';
export { forgeLlmClient } from './llm/forgeLlm';
export type { LlmClient, JsonRequest } from './llm/types';
export { runLabelSelfTest } from './test/selfTest';
export {
  buildWatchPatterns,
  mergeWatchPatterns,
  patternFor,
  patternId,
  shouldWarn,
  buildWarning,
  warningMessage,
  thresholdFor,
  WATCHED_KINDS,
} from './patterns';
export {
  getReleaseFindings,
  getLiveRisks,
  createFollowUpTicket,
  createRetroPage,
  type RovoContext,
  type ActionDeps,
} from './rovo/actions';
export {
  setRovoDataSource,
  getRovoDataSource,
  fixtureDataSource,
  type RovoDataSource,
} from './rovo/dataSource';
export { forgeWriter, type AtlassianWriter } from './rovo/atlassianWriter';
export { aiCheck } from './devCheck';
