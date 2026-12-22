/**
 * Forge entry points for the read-only Rovo actions `analyze-exhibition-change`,
 * `simulate-exhibition-plan` and `explain-recovery-choice`. Action functions receive
 * (payload, context) directly, not resolver requests.
 *
 * - Jira is read with api.asUser(): the invoking user's own permissions apply. There is no
 *   asApp() fallback; a 401/403/404 is reported, never worked around.
 * - Storage is READ-ONLY here: writes throw, so the action cannot change the workspace or
 *   proposal history even if the code below were wrong.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { createHandlers, type Store } from './handlers';
import { analyzeExhibitionChange } from './rovo';
import { explainRecoveryChoice, simulateExhibitionPlan } from './rovo-actions';

const readOnlyStore: Store = {
  get: (key) => kvs.get(key),
  set: async () => {
    throw new Error('AFTERLIGHT Rovo actions are read-only.');
  },
  create: async () => {
    throw new Error('AFTERLIGHT Rovo actions are read-only.');
  },
};

const handlers = createHandlers({
  getIssueAsUser: (key) =>
    api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary,status,issuetype,project,duedate,updated`, { headers: { Accept: 'application/json' } }),
  // The action never changes the workspace; deny workspace management outright (no Jira call).
  getMyPermissionsAsUser: async () => ({ status: 403, json: async () => ({}) }),
  store: readOnlyStore,
  now: () => new Date(),
});

export async function analyzeExhibitionChangeAction(payload: unknown, context: unknown) {
  const t0 = Date.now();
  // Identity comes from the invocation context (never from LLM-extracted inputs). It is not
  // needed for the read itself (asUser carries it) and is never logged or returned.
  const hasPrincipal = typeof (context as { principal?: { accountId?: unknown } } | undefined)?.principal?.accountId === 'string';
  try {
    const out = await analyzeExhibitionChange(handlers, payload);
    console.log(`AFTERLIGHT action analyze-exhibition-change ${out.ok ? 'ok' : out.code} ${Date.now() - t0}ms principal=${hasPrincipal ? 'present' : 'absent'}`);
    return out;
  } catch (err) {
    // e.g. asUser() throwing when the user has not granted consent. Report, never fall back to asApp().
    console.error('AFTERLIGHT action error', err instanceof Error ? err.message : 'unknown');
    return {
      ok: false,
      code: 'SERVER_ERROR',
      retryable: true,
      analysisPerformed: false,
      message: 'AFTERLIGHT could not complete the analysis. No result was produced and no synthetic data was substituted.',
    };
  }
}

/** Shared wrapper: one log line per call (name, outcome, duration, whether a principal was present), no payloads. */
async function run(name: string, context: unknown, fn: () => Promise<{ ok: boolean; code?: string }>) {
  const t0 = Date.now();
  const hasPrincipal = typeof (context as { principal?: { accountId?: unknown } } | undefined)?.principal?.accountId === 'string';
  try {
    const out = await fn();
    console.log(`AFTERLIGHT action ${name} ${out.ok ? 'ok' : out.code} ${Date.now() - t0}ms principal=${hasPrincipal ? 'present' : 'absent'}`);
    return out;
  } catch (err) {
    // e.g. asUser() throwing when the user has not granted consent. Report, never fall back to asApp().
    console.error(`AFTERLIGHT action ${name} error`, err instanceof Error ? err.message : 'unknown');
    return {
      ok: false,
      code: 'SERVER_ERROR',
      retryable: true,
      analysisPerformed: false,
      message: 'AFTERLIGHT could not complete the request. No result was produced and no synthetic data was substituted.',
    };
  }
}

export async function simulateExhibitionPlanAction(payload: unknown, context: unknown) {
  return run('simulate-exhibition-plan', context, () => simulateExhibitionPlan(handlers, payload));
}

export async function explainRecoveryChoiceAction(payload: unknown, context: unknown) {
  return run('explain-recovery-choice', context, () => explainRecoveryChoice(handlers, payload));
}
