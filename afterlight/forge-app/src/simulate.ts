/**
 * What-if simulation, shared by the Custom UI and the Rovo actions (one implementation, so the two
 * always give the same figures). Pure: no storage, no Jira, no clock. It never changes the stored
 * scenario, the Jira evidence or any proposal; it works on a COPY of the authoritative scenario.
 *
 * Two clearly separate levels of result:
 *  1. objectLimit — exact arithmetic for ONE artwork: recorded history + kept commitments + the
 *     hypothetical run, against its configured allowance, plus the boundary calculations
 *     (longest run at a lighting level, highest lighting level for a run). It ignores every other
 *     artwork and rule, so it is a mathematical limit, NOT a verified plan.
 *  2. exhibitionCheck — the full engine evaluation of the hypothetical plan across every artwork,
 *     exhibition, loan condition and rule, confirmed by the independent reference verifier. It runs
 *     only for inputs the domain model permits (the role's lighting levels, the exhibition's hours).
 *
 * All quantities use the engine's exact integer arithmetic (micro lux-hours).
 */
import { solver, exposure, toLuxHours, hasSupportedPrecision, type MicroLuxHours } from './vendor/engine/index.js';
import { exhibitionName, focusObjectOf, humanize, objectTitle } from './presentation';

type NScenario = solver.NormalizedScenario;
type NExhibition = NScenario['editable'][number];

export interface WhatIfInput {
  /** Length of the hypothetical run (days), starting on the exhibition's start date. */
  readonly days: number;
  /** Illumination for the simulated role (lux). */
  readonly lux: number;
  /** Daily display hours. Defaults to the exhibition's configured hours. */
  readonly hoursPerDay?: number;
  /** Keep the role's original artwork (default true). */
  readonly keepOriginal?: boolean;
  /** Artwork to show instead, when keepOriginal is false. Must be eligible for the role. */
  readonly artworkId?: string;
  /** Role to simulate. Defaults to the role holding the artwork that the as-requested plan puts at risk. */
  readonly roleId?: string;
}

export interface SimIssue {
  readonly code: string;
  readonly severity: 'blocking' | 'indeterminate';
  readonly artwork: string | null;
  readonly objectId: string | null;
  readonly exhibitions: readonly string[];
  readonly excessLuxHours: number | null;
  readonly description: string;
}

export interface Commitment {
  readonly reservationId: string | null;
  readonly exhibitionId: string;
  readonly exhibition: string;
  readonly status: string;
  readonly luxHours: number;
}

export type LimitStatus = 'WITHIN_ALLOWANCE' | 'AT_ALLOWANCE' | 'EXCEEDS_ALLOWANCE' | 'UNKNOWN';

export interface ObjectLimit {
  readonly scope: 'OBJECT_ONLY';
  readonly artwork: string;
  readonly objectId: string;
  readonly allowanceLuxHours: number | null;
  readonly historicalLuxHours: { readonly lower: number; readonly upper: number | null };
  /** Future exposure from commitments the plan cannot change (locked, approved, other exhibitions). */
  readonly committedLuxHours: number;
  readonly commitments: readonly Commitment[];
  /** days × lux × hours of the hypothetical run. */
  readonly runLuxHours: number;
  /** null = cannot be determined (missing history or allowance is never treated as zero). */
  readonly totalLuxHours: number | null;
  /** allowance − total; negative = over; null = unknown. */
  readonly remainingLuxHours: number | null;
  readonly status: LimitStatus;
  /** Rules for this artwork that the input breaks, judged on the artwork alone. */
  readonly ruleNotes: readonly string[];
  readonly lightingRange: { readonly minLux: number; readonly maxLux: number | null; readonly source: string | null };
  readonly maxRunDays: number | null;
  readonly boundaries: {
    /** Longest run at the input's lux and hours that keeps this artwork within its allowance (ignores maxRunDays). */
    readonly maxDaysAtLux: number | null;
    /** Highest lux (to 0.001 lx, rounded DOWN, never up) for the input's days and hours that keeps this artwork within its allowance alone. */
    readonly maxLuxByAllowance: number | null;
    /** maxLuxByAllowance, further capped by the artwork's lighting rules (policy maximum or lender cap). */
    readonly maxLuxForDays: number | null;
    /** What sets maxLuxForDays: the allowance, or a named rule such as a loan restriction. */
    readonly maxLuxLimitedBy: string | null;
    /** True when maxLuxForDays is below the artwork's minimum lighting level. */
    readonly belowMinimumLighting: boolean;
    readonly note: string | null;
  };
}

export type ExhibitionCheck =
  | {
      readonly performed: true;
      readonly resolution: solver.PlanResolution;
      /** ALL_RESOLVED and the independent reference verifier agrees. */
      readonly verifiedFeasible: boolean;
      readonly referenceAgrees: boolean;
      readonly conflicts: readonly SimIssue[];
      readonly missingEvidence: readonly SimIssue[];
      readonly exposure: readonly solver.ObjectExposure[];
      readonly preservedCommitments: readonly { readonly exhibition: string; readonly artwork: string; readonly status: string }[];
      readonly decisions: readonly solver.ExhibitionDecision[];
    }
  | { readonly performed: false; readonly reasons: readonly string[] };

export type SimulationStatus = 'FEASIBLE_VERIFIED' | 'EXCEEDS_ALLOWANCE' | 'BREAKS_RULE' | 'INSUFFICIENT_EVIDENCE' | 'NOT_VERIFIED';

export interface SimulationOk {
  readonly ok: true;
  readonly kind: 'HYPOTHETICAL';
  readonly status: SimulationStatus;
  readonly summary: string;
  readonly exhibition: {
    readonly id: string;
    readonly name: string;
    readonly start: string;
    /** Last display day of the hypothetical run (inclusive). */
    readonly hypotheticalLastDay: string;
    /** Last day of the accounting period; a run must end on or before it. */
    readonly accountingPeriodEnd: string | null;
    /** Run length the authoritative evidence asks for (Jira due date, synthetic request or plan). */
    readonly evidenceDays: number;
    readonly hypotheticalDays: number;
    readonly durationChangeDays: number;
    readonly configuredHoursPerDay: number;
  };
  readonly role: {
    readonly id: string;
    readonly label: string;
    readonly permittedLux: readonly number[];
    readonly permittedHours: readonly number[];
    readonly eligible: readonly { readonly id: string; readonly name: string }[];
    readonly originalArtworkId: string | null;
  };
  readonly input: { readonly days: number; readonly lux: number; readonly hoursPerDay: number; readonly artworkId: string; readonly keepsOriginal: boolean };
  /** Same artwork under the authoritative evidence, unchanged plan (for comparison). */
  readonly evidence: { readonly days: number; readonly artworkTotalLuxHours: number | null; readonly artworkRemainingLuxHours: number | null; readonly resolution: solver.PlanResolution | null };
  readonly objectLimit: ObjectLimit;
  readonly exhibitionCheck: ExhibitionCheck;
  /** Full-engine boundaries (every artwork and rule), only at permitted lighting levels and hours. */
  readonly verifiedBoundaries: {
    readonly longestVerifiedRunAtLux: number | null;
    readonly scannedDays: { readonly from: number; readonly to: number } | null;
    /** False when the scan stopped at its evaluation cap before reaching day 1 or a passing run. */
    readonly scanComplete: boolean;
    readonly highestPermittedLuxForDays: number | null;
    readonly note: string;
  };
}

export type SimulationErrorCode = 'INVALID_INPUT' | 'AMBIGUOUS_INPUT' | 'IMPOSSIBLE_REQUEST' | 'NO_EDITABLE_EXHIBITION' | 'INVALID_SCENARIO';

export interface SimulationError {
  readonly ok: false;
  readonly code: SimulationErrorCode;
  readonly message: string;
  readonly fields: readonly { readonly field: string; readonly message: string }[];
}

export type Simulation = SimulationOk | SimulationError;

/** Hard caps that keep one simulation cheap whatever the scenario (each verified run = 2 evaluations). */
export const SIM_LIMITS = { maxScanEvaluations: 120 } as const;

const n = (x: number) => (Object.is(x, -0) ? 0 : x).toLocaleString('en-US');
const lh = (q: number) => toLuxHours(q as MicroLuxHours);

// ------------------------------------------------------------------ input validation

/**
 * Validates untrusted numbers (from the UI or extracted by a language model). Nothing is guessed:
 * a missing or malformed value is reported, never defaulted to zero.
 */
export function validateWhatIf(raw: unknown): { ok: true; input: WhatIfInput } | { ok: false; fields: { field: string; message: string }[] } {
  const p = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const fields: { field: string; message: string }[] = [];
  const num = (v: unknown): number | null => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : null);
  const days = num(p.days);
  if (days === null) fields.push({ field: 'days', message: 'Enter the run length in days.' });
  else if (!Number.isInteger(days) || days < 1 || days > solver.BOUNDS.maxDays) fields.push({ field: 'days', message: 'Run length must be a whole number of days, at least 1.' });
  const lux = num(p.lux);
  if (lux === null) fields.push({ field: 'lux', message: 'Enter the illumination in lux.' });
  else if (!Number.isFinite(lux) || lux <= 0 || lux > 100_000 || !hasSupportedPrecision(lux)) fields.push({ field: 'lux', message: 'Illumination must be a positive number of lux (at most 3 decimals).' });
  let hours: number | undefined;
  if (p.hoursPerDay !== undefined && p.hoursPerDay !== null && p.hoursPerDay !== '') {
    const h = num(p.hoursPerDay);
    if (h === null || !Number.isFinite(h) || h <= 0 || h > 24 || !hasSupportedPrecision(h)) fields.push({ field: 'hoursPerDay', message: 'Daily display hours must be more than 0 and at most 24.' });
    else hours = h;
  }
  const keep = p.keepOriginal === undefined || p.keepOriginal === null ? undefined : p.keepOriginal;
  if (keep !== undefined && typeof keep !== 'boolean') fields.push({ field: 'keepOriginal', message: 'keepOriginal must be true or false.' });
  const str = (v: unknown, f: string): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(v.trim())) {
      fields.push({ field: f, message: `${f} must be a record id.` });
      return undefined;
    }
    return v.trim();
  };
  const artworkId = str(p.artworkId, 'artworkId');
  const roleId = str(p.roleId, 'roleId');
  if (fields.length > 0) return { ok: false, fields };
  return { ok: true, input: { days: days!, lux: lux!, hoursPerDay: hours, keepOriginal: keep as boolean | undefined, artworkId, roleId } };
}

// ------------------------------------------------------------------ helpers

const DAY = 86_400_000;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
/** ISO date `n` days after `iso` (UTC calendar arithmetic). */
export const addDays = (iso: string, n: number): string => new Date(utc(iso) + n * DAY).toISOString().slice(0, 10);
/** Whole days from `a` to `b`. */
export const dayDiff = (a: string, b: string): number => Math.round((utc(b) - utc(a)) / DAY);
/** True for a real calendar date written YYYY-MM-DD. */
export function isIsoDate(x: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  return new Date(utc(x)).toISOString().slice(0, 10) === x;
}

const issueOf = (v: solver.ConstraintViolation, sc: solver.ScenarioFile): SimIssue => ({
  code: v.code,
  severity: v.severity,
  artwork: v.objectId ? objectTitle(v.objectId, sc) : null,
  objectId: v.objectId ?? null,
  exhibitions: v.exhibitionIds.map((id) => exhibitionName(id, sc)),
  excessLuxHours: v.excessLuxHours ?? null,
  description: humanize(v.message, sc),
});

const leadObject = (a: solver.CandidateAssignment | undefined): string | null =>
  !a ? null : a.kind === 'single' ? a.objectId : a.kind === 'rotation' ? a.firstObjectId : null;

function hypotheticalFile(sc: solver.ScenarioFile, ex: solver.Exhibition, days: number): solver.ScenarioFile {
  return {
    ...sc,
    changeRequest: { id: 'WHAT-IF', exhibitionId: ex.id, baseRevision: ex.revision, requestedDays: days, source: 'hypothetical what-if (not stored)' },
  };
}

/** Decisions for every editable exhibition: originals, with the simulated role replaced. */
function decisionsFor(s: NScenario, exId: string, days: number, hours: number, roleId: string, objectId: string, lux: number): solver.ExhibitionDecision[] {
  return s.editable.map((nex) => {
    const base = solver.originalDecision(nex);
    if (nex.src.id !== exId) return base;
    return {
      ...base,
      days,
      hoursPerDay: hours,
      assignments: base.assignments.map((a) => (a.roleId === roleId ? { roleId, kind: 'single' as const, objectId, lux } : a)),
    };
  });
}

/** Full engine + reference check of one hypothetical plan, or null when the scenario copy is not valid. */
function check(sc: solver.ScenarioFile, ex: solver.Exhibition, days: number, hours: number, roleId: string, objectId: string, lux: number) {
  const file = hypotheticalFile(sc, ex, days);
  const parsed = solver.parseScenario(file);
  if (!parsed.ok) return { parsed: null, issues: parsed.issues } as const;
  const decisions = decisionsFor(parsed.scenario, ex.id, days, hours, roleId, objectId, lux);
  const evaluation = solver.evaluatePlan(parsed.scenario, decisions);
  const reference = solver.referenceVerifyPlan(file, decisions);
  const referenceAgrees = reference.valid && reference.resolution === evaluation.resolution;
  return { parsed: parsed.scenario, evaluation, referenceAgrees, decisions, issues: [] } as const;
}

// ------------------------------------------------------------------ simulation

export function simulate(sc: solver.ScenarioFile, raw: unknown): Simulation {
  const v = validateWhatIf(raw);
  if (!v.ok) return { ok: false, code: 'INVALID_INPUT', message: v.fields.map((f) => f.message).join(' '), fields: v.fields };
  const input = v.input;

  const base = solver.parseScenario(sc);
  if (!base.ok) return { ok: false, code: 'INVALID_SCENARIO', message: 'The workspace scenario was not accepted, so nothing can be simulated.', fields: [] };
  const s = base.scenario;
  const ex = sc.exhibitions.find((e) => e.editable);
  const nex: NExhibition | undefined = ex ? s.editable.find((e) => e.src.id === ex.id) : undefined;
  if (!ex || !nex) return { ok: false, code: 'NO_EDITABLE_EXHIBITION', message: 'The workspace has no editable exhibition to simulate.', fields: [] };

  // The as-requested plan under the authoritative evidence, for comparison and for choosing the role.
  const asReq = solver.evaluatePlan(s, s.editable.map((e) => solver.originalDecision(e)));
  const focus = focusObjectOf(asReq);
  const roleByFocus = focus ? ex.roles.find((r) => leadObject(nex.original.get(r.id)) === focus) : undefined;
  const err = (code: SimulationErrorCode, field: string, message: string): SimulationError => ({ ok: false, code, message, fields: [{ field, message }] });
  const roleList = ex.roles.map((r) => `${r.label} (${r.id})`).join(', ');
  let role: solver.ExhibitionRole | undefined;
  if (input.roleId) {
    role = ex.roles.find((r) => r.id === input.roleId);
    if (!role) return err('INVALID_INPUT', 'roleId', `${exhibitionName(ex.id, sc)} has no role ${input.roleId}. Roles: ${roleList}.`);
  } else if (input.artworkId && input.keepOriginal === false) {
    // The role follows from the artwork when exactly one role accepts it.
    const fits = ex.roles.filter((r) => r.eligibleObjectIds.includes(input.artworkId!));
    if (fits.length > 1) return err('AMBIGUOUS_INPUT', 'roleId', `${objectTitle(input.artworkId, sc)} is eligible for more than one role (${fits.map((r) => r.label).join(', ')}); name the role.`);
    role = fits[0] ?? roleByFocus ?? ex.roles.find((r) => r.required) ?? ex.roles[0];
  } else role = roleByFocus ?? ex.roles.find((r) => r.required) ?? ex.roles[0];
  if (!role) return err('NO_EDITABLE_EXHIBITION', 'roleId', `${exhibitionName(ex.id, sc)} has no roles to simulate.`);
  const originalId = leadObject(nex.original.get(role.id));
  const keepsOriginal = input.keepOriginal !== false;
  if (keepsOriginal && input.artworkId && input.artworkId !== originalId) {
    return err('AMBIGUOUS_INPUT', 'artworkId', `"Keep the original" and "show ${objectTitle(input.artworkId, sc)}" contradict each other: the original for ${role.label} is ${originalId ? objectTitle(originalId, sc) : 'not set'}.`);
  }
  const artworkId = keepsOriginal ? originalId : input.artworkId ?? null;
  if (!artworkId) {
    return keepsOriginal
      ? err('IMPOSSIBLE_REQUEST', 'artworkId', `The role ${role.label} has no original artwork to keep; choose an artwork.`)
      : err('INVALID_INPUT', 'artworkId', 'Choose the artwork to display instead of the original.');
  }
  if (!role.eligibleObjectIds.includes(artworkId)) {
    return err('IMPOSSIBLE_REQUEST', 'artworkId', `${objectTitle(artworkId, sc)} is not eligible for the role ${role.label}. Eligible: ${role.eligibleObjectIds.map((id) => objectTitle(id, sc)).join(', ')}.`);
  }
  const obj = s.objects.get(artworkId);
  if (!obj) return { ok: false, code: 'INVALID_INPUT', message: `Unknown artwork ${artworkId}.`, fields: [{ field: 'artworkId', message: 'Unknown artwork.' }] };

  const hours = input.hoursPerDay ?? ex.hoursPerDay;
  const { days, lux } = input;
  const name = objectTitle(artworkId, sc);
  const exName = exhibitionName(ex.id, sc);
  const evidenceDays = nex.requestedDays;
  const lastDay = addDays(ex.start, days - 1);
  const periodEnd = sc.accountingPeriod?.endInclusive ?? null;
  if (periodEnd && lastDay > periodEnd) {
    return err('IMPOSSIBLE_REQUEST', 'days', `A ${days}-day run from ${ex.start} would end on ${lastDay}, after the accounting period ends (${periodEnd}). Exposure in another period cannot be combined with this allowance. The longest run in this period is ${dayDiff(ex.start, periodEnd) + 1} days.`);
  }

  // ---- 1. object-only arithmetic (exact)
  const uses = s.fixedUses.filter((u) => u.objectId === artworkId && u.q > 0);
  const committedQ = uses.reduce((t, u) => t + u.q, 0);
  const runQ = Number(exposure(lux, hours, days));
  const allowanceQ = obj.allowance;
  const histUpperQ = obj.histUpper;
  const known = allowanceQ !== null && histUpperQ !== null;
  const totalQ = histUpperQ !== null ? histUpperQ + committedQ + runQ : null;
  const remainingQ = known ? allowanceQ - (histUpperQ + committedQ + runQ) : null;
  const status: LimitStatus = remainingQ === null ? 'UNKNOWN' : remainingQ < 0 ? 'EXCEEDS_ALLOWANCE' : remainingQ === 0 ? 'AT_ALLOWANCE' : 'WITHIN_ALLOWANCE';
  const roomQ = known ? allowanceQ - histUpperQ - committedQ : null; // before this run
  const perDayQ = Number(exposure(lux, hours, 1));
  const maxDaysAtLux = roomQ === null ? null : roomQ <= 0 ? 0 : Math.floor(roomQ / perDayQ);
  // Exact to 0.001 lx (the engine's precision), rounded DOWN: integer division in micro units.
  const perMilliLuxQ = Number(exposure(0.001, hours, days));
  const maxLuxByAllowance = roomQ === null ? null : roomQ <= 0 ? 0 : Math.floor(roomQ / perMilliLuxQ) / 1000;
  const capBinds = maxLuxByAllowance !== null && obj.maxLux !== null && obj.maxLux < maxLuxByAllowance;
  const maxLuxForDays = maxLuxByAllowance === null ? null : capBinds ? obj.maxLux : maxLuxByAllowance;
  const maxLuxLimitedBy = maxLuxByAllowance === null ? null : capBinds ? (obj.maxLuxSource ? humanize(obj.maxLuxSource, sc) : 'lighting rule') : 'allowance';
  const ruleNotes: string[] = [];
  if (lux < obj.minLux) ruleNotes.push(`${lux} lux is below ${name}'s minimum of ${obj.minLux} lux.`);
  if (obj.maxLux !== null && lux > obj.maxLux) ruleNotes.push(`${lux} lux is above ${name}'s maximum of ${obj.maxLux} lux${obj.maxLuxSource ? ` (${humanize(obj.maxLuxSource, sc)})` : ''}.`);
  if (obj.maxDays !== null && days > obj.maxDays) ruleNotes.push(`${days} days is longer than ${name}'s longest permitted continuous display of ${obj.maxDays} days.`);
  const unknownNote = histUpperQ === null ? `${name}'s exposure history is incomplete; it is not assumed to be zero, so no total or limit can be given.` : allowanceQ === null ? `${name} has no configured allowance.` : null;

  const objectLimit: ObjectLimit = {
    scope: 'OBJECT_ONLY',
    artwork: name,
    objectId: artworkId,
    allowanceLuxHours: allowanceQ === null ? null : lh(allowanceQ),
    historicalLuxHours: { lower: lh(obj.histLower), upper: histUpperQ === null ? null : lh(histUpperQ) },
    committedLuxHours: lh(committedQ),
    commitments: uses.map((u) => ({
      reservationId: u.reservationId ?? null,
      exhibitionId: u.exhibitionId,
      exhibition: exhibitionName(u.exhibitionId, sc),
      status: (u.reservationId ? sc.reservations.find((r) => r.id === u.reservationId)?.status : undefined) ?? 'fixed',
      luxHours: lh(u.q),
    })),
    runLuxHours: lh(runQ),
    totalLuxHours: totalQ === null ? null : lh(totalQ),
    remainingLuxHours: remainingQ === null ? null : lh(remainingQ),
    status,
    ruleNotes,
    lightingRange: { minLux: obj.minLux, maxLux: obj.maxLux, source: obj.maxLuxSource ? humanize(obj.maxLuxSource, sc) : null },
    maxRunDays: obj.maxDays,
    boundaries: {
      maxDaysAtLux,
      maxLuxByAllowance,
      maxLuxForDays,
      maxLuxLimitedBy,
      belowMinimumLighting: maxLuxForDays !== null && maxLuxForDays < obj.minLux,
      note: unknownNote,
    },
  };

  // ---- 2. full exhibition check (only for inputs the domain model permits)
  const reasons: string[] = [];
  if (!role.luxOptions.includes(lux)) reasons.push(`${lux} lux is not a permitted level for the ${role.label} role (permitted: ${role.luxOptions.join(' or ')} lux).`);
  if (!nex.hoursOptions.includes(hours)) reasons.push(`${hours} h/day is not a permitted display day for ${exName} (permitted: ${nex.hoursOptions.join(' or ')} h).`);
  let exhibitionCheck: ExhibitionCheck;
  if (reasons.length > 0) exhibitionCheck = { performed: false, reasons };
  else {
    const c = check(sc, ex, days, hours, role.id, artworkId, lux);
    if (!c.parsed) exhibitionCheck = { performed: false, reasons: c.issues.map((i) => humanize(i.message, sc)) };
    else {
      const e = c.evaluation;
      exhibitionCheck = {
        performed: true,
        resolution: e.resolution,
        verifiedFeasible: e.resolution === 'ALL_RESOLVED' && c.referenceAgrees,
        referenceAgrees: c.referenceAgrees,
        conflicts: e.violations.filter((x) => x.severity === 'blocking').map((x) => issueOf(x, sc)),
        missingEvidence: e.violations.filter((x) => x.severity === 'indeterminate').map((x) => issueOf(x, sc)),
        exposure: e.exposure,
        preservedCommitments: e.preservedCommitments.map((p) => ({ exhibition: exhibitionName(p.exhibitionId, sc), artwork: objectTitle(p.objectId, sc), status: p.status })),
        decisions: c.decisions,
      };
    }
  }

  // ---- 3. verified boundaries: full engine, permitted inputs only, bounded scan
  let evals = 0;
  const feasibleAt = (d: number, l: number): boolean => {
    evals++;
    const c = check(sc, ex, d, hours, role.id, artworkId, l);
    return !!c.parsed && c.evaluation.resolution === 'ALL_RESOLVED' && c.referenceAgrees;
  };
  let longest: number | null = null;
  let scanned: { from: number; to: number } | null = null;
  let scanComplete = true;
  let note: string;
  if (!role.luxOptions.includes(lux) || !nex.hoursOptions.includes(hours)) note = 'Verified limits are calculated only at permitted lighting levels and display hours.';
  else if (maxDaysAtLux === null) note = 'No verified limit: the artwork’s exposure evidence is incomplete.';
  else {
    const top = Math.min(maxDaysAtLux, obj.maxDays ?? maxDaysAtLux, solver.BOUNDS.maxDays);
    let lowest = top + 1; // lowest run length actually evaluated
    for (let d = top; d >= 1 && evals < SIM_LIMITS.maxScanEvaluations; d--) {
      lowest = d;
      if (feasibleAt(d, lux)) {
        longest = d;
        break;
      }
    }
    scanned = top >= 1 ? { from: lowest, to: top } : null;
    scanComplete = longest !== null || lowest <= 1 || top < 1;
    note =
      longest !== null
        ? `Longest run at ${lux} lux and ${hours} h/day that passes the full exhibition check (every artwork, loan and rule), confirmed by the independent verifier.`
        : top < 1
          ? `${name} has no allowance left for any run at ${lux} lux.`
          : scanComplete
            ? `No run from 1 to ${scanned!.to} days passes the full exhibition check at ${lux} lux.`
            : `Search incomplete: no run from ${scanned!.from} to ${scanned!.to} days passes the full exhibition check, and the scan stopped at its limit of ${SIM_LIMITS.maxScanEvaluations} evaluations, so shorter runs were not checked.`;
  }
  let highestLux: number | null = null;
  if (nex.hoursOptions.includes(hours)) {
    for (const l of [...role.luxOptions].sort((a, b) => b - a)) {
      if (feasibleAt(days, l)) {
        highestLux = l;
        break;
      }
    }
  }

  // ---- status and summary
  const evidenceRow = asReq.exposure.find((x) => x.objectId === artworkId) ?? null;
  const evTotal = evidenceRow && evidenceRow.historicalLuxHours.upper !== null ? evidenceRow.historicalLuxHours.upper + evidenceRow.combinedLuxHours : null;
  const st: SimulationStatus = !exhibitionCheck.performed
    ? 'NOT_VERIFIED'
    : exhibitionCheck.verifiedFeasible
      ? 'FEASIBLE_VERIFIED'
      : exhibitionCheck.resolution === 'INDETERMINATE'
        ? 'INSUFFICIENT_EVIDENCE'
        : exhibitionCheck.conflicts.some((x) => x.code === 'ALLOWANCE_EXCEEDED')
          ? 'EXCEEDS_ALLOWANCE'
          : 'BREAKS_RULE';
  const run = `${days} days at ${lux} lux × ${hours} h/day`;
  const objLine =
    objectLimit.totalLuxHours === null || objectLimit.allowanceLuxHours === null
      ? `${name}'s total cannot be determined (${unknownNote ?? 'missing evidence'})`
      : `${name} would reach ${n(objectLimit.totalLuxHours)} lx·h against its ${n(objectLimit.allowanceLuxHours)} lx·h allowance (${status === 'EXCEEDS_ALLOWANCE' ? `${n(-objectLimit.remainingLuxHours!)} lx·h over` : status === 'AT_ALLOWANCE' ? 'exactly at the allowance' : `${n(objectLimit.remainingLuxHours!)} lx·h remaining`})`;
  const checkLine =
    st === 'FEASIBLE_VERIFIED' ? 'The full exhibition check passes and the independent verifier agrees.'
    : st === 'NOT_VERIFIED' ? `Not checked against the whole exhibition: ${exhibitionCheck.performed ? '' : exhibitionCheck.reasons.join(' ')}`
    : st === 'INSUFFICIENT_EVIDENCE' ? 'The full exhibition check cannot decide: evidence is missing or uncertain.'
    : `The full exhibition check fails: ${exhibitionCheck.performed ? exhibitionCheck.conflicts[0]?.description ?? '' : ''}`;
  const summary = `Hypothetical: ${exName} for ${run}${keepsOriginal ? ` keeping ${name}` : ` with ${name}`}. ${objLine}. ${checkLine}`.trim();

  return {
    ok: true,
    kind: 'HYPOTHETICAL',
    status: st,
    summary,
    exhibition: { id: ex.id, name: exName, start: ex.start, hypotheticalLastDay: lastDay, accountingPeriodEnd: periodEnd, evidenceDays, hypotheticalDays: days, durationChangeDays: days - evidenceDays, configuredHoursPerDay: ex.hoursPerDay },
    role: {
      id: role.id,
      label: role.label,
      permittedLux: [...role.luxOptions],
      permittedHours: [...nex.hoursOptions],
      eligible: role.eligibleObjectIds.map((id) => ({ id, name: objectTitle(id, sc) })),
      originalArtworkId: originalId,
    },
    input: { days, lux, hoursPerDay: hours, artworkId, keepsOriginal },
    evidence: {
      days: evidenceDays,
      artworkTotalLuxHours: evTotal,
      artworkRemainingLuxHours: evidenceRow?.headroomLuxHours ?? null,
      resolution: asReq.resolution,
    },
    objectLimit,
    exhibitionCheck,
    verifiedBoundaries: { longestVerifiedRunAtLux: longest, scannedDays: scanned, scanComplete, highestPermittedLuxForDays: highestLux, note },
  };
}

/** Starting inputs that reproduce the authoritative evidence (used by "Reset to Jira evidence"). */
export function evidenceInputs(sc: solver.ScenarioFile, roleId?: string): { days: number; lux: number; hoursPerDay: number; keepOriginal: true; roleId: string; artworkId: string } | null {
  const base = solver.parseScenario(sc);
  if (!base.ok) return null;
  const ex = sc.exhibitions.find((e) => e.editable);
  const nex = ex ? base.scenario.editable.find((e) => e.src.id === ex.id) : undefined;
  if (!ex || !nex) return null;
  const asReq = solver.evaluatePlan(base.scenario, base.scenario.editable.map((e) => solver.originalDecision(e)));
  const focus = focusObjectOf(asReq);
  const role = (roleId ? ex.roles.find((r) => r.id === roleId) : undefined) ?? (focus ? ex.roles.find((r) => leadObject(nex.original.get(r.id)) === focus) : undefined) ?? ex.roles.find((r) => r.required) ?? ex.roles[0];
  if (!role) return null;
  const a = nex.original.get(role.id);
  const artworkId = leadObject(a);
  if (!artworkId || !a || a.kind === 'vacant') return null;
  return { days: nex.requestedDays, lux: a.lux, hoursPerDay: ex.hoursPerDay, keepOriginal: true, roleId: role.id, artworkId };
}

/** The editable exhibition's roles, for choosing which role to simulate. */
export function simulationRoles(sc: solver.ScenarioFile): { id: string; label: string }[] {
  return sc.exhibitions.find((e) => e.editable)?.roles.map((r) => ({ id: r.id, label: r.label })) ?? [];
}
