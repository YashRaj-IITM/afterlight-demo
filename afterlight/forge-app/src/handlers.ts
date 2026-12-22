/**
 * AFTERLIGHT resolver logic.
 *
 * Jira, storage, the clock and the caller identity are injected so this file can be
 * unit-tested without Forge (see test/). `index.ts` wires them to @forge/api (asUser)
 * and @forge/kvs.
 *
 * Trust model (audit P0-2): the browser is untrusted. The client never sends a
 * scenario to verify against, a feasibility status, exposure totals or a rank. The
 * server rebuilds the authoritative scenario (stored workspace revision + live Jira
 * evidence read as the current user), validates and evaluates the decisions itself,
 * has them confirmed by the independent reference verifier, and snapshots the
 * evidence so later changes are detected.
 */
import fixtureJson from './vendor/fixture.js';
import { solver } from './vendor/engine/index.js';

// ------------------------------------------------------------------ dependencies

export interface JiraResponse {
  readonly status: number;
  json(): Promise<unknown>;
}
export interface Store {
  get(key: string): Promise<unknown>;
  /** Unconditional write (last write wins). */
  set(key: string, value: unknown): Promise<void>;
  /** Atomic create: resolves false if the key already exists (KVS keyPolicy FAIL_IF_EXISTS). */
  create(key: string, value: unknown): Promise<boolean>;
}
export interface Deps {
  readonly getIssueAsUser: (issueKey: string) => Promise<JiraResponse>;
  /**
   * GET /rest/api/3/mypermissions?permissions=<p> AS THE CALLER (read:jira-work; no extra scope).
   * Decides who may change the shared workspace. Required, so no entry point can forget it.
   */
  readonly getMyPermissionsAsUser: (permissions: string) => Promise<JiraResponse>;
  readonly store: Store;
  readonly now: () => Date;
  readonly fixture?: solver.ScenarioFile;
}
export interface Caller {
  readonly accountId: string | null;
}

export class InputError extends Error {}

/** Who may change the SHARED workspace (linked work item, synthetic scenario). */
export type ManageCheck =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: 'FORBIDDEN' | 'AUTH_REQUIRED' | 'UNAVAILABLE'; readonly retryable: boolean; readonly message: string };
export const MANAGE_RULE =
  'Only Jira administrators can change the shared AFTERLIGHT workspace (the linked work item and the synthetic scenario). You can still analyse plans and propose them for review.';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,254}-[1-9][0-9]{0,9}$/;
const SAFE_ID = /^[A-Za-z0-9._:-]{1,100}$/;
const MAX_SCENARIO_BYTES = 200_000;
const rec = (x: unknown): Record<string, unknown> => (x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const DAY_MS = 86_400_000;
const dayNum = (iso: string): number => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;

// ------------------------------------------------------------------ types returned to the UI

export interface IssueEvidence {
  readonly key: string;
  readonly summary: string;
  readonly status: string;
  readonly issueType: string;
  readonly projectKey: string;
  /** Jira "Due date" field. Mapped to the LAST display day (inclusive) of the editable exhibition. */
  readonly dueDate: string | null;
  readonly updated: string | null;
  readonly retrievedAt: string;
}
/**
 * Result of reading a Jira work item AS THE REQUESTING USER.
 * - RESTRICTED: 403/404 — Jira does not distinguish "deleted" from "no permission", and
 *   neither does AFTERLIGHT. The key and every cached detail are withheld.
 * - AUTH_REQUIRED: 401 — the user has not granted AFTERLIGHT access to Jira.
 * - UNAVAILABLE: 429/5xx/network — temporary; retry. Details are withheld because access
 *   could not be confirmed.
 */
export type IssueAccess = 'RESTRICTED' | 'AUTH_REQUIRED' | 'UNAVAILABLE' | 'INVALID_KEY';
export type IssueRead =
  | { readonly ok: true; readonly issue: IssueEvidence }
  | { readonly ok: false; readonly access: IssueAccess; readonly status: number; readonly retryable: boolean; readonly message: string };

/** Public view of the workspace's Jira link: the key is only disclosed when the caller can read it. */
export type LinkView =
  | { readonly state: 'NONE' }
  | { readonly state: 'VISIBLE'; readonly issueKey: string }
  | { readonly state: Exclude<IssueAccess, 'INVALID_KEY'>; readonly retryable: boolean; readonly message: string };

export interface Workspace {
  readonly revision: number;
  readonly scenario: solver.ScenarioFile;
  readonly linkedIssueKey: string | null;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  readonly source: string;
}

export type ProposalLifecycle = {
  /** This release implements PROPOSED + VERIFIED only. Review and authorization happen outside AFTERLIGHT. */
  readonly proposal: 'PROPOSED';
  readonly verification: 'VERIFIED_AT_SAVE';
  readonly review: 'NOT_REVIEWED';
  readonly authorization: 'NOT_AUTHORIZED';
};

/** Ordered proposal history entry, claimed atomically (FAIL_IF_EXISTS) — see proposePlan. */
export interface ProposalSeqEntry {
  readonly seq: number;
  readonly key: string;
  readonly proposedAt: string;
}

export interface ProposalRecord {
  readonly key: string;
  readonly exhibitionId: string;
  readonly planId: string;
  readonly decisions: readonly solver.ExhibitionDecision[];
  readonly evidence: solver.ProposalEvidence;
  readonly issue: IssueEvidence | null;
  readonly verifiedResolution: solver.PlanResolution;
  readonly referenceResolution: string;
  readonly explanation: readonly string[];
  readonly proposedBy: string | null;
  readonly proposedAt: string;
  readonly lifecycle: ProposalLifecycle;
}

// ------------------------------------------------------------------ handlers

export function createHandlers(d: Deps) {
  const fixture = d.fixture ?? (fixtureJson as unknown as solver.ScenarioFile);

  /**
   * Reads a work item as the requesting user. `echoKey` is false for keys that come from
   * storage (a linked or proposal-referenced item): failure messages then never repeat the
   * key, so a user without access learns nothing about it.
   */
  async function readIssue(raw: unknown, echoKey = true): Promise<IssueRead> {
    const key = String(raw ?? '').trim().toUpperCase();
    const fail = (access: IssueAccess, status: number, retryable: boolean, message: string): IssueRead => ({ ok: false, access, status, retryable, message });
    if (!ISSUE_KEY.test(key)) return fail('INVALID_KEY', 400, false, 'Enter a Jira issue key such as KAN-1.');
    const what = echoKey ? `Issue ${key}` : 'The linked Jira work item';
    let res: JiraResponse;
    try {
      res = await d.getIssueAsUser(key);
    } catch {
      return fail('UNAVAILABLE', 0, true, `${what} could not be checked because Jira did not respond. Try again shortly; its details are hidden until access is confirmed.`);
    }
    if (res.status === 404 || res.status === 403) return fail('RESTRICTED', res.status, false, `${what} was not found, was deleted, or you do not have permission to view it.`);
    if (res.status === 401) return fail('AUTH_REQUIRED', 401, false, 'Jira asked for authorization. Reload the page and allow AFTERLIGHT to access Jira on your behalf.');
    if (res.status !== 200) return fail('UNAVAILABLE', res.status, true, `${what} could not be checked (Jira returned HTTP ${res.status}). Try again shortly; its details are hidden until access is confirmed.`);
    let body: Record<string, unknown>;
    try {
      body = rec(await res.json());
    } catch {
      return fail('UNAVAILABLE', res.status, true, `${what} could not be read (malformed Jira response). Try again shortly.`);
    }
    const f = rec(body.fields);
    const due = typeof f.duedate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.duedate) ? f.duedate : null;
    return {
      ok: true,
      issue: {
        key: String(body.key ?? key),
        summary: String(f.summary ?? ''),
        status: String(rec(f.status).name ?? ''),
        issueType: String(rec(f.issuetype).name ?? ''),
        projectKey: String(rec(f.project).key ?? ''),
        dueDate: due,
        updated: typeof f.updated === 'string' ? f.updated : null,
        retrievedAt: d.now().toISOString(),
      },
    };
  }

  /** One Jira read per key per request (several checks in one request share it). */
  function reader() {
    const cache = new Map<string, Promise<IssueRead>>();
    return (key: string) => {
      const k = key.toUpperCase();
      if (!cache.has(k)) cache.set(k, readIssue(k, false));
      return cache.get(k)!;
    };
  }
  type Reader = ReturnType<typeof reader>;

  function linkView(linkedIssueKey: string | null, r: IssueRead | null): LinkView {
    if (!linkedIssueKey || !r) return { state: 'NONE' };
    if (r.ok) return { state: 'VISIBLE', issueKey: r.issue.key };
    return { state: r.access === 'INVALID_KEY' ? 'RESTRICTED' : r.access, retryable: r.retryable, message: r.message };
  }

  /**
   * Authorization for shared-workspace changes, decided by Jira as the caller: the global
   * "Administer Jira" permission. Fails CLOSED: any error or unexpected answer denies.
   * Analysis, proposals and the Rovo action are not affected.
   */
  async function canManage(): Promise<ManageCheck> {
    try {
      const r = await d.getMyPermissionsAsUser('ADMINISTER');
      if (r.status === 401) return { allowed: false, code: 'AUTH_REQUIRED', retryable: false, message: 'AFTERLIGHT needs your permission to check your Jira access. Allow access when Jira asks, then try again. Nothing was changed.' };
      if (r.status !== 200) return { allowed: false, code: 'UNAVAILABLE', retryable: true, message: `Your Jira permissions could not be checked (HTTP ${r.status}). Nothing was changed; try again shortly.` };
      const have = rec(rec(rec(await r.json()).permissions).ADMINISTER).havePermission === true;
      return have ? { allowed: true } : { allowed: false, code: 'FORBIDDEN', retryable: false, message: `${MANAGE_RULE} Nothing was changed.` };
    } catch {
      return { allowed: false, code: 'UNAVAILABLE', retryable: true, message: 'Your Jira permissions could not be checked. Nothing was changed; try again shortly.' };
    }
  }
  const denied = (a: Extract<ManageCheck, { allowed: false }>) => ({ ok: false as const, code: a.code, retryable: a.retryable, message: a.message });

  // ---- workspace: versioned, each revision claimed atomically (FAIL_IF_EXISTS)
  async function loadWorkspace(): Promise<Workspace> {
    const head = rec(await d.store.get('ws:head'));
    let n = typeof head.revision === 'number' ? head.revision : 0;
    // The head pointer is written after the revision; follow any newer claimed revision.
    for (let i = 0; i < 5 && (await d.store.get(`ws:rev:${n + 1}`)) !== undefined; i++) n++;
    if (n === 0) return { revision: 0, scenario: fixture, linkedIssueKey: null, updatedAt: null, updatedBy: null, source: 'bundled synthetic fixture (demo-scenario.v1.json)' };
    const w = rec(await d.store.get(`ws:rev:${n}`));
    return {
      revision: n,
      scenario: w.scenario as solver.ScenarioFile,
      linkedIssueKey: typeof w.linkedIssueKey === 'string' ? w.linkedIssueKey : null,
      updatedAt: typeof w.updatedAt === 'string' ? w.updatedAt : null,
      updatedBy: typeof w.updatedBy === 'string' ? w.updatedBy : null,
      source: `workspace revision ${n}`,
    };
  }

  async function writeWorkspace(expected: unknown, caller: Caller, change: { scenario?: solver.ScenarioFile; linkedIssueKey?: string | null }) {
    const cur = await loadWorkspace();
    if (expected !== cur.revision) {
      return { ok: false as const, code: 'STALE_WORKSPACE', message: `The workspace is at revision ${cur.revision}, but this change was made against revision ${String(expected)}. Reload and try again.`, revision: cur.revision };
    }
    const next = cur.revision + 1;
    const value = {
      scenario: change.scenario ?? cur.scenario,
      linkedIssueKey: change.linkedIssueKey !== undefined ? change.linkedIssueKey : cur.linkedIssueKey,
      updatedAt: d.now().toISOString(),
      updatedBy: caller.accountId,
    };
    if (!(await d.store.create(`ws:rev:${next}`, value))) {
      return { ok: false as const, code: 'CONCURRENT_UPDATE', message: 'Someone else changed the workspace at the same moment. Reload and try again.', revision: cur.revision };
    }
    await d.store.set('ws:head', { revision: next });
    return { ok: true as const, revision: next };
  }

  /**
   * The authoritative scenario: the workspace scenario, with the change request taken
   * from the linked Jira issue's due date (read live, as the current user) when linked.
   */
  async function effective(read: Reader, preview?: IssueRead) {
    const ws = await loadWorkspace();
    const editable = ws.scenario.exhibitions.find((e) => e.editable) ?? null;
    let issue: IssueRead | null = null;
    let scenario: solver.ScenarioFile = ws.scenario;
    let mapping: string;
    let change: solver.ChangeEvidence = { kind: 'none' };
    // `preview`: a caller-named item read as the caller (never stored), used instead of the link.
    const linkedRead = ws.linkedIssueKey ? await read(ws.linkedIssueKey) : null;
    if ((preview || ws.linkedIssueKey) && editable) {
      issue = preview ?? linkedRead!;
      if (issue.ok) {
        change = { kind: 'jira', issueKey: issue.issue.key, dueDate: issue.issue.dueDate, issueUpdated: issue.issue.updated };
        if (issue.issue.dueDate) {
          const days = dayNum(issue.issue.dueDate) - dayNum(editable.start) + 1;
          scenario = {
            ...ws.scenario,
            changeRequest: { id: `JIRA-${issue.issue.key}`, exhibitionId: editable.id, baseRevision: editable.revision, requestedDays: days, source: `Jira ${issue.issue.key} due date ${issue.issue.dueDate}` },
          };
          mapping = `Due date ${issue.issue.dueDate} = last display day of ${editable.id} (starts ${editable.start}) → ${days} days.`;
        } else {
          scenario = { ...ws.scenario, changeRequest: null };
          mapping = `${issue.issue.key} has no due date, so ${editable.id} keeps its planned ${editable.requestedDays} days.`;
        }
      } else mapping = `${issue.message} Proposals are disabled until it can be read.`;
    } else {
      mapping = ws.scenario.changeRequest ? `No Jira issue linked: using the synthetic change request ${ws.scenario.changeRequest.id}.` : 'No Jira issue linked and no change request.';
    }
    const parsed = solver.parseScenario(scenario);
    // No evidence (so nothing can be proposed) while linked Jira evidence is unreadable.
    const evidence = parsed.ok && editable && !(issue && !issue.ok) ? solver.buildEvidence(parsed.scenario, ws.revision, editable.id, change) : null;
    return { ws, editable, issue, scenario, parsed, mapping, evidence, link: linkView(ws.linkedIssueKey, linkedRead) };
  }

  // ---- proposal history: entries claimed atomically, so concurrent saves are ordered, never lost
  const seqKey = (ex: string, n: number) => `proposal-seq:${ex}:${n}`;
  async function latestProposal(ex: string): Promise<{ seq: number; key: string | null }> {
    const head = rec(await d.store.get(`proposal-head:${ex}`));
    let n = typeof head.seq === 'number' ? head.seq : 0;
    // The head is a last-write-wins hint written after each claim; follow any newer claimed entry.
    for (let i = 0; i < 50 && (await d.store.get(seqKey(ex, n + 1))) !== undefined; i++) n++;
    if (n > 0) {
      const entry = rec(await d.store.get(seqKey(ex, n)));
      return { seq: n, key: typeof entry.key === 'string' ? entry.key : null };
    }
    // Stage 2A records (single last-write-wins pointer), read-only compatibility.
    const legacy = rec(await d.store.get(`proposal-latest:${ex}`));
    return { seq: 0, key: typeof legacy.key === 'string' ? legacy.key : null };
  }

  /** The only proposal fields returned when the caller cannot see the work item it was based on. */
  function redactedRecord(r: Record<string, unknown>) {
    return {
      key: String(r.key ?? ''),
      exhibitionId: String(r.exhibitionId ?? ''),
      planId: null,
      decisions: [],
      evidence: null,
      issue: null,
      verifiedResolution: null,
      referenceResolution: null,
      explanation: [],
      proposedBy: null,
      proposedAt: typeof r.proposedAt === 'string' ? r.proposedAt : null,
      lifecycle: r.lifecycle ?? null,
      redacted: true as const,
    };
  }

  return {
    async getIssue(payload: unknown) {
      return readIssue(rec(payload).issueKey);
    },

    /** The linked key is disclosed only after re-checking, as the caller, that they can read it. */
    async getWorkspace() {
      const ws = await loadWorkspace();
      const link = ws.linkedIssueKey ? linkView(ws.linkedIssueKey, await reader()(ws.linkedIssueKey)) : linkView(null, null);
      const manage = await canManage();
      return {
        revision: ws.revision,
        scenario: ws.scenario,
        linkedIssueKey: link.state === 'VISIBLE' ? link.issueKey : null,
        link,
        source: ws.source,
        /** UI hint only; every change is re-checked on the server. */
        canManage: manage.allowed,
        manageRule: MANAGE_RULE,
      };
    },

    /** Link (or unlink with null) the Jira issue that carries the exhibition commitment. */
    async linkIssue(payload: unknown, caller: Caller) {
      const auth = await canManage();
      if (!auth.allowed) return denied(auth);
      const p = rec(payload);
      let key: string | null = null;
      if (p.issueKey !== null) {
        const r = await readIssue(p.issueKey);
        if (!r.ok) return { ok: false as const, code: 'ISSUE_UNREADABLE', message: r.message };
        key = r.issue.key;
      }
      return writeWorkspace(p.expectedRevision, caller, { linkedIssueKey: key });
    },

    /** Replace the synthetic scenario (validated server-side) — lets judges change inputs. */
    async updateScenario(payload: unknown, caller: Caller) {
      const auth = await canManage();
      if (!auth.allowed) return denied(auth);
      const p = rec(payload);
      if (JSON.stringify(p.scenario ?? null).length > MAX_SCENARIO_BYTES) throw new InputError('Scenario too large.');
      const parsed = solver.parseScenario(p.scenario);
      if (!parsed.ok) return { ok: false as const, code: 'INVALID_SCENARIO', message: 'The scenario was not accepted.', issues: parsed.issues };
      return writeWorkspace(p.expectedRevision, caller, { scenario: p.scenario as solver.ScenarioFile });
    },

    async resetScenario(payload: unknown, caller: Caller) {
      const auth = await canManage();
      if (!auth.allowed) return denied(auth);
      return writeWorkspace(rec(payload).expectedRevision, caller, { scenario: fixture });
    },

    /**
     * Re-reads Jira, rebuilds the authoritative scenario and runs the solver.
     * `previewIssueKey` (Rovo action only): analyse with that item's due date instead of the
     * linked one. It is read as the caller, never stored, and an invalid or unreadable key
     * yields the failure in `issue` with `evidence: null`, never a silent fallback.
     */
    async analyze(opts?: { previewIssueKey?: string }) {
      const read = reader();
      const preview = opts?.previewIssueKey !== undefined ? await readIssue(opts.previewIssueKey, true) : undefined;
      const e = await effective(read, preview);
      const base = {
        workspace: { revision: e.ws.revision, source: e.ws.source },
        link: e.link,
        scenario: e.scenario,
        issue: e.issue,
        mapping: e.mapping,
        evidence: e.evidence,
        accountingPeriod: e.ws.scenario.accountingPeriod ?? null,
        analyzedAt: d.now().toISOString(),
      };
      // Jira evidence named by the link (or the caller) cannot be read: stop. The workspace's
      // synthetic change request is NOT analysed in its place, so nothing synthetic can be read
      // as the answer for the linked work item.
      if (e.issue && !e.issue.ok) {
        return {
          ...base,
          scenario: { ...e.ws.scenario, changeRequest: null },
          ok: false as const,
          code: 'EVIDENCE_UNAVAILABLE' as const,
          retryable: e.issue.retryable,
          message: `${e.issue.message} No analysis is shown until it can be read; AFTERLIGHT does not substitute synthetic data.`,
          issues: [] as readonly solver.ScenarioIssue[],
        };
      }
      if (!e.parsed.ok) return { ...base, ok: false as const, code: 'INVALID_SCENARIO' as const, retryable: false, message: 'The scenario was not accepted.', issues: e.parsed.issues };
      const lim = e.parsed.scenario.limits;
      // Server-side caps regardless of scenario content (Forge UI invocations time out at 25 s).
      const result = solver.solve(e.parsed.scenario, { maxNodes: Math.min(lim.maxNodes, 1_000_000), timeLimitMs: Math.min(lim.timeLimitMs, 5_000), topK: Math.min(lim.topK, 25) });
      return { ...base, ok: true as const, result };
    },

    /**
     * Propose a plan for conservator review. Only `decisions` and the evidence the
     * client analysed (`expectedEvidence`) are read from the payload; everything else
     * is recomputed. Duplicate submissions of the same plan on the same evidence
     * return the existing record instead of creating a second one.
     */
    async proposePlan(payload: unknown, caller: Caller) {
      const p = rec(payload);
      const decisions = p.decisions;
      if (JSON.stringify(decisions ?? null).length > 50_000) throw new InputError('Proposal too large.');
      const e = await effective(reader());
      if (e.issue && !e.issue.ok) return { ok: false as const, code: 'EVIDENCE_UNAVAILABLE', retryable: e.issue.retryable, message: `${e.issue.message} Nothing was saved.` };
      if (!e.parsed.ok || !e.evidence || !e.editable) return { ok: false as const, code: 'INVALID_SCENARIO', message: 'The current scenario is not valid; nothing was saved.' };
      if (!solver.isProposalEvidence(p.expectedEvidence)) {
        return { ok: false as const, code: 'MISSING_EVIDENCE', message: 'The request did not state which evidence the plan was generated from. Re-run the analysis; nothing was saved.' };
      }
      const changes = solver.evidenceChanges(p.expectedEvidence, e.evidence);
      if (changes.length > 0) {
        return { ok: false as const, code: 'STALE_EVIDENCE', message: 'The evidence changed since this plan was generated. Re-run the analysis and review the new result.', changes };
      }
      const check = solver.verifyPlanForProposal(e.parsed.scenario, decisions);
      if (!check.ok) return { ok: false as const, code: 'VERIFICATION_FAILED', message: 'The plan did not pass server-side verification; nothing was saved.', reasons: check.reasons, issues: check.issues };

      const ex = e.editable.id;
      const latest = await latestProposal(ex);
      // Optimistic concurrency: the client states the proposal sequence it last saw.
      if (p.expectedProposalSeq !== undefined && p.expectedProposalSeq !== latest.seq) {
        return { ok: false as const, code: 'PROPOSAL_CONFLICT', message: 'Another proposal for this exhibition was saved after you loaded the page. Reload to see it before proposing.', seq: latest.seq };
      }
      const planId = check.evaluation.plan.id;
      const key = `proposal:${ex}:${solver.proposalIdentity(planId, e.evidence)}`;
      const record: ProposalRecord = {
        key,
        exhibitionId: ex,
        planId,
        decisions: check.evaluation.plan.decisions,
        evidence: e.evidence,
        issue: e.issue && e.issue.ok ? e.issue.issue : null,
        verifiedResolution: check.evaluation.resolution,
        referenceResolution: check.reference.resolution,
        explanation: check.evaluation.explanation,
        proposedBy: caller.accountId,
        proposedAt: d.now().toISOString(),
        lifecycle: { proposal: 'PROPOSED', verification: 'VERIFIED_AT_SAVE', review: 'NOT_REVIEWED', authorization: 'NOT_AUTHORIZED' },
      };
      // 1. Content-addressed record: the same plan on the same decision-relevant evidence is stored once.
      const created = await d.store.create(key, record);
      const stored = created ? record : ((await d.store.get(key)) as ProposalRecord);
      // Already the latest proposal → nothing to order.
      if (!created && latest.key === key) return { ok: true as const, duplicate: true, seq: latest.seq, record: stored };
      // 2. Claim the next history entry atomically. Two concurrent saves cannot both claim it:
      //    the loser gets PROPOSAL_CONFLICT (its record, if new, stays addressable and is reused on retry).
      const next = latest.seq + 1;
      const entry: ProposalSeqEntry = { seq: next, key, proposedAt: record.proposedAt };
      if (!(await d.store.create(seqKey(ex, next), entry))) {
        return { ok: false as const, code: 'PROPOSAL_CONFLICT', message: 'Another proposal was saved at the same moment. Reload and try again.', seq: latest.seq };
      }
      // 3. Last-write-wins hint only; readers follow newer claimed entries regardless.
      await d.store.set(`proposal-head:${ex}`, { seq: next });
      return { ok: true as const, duplicate: !created, seq: next, record: stored };
    },

    /**
     * Loads the latest proposal and re-checks it, as the caller, against freshly rebuilt evidence.
     * Cached Jira details are returned only if the caller can read BOTH the work item the proposal
     * was based on and the workspace's current link; otherwise the record is redacted.
     */
    async loadProposal(payload: unknown) {
      const exhibitionId = String(rec(payload).exhibitionId ?? '');
      if (!SAFE_ID.test(exhibitionId)) throw new InputError('Invalid exhibition id.');
      const latest = await latestProposal(exhibitionId);
      if (!latest.key) return { found: false as const, seq: latest.seq };
      const raw = rec(await d.store.get(latest.key));
      if (Object.keys(raw).length === 0) return { found: false as const, seq: latest.seq };
      const checkedAt = d.now().toISOString();
      const read = reader();

      // Which Jira work item did this proposal depend on? (from the evidence, else the cached issue)
      const ev = rec(raw.evidence);
      const change = rec(ev.change);
      const basedOn = change.kind === 'jira' && typeof change.issueKey === 'string' ? change.issueKey : typeof rec(raw.issue).key === 'string' ? String(rec(raw.issue).key) : null;
      if (basedOn) {
        const r = await read(basedOn);
        if (!r.ok) {
          const state = r.retryable ? ('UNAVAILABLE' as const) : ('RESTRICTED' as const);
          return { found: true as const, seq: latest.seq, record: redactedRecord(raw), state, changes: [r.message.replace('The linked Jira work item', 'The Jira work item this proposal was based on')], checkedAt };
        }
      }
      const e = await effective(read);
      if (e.issue && !e.issue.ok) {
        const state = e.issue.retryable ? ('UNAVAILABLE' as const) : ('RESTRICTED' as const);
        return { found: true as const, seq: latest.seq, record: redactedRecord(raw), state, changes: [e.issue.message], checkedAt };
      }
      const record = raw as unknown as ProposalRecord;
      if (!Array.isArray(raw.decisions)) return { found: true as const, seq: latest.seq, record, state: 'UNVERIFIABLE' as const, changes: ['The saved proposal is incomplete.'], checkedAt };
      if (!e.parsed.ok || !e.evidence) return { found: true as const, seq: latest.seq, record, state: 'UNVERIFIABLE' as const, changes: ['The current scenario is not valid.'], checkedAt };
      const changes = solver.evidenceChanges(raw.evidence, e.evidence);
      if (changes.length > 0) return { found: true as const, seq: latest.seq, record, state: 'STALE' as const, changes, checkedAt };
      const check = solver.verifyPlanForProposal(e.parsed.scenario, record.decisions);
      return check.ok
        ? { found: true as const, seq: latest.seq, record, state: 'CURRENT' as const, changes: [], checkedAt }
        : { found: true as const, seq: latest.seq, record, state: 'FAILED' as const, changes: check.reasons, checkedAt };
    },
  };
}
