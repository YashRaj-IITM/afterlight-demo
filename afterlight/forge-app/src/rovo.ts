/**
 * Rovo action adapter: `analyze-exhibition-change` (read-only, actionVerb GET).
 *
 * It calls the SAME `createHandlers().analyze()` the Custom UI uses, so the Jira read is
 * made as the invoking user (asUser) with the same redaction rules. This file only:
 *  - validates the LLM-extracted input (untrusted; never used for authorization),
 *  - refuses to answer from synthetic data when live Jira evidence cannot be read,
 *  - reduces the solver result to a compact, readable summary (Rovo responses must stay < 1 MB):
 *    artwork and exhibition names beside record ids, strategies in plain words (the same shared
 *    helpers as the UI), live Jira evidence and synthetic museum records kept explicitly apart.
 * It writes nothing. Proposing a plan stays in the AFTERLIGHT app.
 */
import type { solver } from './vendor/engine/index.js';
import type { createHandlers, IssueEvidence, IssueRead } from './handlers';
import {
  curatedStrategies, exhibitionName, focusObjectOf, humanize, objectTitle, optionFacts, roleSwap, STRATEGY_LABEL, strategyHeadline, strategyOf, tightestWork, totals,
  type Eval,
} from './presentation';

type Handlers = ReturnType<typeof createHandlers>;

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,254}-[1-9][0-9]{0,9}$/;
const MAX_VIOLATIONS = 10;

export const NOTICES = [
  'Decision support only. Figures are calculated lux-hour totals against configured allowances: planning budgets, not predictions of physical damage. AFTERLIGHT does not make or authorize decisions.',
  'Conservator review happens outside AFTERLIGHT. Plans can be proposed for review only in the AFTERLIGHT app.',
  'Museum records in this workspace (artworks, allowances, exposure history, loans) are SYNTHETIC demonstration data; artwork names are illustrative.',
] as const;

export type AnalyzeFailureCode = 'INVALID_INPUT' | 'RESTRICTED' | 'AUTH_REQUIRED' | 'UNAVAILABLE' | 'NO_EDITABLE_EXHIBITION' | 'INVALID_SCENARIO';

export interface AnalyzeFailure {
  readonly ok: false;
  readonly code: AnalyzeFailureCode;
  readonly retryable: boolean;
  readonly message: string;
  /** Always false: no analysis is returned in place of unreadable evidence. */
  readonly analysisPerformed: false;
  readonly notices: readonly string[];
}

interface Issue { readonly code: string; readonly artwork: string | null; readonly objectId: string | null; readonly exhibitions: readonly string[]; readonly excessLuxHours: number | null; readonly description: string }
interface Exposure {
  readonly artwork: string;
  readonly objectId: string;
  readonly allowanceLuxHours: number | null;
  readonly historicalLuxHours: { readonly lower: number; readonly upper: number | null };
  readonly committedLuxHours: number;
  readonly proposedLuxHours: number;
  /** Upper history bound + commitments + proposal; null = cannot be determined (missing history is never zero). */
  readonly totalLuxHours: number | null;
  /** Conservative remaining allowance; negative = over; null = cannot be determined. */
  readonly remainingLuxHours: number | null;
}
interface Strategy {
  readonly rank: number;
  readonly strategy: string;
  readonly summary: string;
  readonly keeps: string;
  readonly costs: string;
}

export interface AnalyzeSuccess {
  readonly ok: true;
  /** One deterministic sentence or two, composed from the fields below. */
  readonly summary: string;
  readonly evidence: {
    /** LIVE_JIRA = read from Jira just now as the invoking user. SYNTHETIC = demonstration change request. */
    readonly kind: 'LIVE_JIRA' | 'SYNTHETIC' | 'NONE';
    readonly source: 'requested-work-item' | 'linked-work-item' | 'synthetic-change-request' | 'no-change-request';
    readonly label: string;
    readonly issueKey: string | null;
    readonly dueDate: string | null;
    readonly retrievedLiveAsUser: boolean;
    readonly mapping: string;
    readonly workspaceRevision: number;
  };
  readonly museumRecords: 'SYNTHETIC';
  readonly exhibition: { readonly name: string; readonly id: string; readonly start: string; readonly plannedDays: number; readonly requestedDays: number | null };
  readonly asRequested: {
    readonly outcome: 'EXCEEDS_ALLOWANCE' | 'BREAKS_RULE' | 'INSUFFICIENT_EVIDENCE' | 'WITHIN_ALLOWANCE';
    readonly resolution: solver.PlanResolution;
    readonly conflicts: readonly Issue[];
    readonly missingEvidence: readonly Issue[];
    readonly exposure: readonly Exposure[];
  } | null;
  readonly search: {
    readonly complete: boolean;
    readonly statement: string;
    readonly candidatesSearched: number;
    readonly feasible: number;
    readonly insufficientEvidence: number;
    readonly rejected: number;
    readonly returnedPlans: number;
    readonly independentlyVerified: { readonly checked: number; readonly agreed: number; readonly disagreements: number };
    readonly explanation: string;
  };
  readonly recommendation: (Strategy & {
    readonly effect: readonly Exposure[];
    readonly tightestDisplayedWork: { readonly artwork: string; readonly remainingLuxHours: number } | null;
    /** Internal plan identifier, for traceability only; not for normal answers. */
    readonly reference: { readonly planId: string };
  }) | null;
  readonly otherStrategies: readonly Strategy[];
  readonly notices: readonly string[];
}

export const fail = (code: AnalyzeFailureCode, message: string, retryable = false): AnalyzeFailure => ({ ok: false, code, retryable, message, analysisPerformed: false, notices: NOTICES });
const n = (x: number) => (x === 0 ? 0 : x).toLocaleString('en-US');

/**
 * Reads the optional `issueKey` input. The LLM extracts it, so it is only a request: it is
 * format-checked here and then read as the invoking user, exactly like a key typed in the UI.
 */
export function parseAnalyzeInput(payload: unknown): { ok: true; issueKey: string | undefined } | { ok: false; message: string } {
  const p = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const raw = p.issueKey;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) return { ok: true, issueKey: undefined };
  if (typeof raw !== 'string') return { ok: false, message: 'issueKey must be a Jira work item key such as KAN-1.' };
  const key = raw.trim().toUpperCase();
  if (!ISSUE_KEY.test(key)) return { ok: false, message: 'issueKey must be a Jira work item key such as KAN-1.' };
  return { ok: true, issueKey: key };
}

export function accessFailure(r: Extract<IssueRead, { ok: false }>): AnalyzeFailure {
  const code: AnalyzeFailureCode = r.access === 'INVALID_KEY' ? 'INVALID_INPUT' : r.access;
  return fail(code, `${r.message} No analysis was produced, and AFTERLIGHT did not substitute synthetic data.`, r.retryable);
}

export type EvidenceBlock = AnalyzeSuccess['evidence'];
type AnalysisOk = Extract<Awaited<ReturnType<Handlers['analyze']>>, { ok: true }>;

/**
 * The evidence gate shared by every AFTERLIGHT Rovo action. Reads Jira AS THE INVOKING USER
 * (through the same analyze() the app uses) and refuses, with no analysis and no synthetic
 * substitute, whenever the requested or linked work item cannot be read.
 */
export async function readAuthoritative(handlers: Handlers, issueKey: string | undefined): Promise<
  | { ok: false; failure: AnalyzeFailure }
  | { ok: true; a: AnalysisOk; sc: solver.ScenarioFile; editable: solver.Exhibition; issue: IssueEvidence | null; evidence: EvidenceBlock }
> {
  const a = await handlers.analyze(issueKey !== undefined ? { previewIssueKey: issueKey } : undefined);
  // Live evidence unreadable (restricted, deleted, unauthorized, Jira down): stop. Never answer from the synthetic baseline.
  if (a.issue && !a.issue.ok) return { ok: false, failure: accessFailure(a.issue) };
  // The workspace is linked to an item the caller cannot read (no preview requested): same rule.
  if (!issueKey && a.link.state !== 'NONE' && a.link.state !== 'VISIBLE') {
    return { ok: false, failure: fail(a.link.state, `${a.link.message} No analysis was produced, and AFTERLIGHT did not substitute synthetic data.`, a.link.retryable) };
  }
  const sc = a.scenario;
  const editable = sc.exhibitions.find((e) => e.editable);
  if (!editable) return { ok: false, failure: fail('NO_EDITABLE_EXHIBITION', 'The workspace has no exhibition marked editable, so there is no change to analyse.') };
  if (!a.ok) return { ok: false, failure: fail('INVALID_SCENARIO', `The workspace scenario was not accepted (${a.issues.length} issue(s)); open AFTERLIGHT to review it.`) };
  const issue = a.issue && a.issue.ok ? a.issue.issue : null;
  const source = issueKey ? 'requested-work-item' : issue ? 'linked-work-item' : sc.changeRequest ? 'synthetic-change-request' : 'no-change-request';
  const kind = issue ? 'LIVE_JIRA' : sc.changeRequest ? 'SYNTHETIC' : 'NONE';
  const label = issue
    ? `Live Jira work item ${issue.key}, read just now as you${issue.dueDate ? `; due ${issue.dueDate}` : '; no due date'}`
    : sc.changeRequest ? 'Synthetic demonstration change request (no Jira work item involved)' : 'No change request';
  const evidence: EvidenceBlock = {
    kind,
    source,
    label,
    issueKey: issue?.key ?? null,
    dueDate: issue?.dueDate ?? null,
    retrievedLiveAsUser: issue !== null,
    mapping: humanize(a.mapping, sc),
    workspaceRevision: a.workspace.revision,
  };
  return { ok: true, a, sc, editable, issue, evidence };
}

export async function analyzeExhibitionChange(handlers: Handlers, payload: unknown): Promise<AnalyzeFailure | AnalyzeSuccess> {
  const input = parseAnalyzeInput(payload);
  if (!input.ok) return fail('INVALID_INPUT', input.message);
  const g = await readAuthoritative(handlers, input.issueKey);
  if (!g.ok) return g.failure;
  const { a, sc, editable, issue, evidence } = g;
  const r = a.result;
  const exName = exhibitionName(editable.id, sc);
  const asReq = r.asRequested;
  const focus = focusObjectOf(asReq);
  const used = new Set(asReq?.exposure.map((x) => x.objectId) ?? []);

  const issueOf = (v: solver.ConstraintViolation): Issue => ({
    code: v.code,
    artwork: v.objectId ? objectTitle(v.objectId, sc) : null,
    objectId: v.objectId ?? null,
    exhibitions: v.exhibitionIds.map((id) => exhibitionName(id, sc)),
    excessLuxHours: v.excessLuxHours ?? null,
    description: humanize(v.message, sc),
  });
  const exposureOf = (x: solver.ObjectExposure): Exposure => {
    const t = totals(x);
    return {
      artwork: objectTitle(x.objectId, sc),
      objectId: x.objectId,
      allowanceLuxHours: x.allowanceLuxHours,
      historicalLuxHours: x.historicalLuxHours,
      committedLuxHours: x.committedLuxHours,
      proposedLuxHours: x.proposedLuxHours,
      totalLuxHours: t.total,
      remainingLuxHours: x.headroomLuxHours,
    };
  };
  const strategyOfPlan = (alt: Eval, rank: number): Strategy => {
    const st = strategyOf(alt, sc);
    const f = optionFacts(alt, st, asReq, sc, focus);
    return { rank, strategy: STRATEGY_LABEL[st], summary: strategyHeadline(alt, sc), keeps: f.keeps, costs: f.costs };
  };

  const conflicts = (asReq?.violations ?? []).filter((v) => v.severity === 'blocking').slice(0, MAX_VIOLATIONS).map(issueOf);
  const missing = (asReq?.violations ?? []).filter((v) => v.severity === 'indeterminate').slice(0, MAX_VIOLATIONS).map(issueOf);
  const outcome = !asReq ? 'WITHIN_ALLOWANCE'
    : asReq.resolution === 'REJECTED' ? (conflicts.some((c) => c.code === 'ALLOWANCE_EXCEEDED') ? 'EXCEEDS_ALLOWANCE' : 'BREAKS_RULE')
    : asReq.resolution === 'INDETERMINATE' ? 'INSUFFICIENT_EVIDENCE' : 'WITHIN_ALLOWANCE';

  const best = r.alternatives[0] ?? null;
  const picks = curatedStrategies(r.alternatives, sc);
  const swap = best ? roleSwap(best, asReq, focus) : null;
  const effectIds = [...new Set([...(focus ? [focus] : []), ...(swap?.after ?? [])])];
  const tw = best ? tightestWork(best) : null;
  const recommendation = best
    ? {
        ...strategyOfPlan(best, 1),
        effect: effectIds.map((id) => best.exposure.find((x) => x.objectId === id)).filter((x): x is solver.ObjectExposure => !!x).map(exposureOf),
        tightestDisplayedWork: tw ? { artwork: objectTitle(tw.id, sc), remainingLuxHours: tw.headroom } : null,
        reference: { planId: best.plan.id },
      }
    : null;

  const feasible = r.counts.allResolved + r.counts.changeOnly;
  const ic = r.independentCheck;
  const verifiedIsReturnedPlusRequested = ic.checked === r.alternatives.length + (asReq ? 1 : 0);
  const explanation =
    `${n(r.searchSpaceSize)} candidate plans searched${r.complete ? ' (complete)' : ' (stopped early; better plans may exist)'}; ` +
    `${n(feasible)} feasible, ${n(r.counts.indeterminate)} cannot be judged because evidence is incomplete, ${n(r.counts.rejected)} rejected. ` +
    `${r.alternatives.length} best-ranked feasible plans returned. ` +
    `${ic.agreed} of ${ic.checked} plans independently verified${verifiedIsReturnedPlusRequested ? ' (the returned plans plus the requested plan)' : ''}.`;

  const focusRow = focus ? asReq?.exposure.find((x) => x.objectId === focus) : undefined;
  const focusT = focusRow ? totals(focusRow) : null;
  const src = issue ? `live Jira ${issue.key}` : sc.changeRequest ? 'synthetic change request' : 'no change request';
  const days = sc.changeRequest?.requestedDays ?? editable.requestedDays;
  let summary =
    outcome === 'EXCEEDS_ALLOWANCE' && focus && focusT
      ? `Running ${exName} for ${days} days (${src}) would take ${objectTitle(focus, sc)} to ${focusT.total === null ? 'an undetermined total' : `${n(focusT.total)} lx·h`} against its ${n(focusT.allowance ?? 0)} lx·h allowance, ${n(focusT.excess)} lx·h over.`
      : outcome === 'BREAKS_RULE' ? `Running ${exName} for ${days} days (${src}) breaks a configured rule: ${conflicts[0]?.description ?? 'see conflicts'}.`
      : outcome === 'INSUFFICIENT_EVIDENCE' ? `Running ${exName} for ${days} days (${src}) cannot be judged: exposure evidence is missing or uncertain and is not assumed to be zero.`
      : `Running ${exName} for ${days} days (${src}) stays within every configured allowance.`;
  if (recommendation && outcome !== 'WITHIN_ALLOWANCE') summary += ` Recommended recovery (rank 1 of ${r.alternatives.length}): ${recommendation.summary} — ${recommendation.strategy.toLowerCase()}.`;
  if (outcome !== 'WITHIN_ALLOWANCE' && !recommendation) summary += ' No feasible recovery plan was found in the search.';

  return {
    ok: true,
    summary,
    evidence,
    museumRecords: 'SYNTHETIC',
    exhibition: { name: exName, id: editable.id, start: editable.start, plannedDays: editable.requestedDays, requestedDays: sc.changeRequest?.requestedDays ?? null },
    asRequested: asReq
      ? { outcome, resolution: asReq.resolution, conflicts, missingEvidence: missing, exposure: asReq.exposure.filter((x) => used.has(x.objectId)).map(exposureOf) }
      : null,
    search: {
      complete: r.complete,
      statement: r.statement,
      candidatesSearched: r.searchSpaceSize,
      feasible,
      insufficientEvidence: r.counts.indeterminate,
      rejected: r.counts.rejected,
      returnedPlans: r.alternatives.length,
      independentlyVerified: { checked: ic.checked, agreed: ic.agreed, disagreements: ic.disagreements.length },
      explanation,
    },
    recommendation,
    otherStrategies: picks.filter((p) => p.rank !== 1).map((p) => strategyOfPlan(p.alt, p.rank)),
    notices: NOTICES,
  };
}
