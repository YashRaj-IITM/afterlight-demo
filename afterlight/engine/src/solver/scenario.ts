import { parseDay } from '../dates.js';
import { exposure, fromLuxHours, hasSupportedPrecision, ZERO, add, type MicroLuxHours } from '../quantity.js';
import {
  SCENARIO_FORMAT,
  SCENARIO_VERSION,
  type CandidateAssignment,
  type Exhibition,
  type ExhibitionRole,
  type ExposurePolicy,
  type PreservedCommitment,
  type Reservation,
  type ReservationStatus,
  type ScenarioFile,
  type ScenarioIssue,
  type SolverLimits,
} from './model.js';

/** One object occupying one display window (fixed commitment or plan decision). */
export interface NUse {
  readonly objectId: string;
  readonly exhibitionId: string;
  readonly roleId: string;
  readonly venueId: string;
  readonly startDay: number;
  readonly days: number;
  readonly lux: number;
  readonly hoursPerDay: number;
  /** Exposure still to come (days before asOf are assumed to be in historical records). */
  readonly q: MicroLuxHours;
  readonly source: 'fixed' | 'plan';
  readonly reservationId?: string;
}

export interface NObject {
  readonly id: string;
  readonly title: string;
  readonly policy: ExposurePolicy | null;
  readonly policyNote: string | null;
  readonly allowance: MicroLuxHours | null;
  readonly histLower: MicroLuxHours;
  /** null = unknown (missing data). */
  readonly histUpper: MicroLuxHours | null;
  readonly histNote: string | null;
  readonly minLux: number;
  readonly maxLux: number | null;
  /** Which rule sets maxLux, e.g. 'loan restriction LR-1' or 'policy POL-1'. */
  readonly maxLuxSource: string | null;
  readonly maxDays: number | null;
  readonly excludedVenues: ReadonlySet<string>;
  readonly unavailable: readonly { id: string; startDay: number; endDay: number; reason: string }[];
}

export interface NExhibition {
  readonly src: Exhibition;
  readonly startDay: number;
  readonly requestedDays: number;
  readonly dayOptions: readonly number[];
  readonly hoursOptions: readonly number[];
  readonly original: ReadonlyMap<string, CandidateAssignment>;
}

export interface NormalizedScenario {
  readonly file: ScenarioFile;
  readonly asOfDay: number;
  readonly objects: ReadonlyMap<string, NObject>;
  readonly exhibitions: ReadonlyMap<string, Exhibition>;
  /** Editable exhibitions, sorted by id. */
  readonly editable: readonly NExhibition[];
  readonly fixedUses: readonly NUse[];
  readonly preserved: readonly PreservedCommitment[];
  readonly replacedReservationIds: readonly string[];
  readonly limits: Required<SolverLimits>;
}

export type ParseResult =
  | { readonly ok: true; readonly scenario: NormalizedScenario }
  | { readonly ok: false; readonly issues: readonly ScenarioIssue[] };

export const DEFAULT_LIMITS: Required<SolverLimits> = {
  maxNodes: 1_000_000,
  timeLimitMs: 2_000,
  topK: 10,
  maxRejectedSamples: 25,
};

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Input bounds (P1-1). Generous for any real collection, small enough that every
 * product and total stays inside the exactly representable integer range; the
 * global bound in `checkNumericRange` proves this for each scenario.
 */
export const BOUNDS = {
  maxLux: 100_000,
  maxHoursPerDay: 24,
  maxDays: 36_600, // ~100 years
  maxLuxHours: 1_000_000_000,
  maxRevision: 1_000_000_000,
  maxListLength: 5_000,
  maxRoles: 50,
  maxOptions: 50,
  maxNodes: 100_000_000,
  maxTimeLimitMs: 600_000,
  maxTopK: 1_000,
} as const;
const MICRO = 1_000_000n;

class Checker {
  readonly issues: ScenarioIssue[] = [];
  add(code: ScenarioIssue['code'], path: string, message: string): void {
    this.issues.push({ code, path, message });
  }
  isObj(v: unknown, path: string): v is Record<string, unknown> {
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return true;
    this.add('TYPE', path, `${path} must be an object.`);
    return false;
  }
  arr(v: unknown, path: string, max: number = BOUNDS.maxListLength): unknown[] {
    if (!Array.isArray(v)) {
      this.add('TYPE', path, `${path} must be an array.`);
      return [];
    }
    if (v.length > max) {
      this.add('NUMERIC_RANGE', path, `${path} has ${v.length} entries; at most ${max} are supported.`);
      return [];
    }
    return v;
  }
  str(v: unknown, path: string): v is string {
    if (typeof v === 'string' && v.length > 0) return true;
    this.add('TYPE', path, `${path} must be a non-empty string.`);
    return false;
  }
  bool(v: unknown, path: string): v is boolean {
    if (typeof v === 'boolean') return true;
    this.add('TYPE', path, `${path} must be true or false.`);
    return false;
  }
  num(v: unknown, path: string, opts: { int?: boolean; min?: number; max?: number; optional?: boolean } = {}): v is number {
    if (v === undefined && opts.optional) return false;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.add('INVALID_NUMBER', path, `${path} must be a finite number.`);
      return false;
    }
    if (v < (opts.min ?? 0)) {
      this.add('INVALID_NUMBER', path, `${path} must be ≥ ${opts.min ?? 0} (got ${v}).`);
      return false;
    }
    if (opts.max !== undefined && v > opts.max) {
      this.add('INVALID_NUMBER', path, `${path} must be ≤ ${opts.max} (got ${v}).`);
      return false;
    }
    if (opts.int && !Number.isInteger(v)) {
      this.add('INVALID_NUMBER', path, `${path} must be a whole number (got ${v}).`);
      return false;
    }
    if (!hasSupportedPrecision(v)) {
      this.add('INVALID_NUMBER', path, `${path} supports at most 3 decimal places.`);
      return false;
    }
    return true;
  }
  date(v: unknown, path: string): number | null {
    const d = parseDay(v);
    if (d === null) this.add('INVALID_DATE', path, `${path} must be a valid YYYY-MM-DD date (got ${String(v)}).`);
    return d;
  }
  unique(items: readonly { id?: unknown }[], path: string): void {
    const seen = new Set<unknown>();
    items.forEach((it, i) => {
      if (seen.has(it.id)) this.add('DUPLICATE_ID', `${path}[${i}].id`, `Duplicate id "${String(it.id)}" in ${path}.`);
      seen.add(it.id);
    });
  }
}

type Rec = Record<string, unknown>;

/**
 * Parses, validates and normalizes a scenario file. Input may be untrusted JSON.
 * Never throws: any unexpected arithmetic failure becomes a structured issue.
 */
export function parseScenario(raw: unknown): ParseResult {
  try {
    return parseUnchecked(raw);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, issues: [{ code: 'NUMERIC_RANGE', path: 'scenario', message: `Scenario could not be evaluated exactly: ${message}` }] };
  }
}

function parseUnchecked(raw: unknown): ParseResult {
  const c = new Checker();
  if (!c.isObj(raw, 'scenario')) return { ok: false, issues: c.issues };
  if (raw.format !== SCENARIO_FORMAT || raw.version !== SCENARIO_VERSION) {
    c.add('FORMAT', 'format', `Expected format "${SCENARIO_FORMAT}" version ${SCENARIO_VERSION}.`);
    return { ok: false, issues: c.issues };
  }
  if (raw.synthetic !== true) {
    c.add('NOT_SYNTHETIC', 'synthetic', 'Stage 2A accepts only scenarios explicitly marked "synthetic": true.');
  }
  const policies = c.arr(raw.policies, 'policies') as Rec[];
  const objects = c.arr(raw.objects, 'objects') as Rec[];
  const history = c.arr(raw.historicalExposure, 'historicalExposure') as Rec[];
  const restrictions = c.arr(raw.loanRestrictions, 'loanRestrictions') as Rec[];
  const availability = c.arr(raw.availability, 'availability') as Rec[];
  const exhibitions = c.arr(raw.exhibitions, 'exhibitions') as Rec[];
  const reservations = c.arr(raw.reservations, 'reservations') as Rec[];
  for (const [name, list] of Object.entries({ policies, objects, historicalExposure: history, loanRestrictions: restrictions, availability, exhibitions, reservations })) {
    list.forEach((item, i) => c.isObj(item, `${name}[${i}]`));
    c.unique(list, name);
  }
  if (c.issues.length > 0) return { ok: false, issues: c.issues };
  const asOfDay = c.date(raw.asOf, 'asOf');

  // ---- accounting period (P1-2): exactly one, explicitly configured
  let periodStart: number | null = null;
  let periodEnd: number | null = null;
  let periodId: string | null = null;
  const ap = raw.accountingPeriod;
  if (ap === undefined) {
    c.add('ACCOUNTING_PERIOD', 'accountingPeriod', 'An explicit accountingPeriod {id, label, start, endInclusive} is required; allowances are budgets for that period.');
  } else if (c.isObj(ap, 'accountingPeriod')) {
    if (c.str(ap.id, 'accountingPeriod.id')) periodId = ap.id;
    c.str(ap.label, 'accountingPeriod.label');
    periodStart = c.date(ap.start, 'accountingPeriod.start');
    periodEnd = c.date(ap.endInclusive, 'accountingPeriod.endInclusive');
    if (periodStart !== null && periodEnd !== null && periodEnd < periodStart) c.add('ACCOUNTING_PERIOD', 'accountingPeriod', 'endInclusive precedes start.');
    if (asOfDay !== null && periodStart !== null && periodEnd !== null && (asOfDay < periodStart || asOfDay > periodEnd)) {
      c.add('ACCOUNTING_PERIOD', 'asOf', 'asOf must fall inside the accounting period.');
    }
  }
  const inPeriod = (startDay: number | null, days: number, path: string, what: string): void => {
    if (startDay === null || periodStart === null || periodEnd === null || !Number.isInteger(days)) return;
    if (startDay < periodStart || startDay + days - 1 > periodEnd) {
      c.add('ACCOUNTING_PERIOD', path, `${what} falls outside accounting period "${periodId ?? '?'}"; records from other periods are not combined.`);
    }
  };

  // ---- policies
  policies.forEach((p, i) => {
    const path = `policies[${i}]`;
    c.str(p.id, `${path}.id`);
    c.str(p.label, `${path}.label`);
    c.num(p.allowanceLuxHours, `${path}.allowanceLuxHours`, { max: BOUNDS.maxLuxHours });
    c.num(p.minLux, `${path}.minLux`, { optional: true, max: BOUNDS.maxLux });
    c.num(p.maxLux, `${path}.maxLux`, { optional: true, max: BOUNDS.maxLux });
    c.num(p.maxContinuousDays, `${path}.maxContinuousDays`, { optional: true, int: true, min: 1, max: BOUNDS.maxDays });
    if (p.provenance !== 'synthetic' && p.provenance !== 'institutional') {
      c.add('TYPE', `${path}.provenance`, 'provenance must be "synthetic" or "institutional".');
    }
  });
  // ---- objects
  objects.forEach((o, i) => {
    c.str(o.id, `objects[${i}].id`);
    c.str(o.title, `objects[${i}].title`);
    if (o.policyId !== undefined) c.str(o.policyId, `objects[${i}].policyId`);
    c.bool(o.exposureHistoryComplete, `objects[${i}].exposureHistoryComplete`);
  });
  const objectIds = new Set(objects.map((o) => o.id as string));
  const ref = (id: unknown, path: string): void => {
    if (!objectIds.has(id as string)) c.add('UNKNOWN_REFERENCE', path, `Unknown object "${String(id)}".`);
  };
  // ---- history
  history.forEach((h, i) => {
    const path = `historicalExposure[${i}]`;
    c.str(h.id, `${path}.id`);
    ref(h.objectId, `${path}.objectId`);
    const d = c.date(h.start, `${path}.start`);
    if (d !== null && asOfDay !== null && d >= asOfDay) c.add('RECORD_IN_FUTURE', `${path}.start`, `Historical record "${String(h.id)}" must start before asOf.`);
    if (h.quality !== 'measured' && h.quality !== 'estimated') c.add('TYPE', `${path}.quality`, 'quality must be "measured" or "estimated".');
    c.num(h.luxHours, `${path}.luxHours`, { optional: true, max: BOUNDS.maxLuxHours });
    c.num(h.lux, `${path}.lux`, { optional: true, max: BOUNDS.maxLux });
    c.num(h.hoursPerDay, `${path}.hoursPerDay`, { optional: true, max: BOUNDS.maxHoursPerDay });
    const hDays = c.num(h.days, `${path}.days`, { optional: true, int: true, max: BOUNDS.maxDays }) ? (h.days as number) : 1;
    c.num(h.uncertaintyLuxHours, `${path}.uncertaintyLuxHours`, { optional: true, max: BOUNDS.maxLuxHours });
    if (h.accountingPeriodId !== undefined && h.accountingPeriodId !== periodId) {
      c.add('ACCOUNTING_PERIOD', `${path}.accountingPeriodId`, `Historical record "${String(h.id)}" belongs to period "${String(h.accountingPeriodId)}", not "${periodId ?? '?'}"; it cannot be combined.`);
    }
    inPeriod(d, hDays, `${path}.start`, `Historical record "${String(h.id)}"`);
    if (h.quality === 'estimated' && h.uncertaintyLuxHours === undefined) {
      c.add('TYPE', `${path}.uncertaintyLuxHours`, 'Estimated records must state uncertaintyLuxHours.');
    }
  });
  // ---- restrictions / availability
  restrictions.forEach((r, i) => {
    const path = `loanRestrictions[${i}]`;
    c.str(r.id, `${path}.id`);
    ref(r.objectId, `${path}.objectId`);
    if (r.kind === 'EXCLUDED_VENUE') c.str(r.venueId, `${path}.venueId`);
    else if (r.kind === 'MAX_LUX') c.num(r.lux, `${path}.lux`, { max: BOUNDS.maxLux });
    else if (r.kind === 'MAX_DISPLAY_DAYS') c.num(r.days, `${path}.days`, { int: true, min: 1, max: BOUNDS.maxDays });
    else c.add('TYPE', `${path}.kind`, 'kind must be EXCLUDED_VENUE, MAX_LUX or MAX_DISPLAY_DAYS.');
  });
  availability.forEach((a, i) => {
    const path = `availability[${i}]`;
    c.str(a.id, `${path}.id`);
    ref(a.objectId, `${path}.objectId`);
    if (a.kind !== 'UNAVAILABLE') c.add('TYPE', `${path}.kind`, 'kind must be UNAVAILABLE.');
    const s = c.date(a.start, `${path}.start`);
    const e = c.date(a.endInclusive, `${path}.endInclusive`);
    if (s !== null && e !== null && e < s) c.add('INVALID_DATE', path, 'endInclusive precedes start.');
    c.str(a.reason, `${path}.reason`);
  });
  // ---- exhibitions
  exhibitions.forEach((x, i) => {
    const path = `exhibitions[${i}]`;
    c.str(x.id, `${path}.id`);
    c.str(x.name, `${path}.name`);
    c.str(x.venueId, `${path}.venueId`);
    const xStart = c.date(x.start, `${path}.start`);
    c.num(x.revision, `${path}.revision`, { int: true, max: BOUNDS.maxRevision });
    if (!['proposed', 'approved', 'locked'].includes(x.status as string)) c.add('TYPE', `${path}.status`, 'status must be proposed, approved or locked.');
    c.bool(x.editable, `${path}.editable`);
    if (x.editable === true && x.status !== 'proposed') {
      c.add('INVALID_EDITABLE', `${path}.editable`, `Exhibition "${String(x.id)}" is ${String(x.status)}; only proposed exhibitions can be edited by the solver.`);
    }
    if (c.num(x.requestedDays, `${path}.requestedDays`, { int: true, min: 1, max: BOUNDS.maxDays })) {
      inPeriod(xStart, x.requestedDays as number, `${path}.requestedDays`, `Exhibition "${String(x.id)}" (${String(x.requestedDays)} days)`);
    }
    c.num(x.hoursPerDay, `${path}.hoursPerDay`, { max: BOUNDS.maxHoursPerDay });
    c.num(x.minDays, `${path}.minDays`, { optional: true, int: true, min: 1, max: BOUNDS.maxDays });
    c.num(x.dayStep, `${path}.dayStep`, { optional: true, int: true, min: 1, max: BOUNDS.maxDays });
    if (x.hoursPerDayOptions !== undefined) {
      const hs = c.arr(x.hoursPerDayOptions, `${path}.hoursPerDayOptions`, BOUNDS.maxOptions);
      if (hs.length === 0) c.add('TYPE', `${path}.hoursPerDayOptions`, 'Provide at least one option or omit the field.');
      hs.forEach((h, j) => c.num(h, `${path}.hoursPerDayOptions[${j}]`, { max: BOUNDS.maxHoursPerDay }));
    }
    const roles = c.arr(x.roles, `${path}.roles`, BOUNDS.maxRoles) as Rec[];
    c.unique(roles, `${path}.roles`);
    roles.forEach((r, j) => {
      const rp = `${path}.roles[${j}]`;
      if (!c.isObj(r, rp)) return;
      c.str(r.id, `${rp}.id`);
      c.str(r.label, `${rp}.label`);
      c.bool(r.required, `${rp}.required`);
      c.bool(r.allowRotation, `${rp}.allowRotation`);
      const el = c.arr(r.eligibleObjectIds, `${rp}.eligibleObjectIds`);
      el.forEach((id, k) => ref(id, `${rp}.eligibleObjectIds[${k}]`));
      if (new Set(el).size !== el.length) c.add('DUPLICATE_ID', `${rp}.eligibleObjectIds`, 'An object is listed twice as eligible.');
      const lx = c.arr(r.luxOptions, `${rp}.luxOptions`, BOUNDS.maxOptions);
      if (lx.length === 0) c.add('TYPE', `${rp}.luxOptions`, 'At least one lux option is required.');
      lx.forEach((l, k) => c.num(l, `${rp}.luxOptions[${k}]`, { max: BOUNDS.maxLux }));
    });
  });
  const exById = new Map(exhibitions.map((x) => [x.id as string, x as unknown as Exhibition]));
  // ---- reservations
  const revKeys = new Map<string, string>();
  reservations.forEach((r, i) => {
    const path = `reservations[${i}]`;
    c.str(r.id, `${path}.id`);
    c.str(r.lineageId, `${path}.lineageId`);
    c.num(r.revision, `${path}.revision`, { int: true, max: BOUNDS.maxRevision });
    ref(r.objectId, `${path}.objectId`);
    const ex = exById.get(r.exhibitionId as string);
    if (!ex) c.add('UNKNOWN_REFERENCE', `${path}.exhibitionId`, `Unknown exhibition "${String(r.exhibitionId)}".`);
    else if (!ex.roles.some((role) => role.id === r.roleId)) c.add('UNKNOWN_REFERENCE', `${path}.roleId`, `Exhibition "${ex.id}" has no role "${String(r.roleId)}".`);
    if (!['locked', 'approved', 'proposed', 'cancelled'].includes(r.status as string)) c.add('TYPE', `${path}.status`, 'Invalid reservation status.');
    const rStart = c.date(r.start, `${path}.start`);
    if (c.num(r.days, `${path}.days`, { int: true, min: 1, max: BOUNDS.maxDays }) && r.status !== 'cancelled') {
      inPeriod(rStart, r.days as number, `${path}.start`, `Reservation "${String(r.id)}"`);
    }
    c.num(r.lux, `${path}.lux`, { max: BOUNDS.maxLux });
    c.num(r.hoursPerDay, `${path}.hoursPerDay`, { max: BOUNDS.maxHoursPerDay });
    const key = `${String(r.lineageId)}#${String(r.revision)}`;
    const prior = revKeys.get(key);
    if (prior !== undefined) c.add('DUPLICATE_REVISION', `${path}.revision`, `Reservations "${prior}" and "${String(r.id)}" both claim revision ${String(r.revision)} of lineage "${String(r.lineageId)}".`);
    revKeys.set(key, r.id as string);
  });
  // ---- limits
  const solver = (raw.solver ?? {}) as Rec;
  if (raw.solver !== undefined) c.isObj(raw.solver, 'solver');
  c.num(solver.maxNodes, 'solver.maxNodes', { optional: true, int: true, min: 1, max: BOUNDS.maxNodes });
  c.num(solver.timeLimitMs, 'solver.timeLimitMs', { optional: true, min: 1, max: BOUNDS.maxTimeLimitMs });
  c.num(solver.topK, 'solver.topK', { optional: true, int: true, min: 1, max: BOUNDS.maxTopK });
  c.num(solver.maxRejectedSamples, 'solver.maxRejectedSamples', { optional: true, int: true, max: BOUNDS.maxTopK });
  if (raw.changeRequest !== undefined && raw.changeRequest !== null && c.isObj(raw.changeRequest, 'changeRequest')) {
    const cr = raw.changeRequest;
    c.str(cr.id, 'changeRequest.id');
    c.str(cr.exhibitionId, 'changeRequest.exhibitionId');
    c.num(cr.baseRevision, 'changeRequest.baseRevision', { int: true, max: BOUNDS.maxRevision });
    c.num(cr.requestedDays, 'changeRequest.requestedDays', { optional: true, int: true, min: 1, max: BOUNDS.maxDays });
  }
  if (c.issues.length > 0 || asOfDay === null || periodStart === null || periodEnd === null) return { ok: false, issues: c.issues };

  const file = raw as unknown as ScenarioFile;
  checkNumericRange(file, c);
  if (c.issues.length > 0) return { ok: false, issues: c.issues };
  return normalize(file, asOfDay, c, periodEnd);
}

/**
 * P1-1: proves, with BigInt, that every quantity the solver can form stays within
 * Number.MAX_SAFE_INTEGER micro-lux-hours. Any object's need, headroom or plan total is
 * bounded in magnitude by U = Σ allowances + Σ history (incl. uncertainty) + Σ reservations
 * + Σ over editable roles of (max lux × max hours × max days). Also bounds the search-space
 * size so completeness accounting (pruned + leaves = space) is exact.
 */
function checkNumericRange(f: ScenarioFile, c: Checker): void {
  const m = (x: number): bigint => BigInt(Math.round(x * 1000));
  const lh = (lux: number, hours: number, days: number): bigint => m(lux) * m(hours) * BigInt(days);
  let u = 0n;
  for (const p of f.policies) u += m(p.allowanceLuxHours) * 1000n;
  for (const h of f.historicalExposure) {
    if (h.luxHours !== undefined) u += m(h.luxHours) * 1000n;
    else if (h.lux !== undefined && h.hoursPerDay !== undefined && h.days !== undefined) u += lh(h.lux, h.hoursPerDay, h.days);
    u += m(h.uncertaintyLuxHours ?? 0) * 1000n;
  }
  for (const r of f.reservations) u += lh(r.lux, r.hoursPerDay, r.days);
  let space = 1n;
  for (const x of f.exhibitions.filter((e) => e.editable)) {
    const req = BigInt(Math.max(x.requestedDays, f.changeRequest?.exhibitionId === x.id ? (f.changeRequest.requestedDays ?? 0) : 0));
    const hours = [x.hoursPerDay, ...(x.hoursPerDayOptions ?? [])];
    const maxH = Math.max(...hours);
    space *= req * BigInt(hours.length);
    for (const role of x.roles) {
      u += m(Math.max(...role.luxOptions)) * m(maxH) * req;
      const n = BigInt(role.eligibleObjectIds.length);
      space *= (n + (role.allowRotation ? n * (n - 1n) : 0n)) * BigInt(role.luxOptions.length) + 1n;
    }
  }
  const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
  if (u > SAFE) {
    c.add('NUMERIC_RANGE', 'scenario', `Combined exposure values reach ${(u / MICRO).toString()} lux-hours, beyond the exactly supported ${(SAFE / MICRO).toString()} lux-hours.`);
  }
  if (space > SAFE) {
    c.add('NUMERIC_RANGE', 'exhibitions', 'The decision space is too large to account for exactly; reduce eligible objects, options or the duration range.');
  }
}

function normalize(file: ScenarioFile, asOfDay: number, c: Checker, periodEnd: number): ParseResult {
  const exhibitions = new Map(file.exhibitions.map((x) => [x.id, x]));

  // ---- revisions: latest revision per lineage; locked lineages cannot be changed
  const byLineage = new Map<string, Reservation[]>();
  for (const r of file.reservations) {
    const list = byLineage.get(r.lineageId) ?? [];
    list.push(r);
    byLineage.set(r.lineageId, list);
  }
  const effective: Reservation[] = [];
  for (const lineageId of [...byLineage.keys()].sort(cmp)) {
    const revs = byLineage.get(lineageId)!.slice().sort((a, b) => a.revision - b.revision);
    const lockedIdx = revs.findIndex((r) => r.status === 'locked');
    if (lockedIdx >= 0) {
      const locked = revs[lockedIdx]!;
      for (const later of revs.slice(lockedIdx + 1)) {
        if (!sameCommitment(locked, later)) {
          c.add('LOCKED_COMMITMENT_CHANGE', `reservations.${later.id}`, `Reservation "${later.id}" changes locked commitment lineage "${lineageId}" (locked in "${locked.id}"). Locked commitments must be unlocked outside the solver.`);
        }
      }
    }
    const latest = revs[revs.length - 1]!;
    if (latest.status !== 'cancelled') effective.push(latest);
  }

  // ---- change request
  const requested = new Map<string, number>();
  const cr = file.changeRequest;
  if (cr !== undefined && cr !== null) {
    const ex = exhibitions.get(cr.exhibitionId);
    if (!ex) c.add('UNKNOWN_REFERENCE', 'changeRequest.exhibitionId', `Unknown exhibition "${cr.exhibitionId}".`);
    else {
      if (!ex.editable) c.add('LOCKED_COMMITMENT_CHANGE', 'changeRequest', `Exhibition "${ex.id}" is ${ex.status} and not editable; the change cannot be applied.`);
      if (cr.baseRevision !== ex.revision) c.add('STALE_REVISION', 'changeRequest.baseRevision', `Change "${cr.id}" was made against revision ${cr.baseRevision}, but exhibition "${ex.id}" is at revision ${ex.revision}. Reload and re-apply.`);
      if (cr.requestedDays !== undefined && c.num(cr.requestedDays, 'changeRequest.requestedDays', { int: true, min: 1, max: BOUNDS.maxDays })) {
        const end = parseDay(ex.start)! + cr.requestedDays - 1;
        if (end > periodEnd) {
          c.add('ACCOUNTING_PERIOD', 'changeRequest.requestedDays', `${cr.requestedDays} days from ${ex.start} ends after the accounting period; exposure in another period cannot be combined with this allowance.`);
        } else requested.set(ex.id, cr.requestedDays);
      }
    }
  }

  // ---- editable exhibitions
  const editable: NExhibition[] = [];
  const replaced: string[] = [];
  for (const ex of [...file.exhibitions].filter((x) => x.editable).sort((a, b) => cmp(a.id, b.id))) {
    const own = effective.filter((r) => r.exhibitionId === ex.id);
    for (const r of own) {
      if (r.status === 'locked' || r.status === 'approved') {
        c.add('INVALID_EDITABLE', `reservations.${r.id}`, `Editable exhibition "${ex.id}" contains ${r.status} reservation "${r.id}"; approved commitments cannot be replaced.`);
      }
      replaced.push(r.id);
    }
    const original = new Map<string, CandidateAssignment>();
    for (const role of ex.roles) {
      const rs = own.filter((r) => r.roleId === role.id).sort((a, b) => a.start.localeCompare(b.start) || cmp(a.id, b.id));
      for (const r of rs) {
        if (!role.eligibleObjectIds.includes(r.objectId)) {
          c.add('UNKNOWN_REFERENCE', `reservations.${r.id}`, `Object "${r.objectId}" is not eligible for role "${role.id}".`);
        }
      }
      if (rs.length === 0) original.set(role.id, { roleId: role.id, kind: 'vacant' });
      else if (rs.length === 1) original.set(role.id, { roleId: role.id, kind: 'single', objectId: rs[0]!.objectId, lux: rs[0]!.lux });
      else if (rs.length === 2) original.set(role.id, { roleId: role.id, kind: 'rotation', firstObjectId: rs[0]!.objectId, secondObjectId: rs[1]!.objectId, lux: rs[0]!.lux });
      else c.add('TYPE', `exhibitions.${ex.id}.roles.${role.id}`, 'At most two reservations (one rotation) per role are supported.');
    }
    const req = requested.get(ex.id) ?? ex.requestedDays;
    const minDays = Math.min(ex.minDays ?? req, req);
    const step = ex.dayStep ?? 1;
    const dayOptions: number[] = [];
    for (let d = req; d >= minDays; d -= step) dayOptions.push(d);
    const hoursOptions = [...new Set(ex.hoursPerDayOptions ?? [ex.hoursPerDay])].sort((a, b) => b - a);
    editable.push({ src: ex, startDay: parseDay(ex.start)!, requestedDays: req, dayOptions, hoursOptions, original });
  }
  if (c.issues.length > 0) return { ok: false, issues: c.issues };

  // ---- objects
  const objects = new Map<string, NObject>();
  for (const o of file.objects) {
    const policy = o.policyId === undefined ? null : (file.policies.find((p) => p.id === o.policyId) ?? null);
    const policyNote = policy ? null : o.policyId === undefined ? 'no exposure policy is assigned' : `policy "${o.policyId}" is not defined`;
    let lower: MicroLuxHours = ZERO;
    let upper: MicroLuxHours | null = ZERO;
    const missing: string[] = [];
    const estimated: string[] = [];
    for (const h of file.historicalExposure.filter((x) => x.objectId === o.id)) {
      const v =
        h.luxHours !== undefined
          ? fromLuxHours(h.luxHours)
          : h.lux !== undefined && h.hoursPerDay !== undefined && h.days !== undefined
            ? exposure(h.lux, h.hoursPerDay, h.days)
            : null;
      if (v === null) {
        missing.push(h.id);
        upper = null;
        continue;
      }
      if (h.quality === 'estimated') {
        const u = fromLuxHours(h.uncertaintyLuxHours ?? 0);
        estimated.push(h.id);
        lower = add(lower, Math.max(0, v - u) as MicroLuxHours);
        if (upper !== null) upper = add(upper, add(v, u));
      } else {
        lower = add(lower, v);
        if (upper !== null) upper = add(upper, v);
      }
    }
    let histNote: string | null = null;
    if (missing.length > 0) histNote = `records ${missing.sort().join(', ')} lack lux-hours or the parameters to compute them`;
    else if (!o.exposureHistoryComplete) histNote = 'the exposure history is not marked complete';
    if (!o.exposureHistoryComplete) upper = null;
    if (histNote === null && estimated.length > 0) histNote = `records ${estimated.sort().join(', ')} are estimates with stated uncertainty`;

    const rs = file.loanRestrictions.filter((r) => r.objectId === o.id);
    const luxCaps = [policy?.maxLux, ...rs.flatMap((r) => (r.kind === 'MAX_LUX' ? [r.lux] : []))].filter((x): x is number => x !== undefined);
    const capSources: [number, string][] = [
      ...rs.flatMap((r): [number, string][] => (r.kind === 'MAX_LUX' ? [[r.lux, `loan restriction ${r.id}`]] : [])),
      ...(policy?.maxLux !== undefined ? [[policy.maxLux, `policy ${policy.id}`] as [number, string]] : []),
    ].sort((a, b) => a[0] - b[0]);
    const dayCaps = [policy?.maxContinuousDays, ...rs.flatMap((r) => (r.kind === 'MAX_DISPLAY_DAYS' ? [r.days] : []))].filter((x): x is number => x !== undefined);
    objects.set(o.id, {
      id: o.id,
      title: o.title,
      policy,
      policyNote,
      allowance: policy ? fromLuxHours(policy.allowanceLuxHours) : null,
      histLower: lower,
      histUpper: upper,
      histNote,
      minLux: policy?.minLux ?? 0,
      maxLux: luxCaps.length ? Math.min(...luxCaps) : null,
      maxLuxSource: capSources[0]?.[1] ?? null,
      maxDays: dayCaps.length ? Math.min(...dayCaps) : null,
      excludedVenues: new Set(rs.flatMap((r) => (r.kind === 'EXCLUDED_VENUE' ? [r.venueId] : []))),
      unavailable: file.availability
        .filter((a) => a.objectId === o.id)
        .map((a) => ({ id: a.id, startDay: parseDay(a.start)!, endDay: parseDay(a.endInclusive)!, reason: a.reason }))
        .sort((a, b) => a.startDay - b.startDay || cmp(a.id, b.id)),
    });
  }

  // ---- fixed uses: every effective commitment not owned by an editable exhibition
  const editableIds = new Set(editable.map((e) => e.src.id));
  const fixed = effective.filter((r) => !editableIds.has(r.exhibitionId)).sort((a, b) => cmp(a.id, b.id));
  const fixedUses: NUse[] = fixed.map((r) => {
    const startDay = parseDay(r.start)!;
    const remaining = Math.max(0, r.days - Math.max(0, asOfDay - startDay));
    return {
      objectId: r.objectId,
      exhibitionId: r.exhibitionId,
      roleId: r.roleId,
      venueId: exhibitions.get(r.exhibitionId)!.venueId,
      startDay,
      days: r.days,
      lux: r.lux,
      hoursPerDay: r.hoursPerDay,
      q: remaining === 0 ? ZERO : exposure(r.lux, r.hoursPerDay, remaining),
      source: 'fixed',
      reservationId: r.id,
    };
  });
  const preserved: PreservedCommitment[] = fixed.map((r) => ({
    reservationId: r.id,
    lineageId: r.lineageId,
    status: r.status as ReservationStatus,
    exhibitionId: r.exhibitionId,
    objectId: r.objectId,
  }));

  return {
    ok: true,
    scenario: {
      file,
      asOfDay,
      objects,
      exhibitions,
      editable,
      fixedUses,
      preserved,
      replacedReservationIds: replaced.sort(),
      limits: { ...DEFAULT_LIMITS, ...(file.solver ?? {}) },
    },
  };
}

function sameCommitment(a: Reservation, b: Reservation): boolean {
  return (
    a.objectId === b.objectId &&
    a.exhibitionId === b.exhibitionId &&
    a.roleId === b.roleId &&
    a.start === b.start &&
    a.days === b.days &&
    a.lux === b.lux &&
    a.hoursPerDay === b.hoursPerDay &&
    b.status === 'locked'
  );
}

export type { ExhibitionRole };
