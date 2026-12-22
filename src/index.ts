/**
 * Forge entry point. Every `handler: index.<name>` in manifest.yml points to an export here.
 *
 * Humema owns this file (resolvers, queue consumer, watch trigger). The AI block below is Ayesha's:
 * keep it when the backend exports are added.
 */
import Resolver from '@forge/resolver';

// ===== BEGIN AI (Ayesha) =====================================================
import {
  aiCheck as aiCheckImpl,
  createFollowUpTicket as createFollowUpTicketImpl,
  createRetroPage as createRetroPageImpl,
  getLiveRisks as getLiveRisksImpl,
  getReleaseFindings as getReleaseFindingsImpl,
  setRovoDataSource,
} from './ai';

// Rovo actions. Wrapped so Forge's second argument (its own context) is never read as test deps.
// The KVS-backed source is installed below; if storage has no analysis yet, the fixture fallback
// inside the AI package still serves the v2.3 demo until an analysis job runs.
type ActionPayload = Record<string, unknown>;
export const getReleaseFindings = (payload: ActionPayload) => getReleaseFindingsImpl(payload);
export const getLiveRisks = (payload: ActionPayload) => getLiveRisksImpl(payload);
export const createFollowUpTicket = (payload: ActionPayload) => createFollowUpTicketImpl(payload);
export const createRetroPage = (payload: ActionPayload) => createRetroPageImpl(payload);

// DEV ONLY web trigger: checks Forge LLM on the deployed app. Remove before submission.
export const aiCheck = (request: Parameters<typeof aiCheckImpl>[0]) => aiCheckImpl(request);
// ===== END AI ================================================================

// ===== BACKEND (Humema): resolver, analysis consumer, watch trigger ============
import {
  createBackendHandlers,
  createForgeDeps,
  type BackendHandlers,
} from './backend/resolver';
import { parseJobEvent, runAnalysisJob } from './backend/jobs';
import { kvsRovoDataSource } from './backend/kvsRovoDataSource';
import { runWatch } from './backend/watch';

const deps = createForgeDeps();
const handlers = createBackendHandlers(deps);

setRovoDataSource(
  kvsRovoDataSource({
    store: deps.store,
    source: deps.source,
    queue: deps.queue,
    now: deps.now,
  }),
);

const resolverInstance = new Resolver();
const resolverNames: Array<keyof BackendHandlers> = [
  'listReleases',
  'startAnalysis',
  'getJobStatus',
  'getTimeline',
  'getFindings',
  'getWhatIf',
  'getIssueWarnings',
  'dismissWarning',
  'getReleaseAnalysis',
  'openSourceLink',
  'requestConfluenceApproval',
  'askRovo',
];
for (const name of resolverNames) {
  resolverInstance.define(name, async (request: { payload?: unknown; context?: unknown }) =>
    handlers[name](request?.payload, request?.context),
  );
}

export const resolver = resolverInstance.getDefinitions();

export const analysisConsumer = async (event: unknown): Promise<void> => {
  const input = parseJobEvent(event);
  if (!input) {
    deps.log?.('analysisConsumer: ignoring malformed queue event');
    return;
  }
  await runAnalysisJob(input, {
    store: deps.store,
    source: deps.source,
    llm: deps.llm,
    labeler: deps.labeler,
    log: deps.log,
    now: deps.now,
  });
};

export const watchTrigger = async (event?: unknown): Promise<unknown> => {
  void event;
  const projects = (process.env.BUTTERFLY_WATCH_PROJECTS ?? deps.defaultProjectKey ?? 'PAY')
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  const results: Array<{ projectKey: string; warnings: number; error?: string }> = [];
  for (const projectKey of projects) {
    try {
      const result = await runWatch(projectKey, {
        store: deps.store,
        source: deps.source,
        llm: deps.llm,
        labeler: deps.labeler,
        log: deps.log,
        now: deps.now?.(),
      });
      results.push({ projectKey, warnings: result.warnings.length });
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 240) : String(err);
      deps.log?.(`watchTrigger ${projectKey} failed: ${message}`);
      results.push({ projectKey, warnings: 0, error: message });
    }
  }
  return { projects: results };
};

export { createBackendHandlers, createForgeDeps, createMemoryDeps } from './backend/resolver';
