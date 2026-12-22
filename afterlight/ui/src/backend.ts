/**
 * Backend adapter.
 * Inside Jira (Forge iframe) every call goes to the resolver through @forge/bridge `invoke`;
 * the solver, verification and storage run server-side.
 * Outside Jira (`npm run dev`) a LOCAL PREVIEW runs the same handler code in the browser with
 * localStorage and NO Jira connection — the UI labels this mode and disables Jira actions.
 */
import { createHandlers, type Store } from '../../forge-app/src/handlers';
import type { solver } from '../../forge-app/src/vendor/engine/index.js';

type H = ReturnType<typeof createHandlers>;
export type Workspace = Awaited<ReturnType<H['getWorkspace']>>;
export type Analysis = Awaited<ReturnType<H['analyze']>>;
export type AnalysisOk = Extract<Analysis, { ok: true }>;
export type LinkResult = Awaited<ReturnType<H['linkIssue']>>;
export type ProposeResult = Awaited<ReturnType<H['proposePlan']>>;
export type LoadResult = Awaited<ReturnType<H['loadProposal']>>;
export type UpdateResult = Awaited<ReturnType<H['updateScenario']>>;
export type ServerError = { ok: false; code: 'SERVER_ERROR' | 'INVALID_INPUT'; message: string };
export type { solver };

export interface Backend {
  readonly mode: 'forge' | 'local-preview';
  readonly moduleType: string | null;
  /** Issue key when rendered in the Jira issue panel. */
  readonly contextIssueKey: string | null;
  getWorkspace(): Promise<Workspace | ServerError>;
  linkIssue(issueKey: string | null, expectedRevision: number): Promise<LinkResult | ServerError>;
  analyze(): Promise<Analysis | ServerError>;
  proposePlan(decisions: unknown, expectedEvidence: unknown, expectedProposalSeq?: number): Promise<ProposeResult | ServerError>;
  loadProposal(exhibitionId: string): Promise<LoadResult | ServerError>;
  updateScenario(scenario: unknown, expectedRevision: number): Promise<UpdateResult | ServerError>;
  resetScenario(expectedRevision: number): Promise<LinkResult | ServerError>;
  openIssue(issueKey: string): void;
}

export const isServerError = (x: unknown): x is ServerError =>
  typeof x === 'object' && x !== null && ['SERVER_ERROR', 'INVALID_INPUT'].includes(String((x as { code?: unknown }).code));

function localBackend(): Backend {
  const store: Store = {
    get: async (k) => {
      const v = localStorage.getItem(`afterlight:${k}`);
      return v === null ? undefined : JSON.parse(v);
    },
    set: async (k, v) => localStorage.setItem(`afterlight:${k}`, JSON.stringify(v)),
    create: async (k, v) => {
      if (localStorage.getItem(`afterlight:${k}`) !== null) return false;
      localStorage.setItem(`afterlight:${k}`, JSON.stringify(v));
      return true;
    },
  };
  const h = createHandlers({
    store,
    now: () => new Date(),
    getIssueAsUser: async () => ({ status: 503, json: async () => ({}) }),
    // Local preview only (one person, this browser, synthetic data): may edit its own workspace.
    // `?viewer` previews the non-administrator view. Inside Jira, Jira decides (see index.ts).
    getMyPermissionsAsUser: async () => ({
      status: 200,
      json: async () => ({ permissions: { ADMINISTER: { havePermission: !(typeof location !== 'undefined' && new URLSearchParams(location.search).has('viewer')) } } }),
    }),
  });
  const me = { accountId: null };
  return {
    mode: 'local-preview',
    // Local layout check only: ?panel renders the issue-panel layout. Never set inside Jira.
    moduleType: typeof location !== 'undefined' && new URLSearchParams(location.search).has('panel') ? 'jira:issuePanel' : null,
    contextIssueKey: null,
    getWorkspace: () => h.getWorkspace(),
    linkIssue: (k, r) => h.linkIssue({ issueKey: k, expectedRevision: r }, me),
    analyze: () => h.analyze(),
    proposePlan: (d, e, q) => h.proposePlan({ decisions: d, expectedEvidence: e, expectedProposalSeq: q }, me),
    loadProposal: (x) => h.loadProposal({ exhibitionId: x }),
    updateScenario: (s, r) => h.updateScenario({ scenario: s, expectedRevision: r }, me),
    resetScenario: (r) => h.resetScenario({ expectedRevision: r }, me),
    openIssue: () => undefined,
  };
}

/** Forge injects its bridge as `globalThis.__bridge` into the Custom UI iframe. */
export const insideForge = () => typeof (globalThis as { __bridge?: unknown }).__bridge !== 'undefined';

export class StartupError extends Error {
  constructor(message: string, readonly hint: string) {
    super(message);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string, hint: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new StartupError(`${what} did not answer within ${Math.round(ms / 1000)} s.`, hint)), ms)),
  ]);
}

const LOGS_HINT = 'Run `forge logs -e development --since 15m` in afterlight/forge-app and check the browser console (see STAGE_2A_REPORT.md).';

async function forgeBackend(): Promise<Backend> {
  // @forge/bridge reads globalThis.__bridge when its modules load, so it is imported only inside Forge.
  let bridge: typeof import('@forge/bridge');
  try {
    bridge = await import('@forge/bridge');
  } catch (e) {
    throw new StartupError(`The Forge bridge could not be loaded: ${e instanceof Error ? e.message : String(e)}`, 'Reload the page; then ' + LOGS_HINT);
  }
  const { invoke, router, view } = bridge;
  let ctx: { extension?: { type?: string; issue?: { key?: string } } };
  try {
    ctx = (await withTimeout(view.getContext(), 10_000, 'Jira (view.getContext)', 'Reload the page. If it persists, the Forge bridge is not reachable from this iframe.')) as typeof ctx;
  } catch (e) {
    if (e instanceof StartupError) throw e;
    throw new StartupError(`The Forge bridge failed: ${e instanceof Error ? e.message : String(e)}`, 'Reload the page; then ' + LOGS_HINT);
  }
  const call = async <T,>(key: string, payload?: Record<string, unknown>): Promise<T | ServerError> => {
    try {
      // Resolver invocations are limited to 25 s by Forge; allow a little more before giving up.
      return (await withTimeout(invoke(key, payload) as Promise<T>, 30_000, `The AFTERLIGHT resolver (${key})`, LOGS_HINT)) as T;
    } catch (e) {
      return { ok: false, code: 'SERVER_ERROR', message: `${key} failed: ${e instanceof Error ? e.message.replace(/\.$/, "") : String(e)}. ${LOGS_HINT}` };
    }
  };
  return {
    mode: 'forge',
    moduleType: ctx.extension?.type ?? null,
    contextIssueKey: ctx.extension?.issue?.key ?? null,
    getWorkspace: () => call('getWorkspace'),
    linkIssue: (issueKey, expectedRevision) => call('linkIssue', { issueKey, expectedRevision }),
    analyze: () => call('analyze'),
    proposePlan: (decisions, expectedEvidence, expectedProposalSeq) => call('proposePlan', { decisions, expectedEvidence, expectedProposalSeq }),
    loadProposal: (exhibitionId) => call('loadProposal', { exhibitionId }),
    updateScenario: (scenario, expectedRevision) => call('updateScenario', { scenario, expectedRevision }),
    resetScenario: (expectedRevision) => call('resetScenario', { expectedRevision }),
    openIssue: (key) => void router.open(`/browse/${encodeURIComponent(key)}`),
  };
}

/** Inside Jira this never silently falls back to the local preview: a bridge failure is reported. */
export async function createBackend(): Promise<Backend> {
  return insideForge() ? forgeBackend() : localBackend();
}
