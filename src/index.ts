/**
 * Forge entry point. Every `handler: index.<name>` in manifest.yml points to an export here.
 *
 * Faria owns this file (resolvers, queue consumer, watch trigger). The AI block below is Ayesha's:
 * keep it when the backend exports are added.
 */

// ===== BEGIN AI (Ayesha) =====================================================
import {
  aiCheck as aiCheckImpl,
  createFollowUpTicket as createFollowUpTicketImpl,
  createRetroPage as createRetroPageImpl,
  getLiveRisks as getLiveRisksImpl,
  getReleaseFindings as getReleaseFindingsImpl,
} from './ai';

// Rovo actions. Wrapped so Forge's second argument (its own context) is never read as test deps.
// Until the backend calls setRovoDataSource() with a KVS source, actions use the v2.3 demo data.
type ActionPayload = Record<string, unknown>;
export const getReleaseFindings = (payload: ActionPayload) => getReleaseFindingsImpl(payload);
export const getLiveRisks = (payload: ActionPayload) => getLiveRisksImpl(payload);
export const createFollowUpTicket = (payload: ActionPayload) => createFollowUpTicketImpl(payload);
export const createRetroPage = (payload: ActionPayload) => createRetroPageImpl(payload);

// DEV ONLY web trigger: checks Forge LLM on the deployed app. Remove before submission.
export const aiCheck = (request: Parameters<typeof aiCheckImpl>[0]) => aiCheckImpl(request);
// ===== END AI ================================================================

// ===== BACKEND (Faria): resolver, analysis consumer, watch trigger go here ====
// Example once storage.ts exists:
//   import { setRovoDataSource } from './ai';
//   setRovoDataSource(kvsRovoDataSource());   // reads analysis:<proj>:<ver>, warnings:<issueKey>
