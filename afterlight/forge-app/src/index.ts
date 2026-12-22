/**
 * Forge entry point: wires the resolver definitions to @forge/api and @forge/kvs.
 * All logic lives in handlers.ts (unit-tested with test doubles).
 */
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { createHandlers, InputError, type Caller, type Store } from './handlers';

const store: Store = {
  get: (key) => kvs.get(key),
  set: (key, value) => kvs.set(key, value as never),
  async create(key, value) {
    try {
      await kvs.set(key, value as never, { keyPolicy: 'FAIL_IF_EXISTS' });
      return true;
    } catch (err) {
      // FAIL_IF_EXISTS rejects when the key is taken; anything else is a real error.
      if ((await kvs.get(key)) !== undefined) return false;
      throw err;
    }
  },
};

const handlers = createHandlers({
  // asUser(): Jira applies the current user's permissions (read:jira-work scope).
  getIssueAsUser: (key) =>
    api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary,status,issuetype,project,duedate,updated`, { headers: { Accept: 'application/json' } }),
  // asUser(): Jira answers for the current user (read:jira-work scope; no extra scope).
  getMyPermissionsAsUser: (permissions) =>
    api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=${permissions}`, { headers: { Accept: 'application/json' } }),
  store,
  now: () => new Date(),
});

type Req = { payload?: unknown; context?: { accountId?: string } };
const caller = (req: Req): Caller => ({ accountId: req.context?.accountId ?? null });

/** Converts input errors into a structured response instead of an opaque resolver failure. */
const guard =
  <T>(name: string, fn: (req: Req) => Promise<T>) =>
  async (req: Req) => {
    const t0 = Date.now();
    try {
      const out = await fn(req);
      // Operational log only: resolver name, outcome code and duration — never payloads or account ids.
      const code = typeof out === 'object' && out !== null && 'code' in out ? String((out as { code: unknown }).code) : 'ok';
      console.log(`AFTERLIGHT ${name} ${code} ${Date.now() - t0}ms`);
      return out;
    } catch (err) {
      if (err instanceof InputError) return { ok: false, code: 'INVALID_INPUT', message: err.message };
      console.error('AFTERLIGHT resolver error', err instanceof Error ? err.message : 'unknown');
      return { ok: false, code: 'SERVER_ERROR', message: 'AFTERLIGHT could not complete the request. See the app logs.' };
    }
  };

const resolver = new Resolver();
resolver.define('getIssue', guard('getIssue', (req) => handlers.getIssue(req.payload)));
resolver.define('getWorkspace', guard('getWorkspace', () => handlers.getWorkspace()));
resolver.define('linkIssue', guard('linkIssue', (req) => handlers.linkIssue(req.payload, caller(req))));
resolver.define('updateScenario', guard('updateScenario', (req) => handlers.updateScenario(req.payload, caller(req))));
resolver.define('resetScenario', guard('resetScenario', (req) => handlers.resetScenario(req.payload, caller(req))));
resolver.define('analyze', guard('analyze', () => handlers.analyze()));
resolver.define('proposePlan', guard('proposePlan', (req) => handlers.proposePlan(req.payload, caller(req))));
resolver.define('loadProposal', guard('loadProposal', (req) => handlers.loadProposal(req.payload)));

export const handler = resolver.getDefinitions();
