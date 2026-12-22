/**
 * Proposal verification and evidence snapshots (audit P0-2).
 *
 * A saved proposal records WHICH evidence it was verified against. Before it is
 * shown as current or confirmed, the server rebuilds the evidence from
 * authoritative sources and compares; any difference makes the proposal STALE
 * and it must be re-verified. Nothing here approves a conservation decision:
 * the lifecycle keeps proposed / verified / reviewed / authorized separate, and
 * this release implements only the first two.
 */
import type { DecisionIssue, PlanEvaluation } from './model.js';
import { evaluatePlan } from './plan.js';
import { referenceVerifyPlan, type ReferenceVerdict } from './reference.js';
import type { NormalizedScenario } from './scenario.js';
import { validateDecisions } from './decisions.js';

/** Deterministic JSON with sorted object keys (for digests and comparisons). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/**
 * FNV-1a 64-bit digest of canonical JSON. Used to detect that evidence CHANGED;
 * it is not a security control (storage integrity is provided by Forge).
 */
export function digest(v: unknown): string {
  let h = 0xcbf29ce484222325n;
  const s = canonicalJson(v);
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

export type ChangeEvidence =
  | {
      readonly kind: 'jira';
      readonly issueKey: string;
      readonly dueDate: string | null;
      /** Informational only: Jira bumps it for comments, summary edits etc. Never compared. */
      readonly issueUpdated: string | null;
    }
  | { readonly kind: 'none' };

/**
 * Descriptive fields that cannot change any constraint, exposure total or ranking.
 * Editing only these does not invalidate a verified proposal.
 */
const DESCRIPTIVE_KEYS = new Set(['label', 'title', 'name', 'reason', 'note', 'source']);

/** Scenario sections whose content can change a verification result, compared item by item (by id). */
export const EVIDENCE_SECTIONS = {
  asOf: 'Evaluation date (asOf)',
  accountingPeriod: 'Accounting period',
  policies: 'Exposure policies',
  objects: 'Objects',
  historicalExposure: 'Historical exposure records',
  loanRestrictions: 'Loan restrictions',
  availability: 'Availability',
  exhibitions: 'Exhibitions and roles',
  reservations: 'Reservations',
} as const;
export type EvidenceSection = keyof typeof EVIDENCE_SECTIONS;

function stripDescriptive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripDescriptive);
  if (v !== null && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!DESCRIPTIVE_KEYS.has(k)) o[k] = stripDescriptive(x);
    return o;
  }
  return v;
}

/** Section value: digest per item id for id-keyed lists, else one digest for the section. */
type SectionDigest = string | Readonly<Record<string, string>>;

function sectionDigest(v: unknown): SectionDigest {
  if (Array.isArray(v) && v.every((x) => x !== null && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string')) {
    const out: Record<string, string> = {};
    for (const x of v as { id: string }[]) out[x.id] = digest(stripDescriptive(x));
    return out;
  }
  return digest(stripDescriptive(v ?? null));
}

/**
 * Everything a proposal's verification depended on (evidence format 2).
 *
 * Compared (decision-relevant): the linked Jira issue identity and due date, the
 * requested duration, the editable exhibition's id and revision, the accounting
 * period, and every scenario section in EVIDENCE_SECTIONS with descriptive text
 * removed.
 * Recorded but NOT compared (informational): workspaceRevision, fullScenarioDigest,
 * change.issueUpdated, solver limits (verification does not search).
 */
export interface ProposalEvidence {
  readonly evidenceVersion: 2;
  readonly exhibitionId: string;
  readonly exhibitionRevision: number;
  readonly requestedDays: number;
  readonly accountingPeriodId: string;
  readonly change: ChangeEvidence;
  readonly sections: Readonly<Record<EvidenceSection, SectionDigest>>;
  /** Digest of all compared fields; equal digests ⇔ no decision-relevant change. */
  readonly decisionDigest: string;
  readonly workspaceRevision: number;
  readonly fullScenarioDigest: string;
}

/** The decision-relevant part of the evidence (what decisionDigest covers). */
function compared(e: Omit<ProposalEvidence, 'decisionDigest' | 'workspaceRevision' | 'fullScenarioDigest'>) {
  const change = e.change.kind === 'jira' ? { kind: 'jira', issueKey: e.change.issueKey, dueDate: e.change.dueDate } : { kind: 'none' };
  return { v: e.evidenceVersion, ex: e.exhibitionId, rev: e.exhibitionRevision, days: e.requestedDays, ap: e.accountingPeriodId, change, sections: e.sections };
}

export function buildEvidence(s: NormalizedScenario, workspaceRevision: number, exhibitionId: string, change: ChangeEvidence): ProposalEvidence {
  const ex = s.editable.find((e) => e.src.id === exhibitionId);
  const f = s.file as unknown as Record<string, unknown>;
  const sections = Object.fromEntries((Object.keys(EVIDENCE_SECTIONS) as EvidenceSection[]).map((k) => [k, sectionDigest(f[k])])) as Record<EvidenceSection, SectionDigest>;
  const base = {
    evidenceVersion: 2 as const,
    exhibitionId,
    exhibitionRevision: ex?.src.revision ?? -1,
    requestedDays: ex?.requestedDays ?? -1,
    accountingPeriodId: s.file.accountingPeriod.id,
    change,
    sections,
  };
  return { ...base, decisionDigest: digest(compared(base)), workspaceRevision, fullScenarioDigest: digest(s.file) };
}

/** Structural check for evidence read from storage or sent by a client (untrusted). */
export function isProposalEvidence(x: unknown): x is ProposalEvidence {
  if (x === null || typeof x !== 'object') return false;
  const e = x as Record<string, unknown>;
  const c = e.change as Record<string, unknown> | null | undefined;
  return (
    e.evidenceVersion === 2 &&
    typeof e.exhibitionId === 'string' &&
    typeof e.exhibitionRevision === 'number' &&
    typeof e.requestedDays === 'number' &&
    typeof e.accountingPeriodId === 'string' &&
    typeof e.decisionDigest === 'string' &&
    e.sections !== null && typeof e.sections === 'object' &&
    c !== null && typeof c === 'object' && (c.kind === 'none' || (c.kind === 'jira' && typeof c.issueKey === 'string'))
  );
}

/** Identity used to deduplicate proposals: the plan plus the decision-relevant evidence only. */
export function proposalIdentity(planId: string, e: ProposalEvidence): string {
  return digest({ planId, evidence: e.decisionDigest });
}

function sectionChanges(label: string, a: SectionDigest | undefined, b: SectionDigest | undefined): string[] {
  if (typeof a === 'string' || typeof b === 'string' || !a || !b) return a === b || canonicalJson(a) === canonicalJson(b) ? [] : [`${label} changed.`];
  const added = Object.keys(b).filter((k) => !(k in a));
  const removed = Object.keys(a).filter((k) => !(k in b));
  const changed = Object.keys(a).filter((k) => k in b && a[k] !== b[k]);
  const parts = [
    changed.length ? `${changed.sort().join(', ')} changed` : '',
    added.length ? `${added.sort().join(', ')} added` : '',
    removed.length ? `${removed.sort().join(', ')} removed` : '',
  ].filter(Boolean);
  return parts.length ? [`${label}: ${parts.join('; ')}.`] : [];
}

/**
 * Human-readable list of decision-relevant differences between the saved and the
 * current evidence (empty = verification still applies). Informational fields are ignored.
 * Malformed or older-format saved evidence is reported, never treated as unchanged.
 */
export function evidenceChanges(saved: unknown, current: ProposalEvidence): string[] {
  if (!isProposalEvidence(saved)) return ['The saved evidence is missing or in an older format, so this proposal must be re-verified.'];
  const out: string[] = [];
  const sc = saved.change;
  const cc = current.change;
  if (saved.exhibitionId !== current.exhibitionId) out.push(`Exhibition changed from ${saved.exhibitionId} to ${current.exhibitionId}.`);
  if (sc.kind !== cc.kind || (sc.kind === 'jira' && cc.kind === 'jira' && sc.issueKey !== cc.issueKey)) {
    out.push(`Linked Jira evidence changed from ${sc.kind === 'jira' ? sc.issueKey : 'none'} to ${cc.kind === 'jira' ? cc.issueKey : 'none'}.`);
  } else if (sc.kind === 'jira' && cc.kind === 'jira' && sc.dueDate !== cc.dueDate) {
    out.push(`Jira ${cc.issueKey} due date changed from ${sc.dueDate ?? 'not set'} to ${cc.dueDate ?? 'not set'}.`);
  }
  if (saved.requestedDays !== current.requestedDays) out.push(`Requested duration changed from ${saved.requestedDays} to ${current.requestedDays} days.`);
  if (saved.exhibitionRevision !== current.exhibitionRevision) out.push(`Exhibition ${current.exhibitionId} revision changed from ${saved.exhibitionRevision} to ${current.exhibitionRevision}.`);
  if (saved.accountingPeriodId !== current.accountingPeriodId) out.push(`Accounting period changed from ${saved.accountingPeriodId} to ${current.accountingPeriodId}.`);
  for (const k of Object.keys(EVIDENCE_SECTIONS) as EvidenceSection[]) {
    out.push(...sectionChanges(EVIDENCE_SECTIONS[k], (saved.sections as Record<string, SectionDigest>)[k], current.sections[k]));
  }
  // Defence in depth: digests differ but no field-level difference was found.
  if (out.length === 0 && saved.decisionDigest !== current.decisionDigest) out.push('Decision-relevant scenario data changed.');
  return out;
}

export type PlanCheck =
  | { readonly ok: true; readonly evaluation: PlanEvaluation; readonly reference: ReferenceVerdict }
  | { readonly ok: false; readonly reasons: readonly string[]; readonly issues: readonly DecisionIssue[]; readonly evaluation: PlanEvaluation | null; readonly reference: ReferenceVerdict | null };

/**
 * Server-side verification before a proposal is stored or confirmed:
 * validated decisions, a from-scratch evaluation that resolves every affected
 * exhibition, and agreement from the independent reference verifier.
 */
export function verifyPlanForProposal(s: NormalizedScenario, decisions: unknown): PlanCheck {
  const v = validateDecisions(s, decisions);
  if (!v.ok) return { ok: false, reasons: ['The decisions are not a valid plan for the current scenario.'], issues: v.issues, evaluation: null, reference: null };
  const evaluation = evaluatePlan(s, v.decisions);
  const reference = referenceVerifyPlan(s.file, v.decisions);
  const reasons: string[] = [];
  if (evaluation.resolution !== 'ALL_RESOLVED') reasons.push(`The plan is ${evaluation.resolution} under current data; only plans that resolve every affected exhibition can be proposed.`);
  if (!reference.valid || reference.resolution !== evaluation.resolution) {
    reasons.push(`Independent verification disagrees (reference: ${reference.valid ? reference.resolution : `invalid — ${reference.problems.join('; ')}`}).`);
  }
  return reasons.length > 0 ? { ok: false, reasons, issues: [], evaluation, reference } : { ok: true, evaluation, reference };
}
