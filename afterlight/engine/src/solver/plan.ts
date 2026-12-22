import { exposure, sub, toLuxHours, type MicroLuxHours } from '../quantity.js';
import { ALLOWANCE_CODES, allowanceViolation, overlapViolation, sumQ, useViolations } from './constraints.js';
import type {
  AssignmentChange,
  CandidateAssignment,
  CandidatePlan,
  ConstraintViolation,
  ExhibitionDecision,
  ExhibitionOutcome,
  ObjectExposure,
  PlanEvaluation,
  PlanResolution,
  RankKey,
} from './model.js';
import type { NExhibition, NormalizedScenario, NUse } from './scenario.js';
import { validateDecisions } from './decisions.js';

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function assignmentLabel(a: CandidateAssignment): string {
  switch (a.kind) {
    case 'single':
      return `${a.objectId}@${a.lux}`;
    case 'rotation':
      return `${a.firstObjectId}>${a.secondObjectId}@${a.lux}`;
    case 'vacant':
      return 'vacant';
  }
}

export function decisionId(d: ExhibitionDecision): string {
  return `${d.exhibitionId}:d${d.days}h${d.hoursPerDay}[${d.assignments.map((a) => `${a.roleId}=${assignmentLabel(a)}`).join(',')}]`;
}

export function planOf(decisions: readonly ExhibitionDecision[]): CandidatePlan {
  const sorted = [...decisions].sort((a, b) => cmpStr(a.exhibitionId, b.exhibitionId));
  return { id: sorted.map(decisionId).join(';'), decisions: sorted };
}

/** Display windows produced by one role assignment. Rotation: first object ⌈d/2⌉ days, then second ⌊d/2⌋. */
export function assignmentUses(ex: NExhibition, days: number, hours: number, a: CandidateAssignment): NUse[] {
  const base = { exhibitionId: ex.src.id, roleId: a.roleId, venueId: ex.src.venueId, hoursPerDay: hours, source: 'plan' as const };
  if (a.kind === 'vacant') return [];
  if (a.kind === 'single') {
    return [{ ...base, objectId: a.objectId, startDay: ex.startDay, days, lux: a.lux, q: exposure(a.lux, hours, days) }];
  }
  const first = Math.ceil(days / 2);
  const second = days - first;
  const uses: NUse[] = [{ ...base, objectId: a.firstObjectId, startDay: ex.startDay, days: first, lux: a.lux, q: exposure(a.lux, hours, first) }];
  if (second > 0) uses.push({ ...base, objectId: a.secondObjectId, startDay: ex.startDay + first, days: second, lux: a.lux, q: exposure(a.lux, hours, second) });
  return uses;
}

function objectsOf(a: CandidateAssignment): string[] {
  return a.kind === 'single' ? [a.objectId] : a.kind === 'rotation' ? [a.firstObjectId, a.secondObjectId] : [];
}

/**
 * Changed decisions vs. the original proposal (duration is ranked separately):
 *  +1 if hours/day changed;
 *  per role: max(objects added, objects removed) + 1 if the display form changed
 *  (single ↔ rotation ↔ vacant) + 1 if lux changed.
 *  +1 if a rotation keeps the same two objects but reverses their order (audit P1-3:
 *  A>B → B>A changes which object is shown when, so it is a change, not a no-op).
 * So a like-for-like substitution costs 1 and a rotation introducing one object costs 2.
 */
export function countChanges(ex: NExhibition, d: ExhibitionDecision): number {
  let n = d.hoursPerDay !== ex.src.hoursPerDay ? 1 : 0;
  for (const a of d.assignments) {
    const o = ex.original.get(a.roleId) ?? { roleId: a.roleId, kind: 'vacant' as const };
    const before = objectsOf(o);
    const after = objectsOf(a);
    const added = after.filter((x) => !before.includes(x)).length;
    const removed = before.filter((x) => !after.includes(x)).length;
    n += Math.max(added, removed) + (o.kind !== a.kind ? 1 : 0);
    if (o.kind === 'rotation' && a.kind === 'rotation' && added === 0 && removed === 0 && o.firstObjectId !== a.firstObjectId) n += 1;
    if (a.kind !== 'vacant' && o.kind !== 'vacant' && a.lux !== o.lux) n += 1;
  }
  return n;
}

/**
 * Ranking (lexicographic, documented in SOLVER_SPECIFICATION.md):
 *  1. ALL_RESOLVED before CHANGE_ONLY (hard constraints across all exhibitions)
 *  2. smaller duration shortfall vs. requested (preserve requested duration)
 *  3. fewer changed decisions (minimise unnecessary change)
 *  4. larger minimum conservative headroom among objects the plan uses
 *  5. smaller total exposure added by the plan
 *  6. plan id (code-unit order)
 * Locked/approved commitments are hard constraints, so every ranked plan preserves them all.
 */
export function compareRanked(
  a: { resolution: PlanResolution; rank: RankKey; id: string },
  b: { resolution: PlanResolution; rank: RankKey; id: string },
): number {
  const r = (x: PlanResolution) => (x === 'ALL_RESOLVED' ? 0 : 1);
  return (
    r(a.resolution) - r(b.resolution) ||
    a.rank.durationShortfallDays - b.rank.durationShortfallDays ||
    a.rank.changes - b.rank.changes ||
    b.rank.minHeadroomLuxHours - a.rank.minHeadroomLuxHours ||
    a.rank.totalProposedLuxHours - b.rank.totalProposedLuxHours ||
    cmpStr(a.id, b.id)
  );
}

export function originalDecision(ex: NExhibition, days = ex.requestedDays): ExhibitionDecision {
  return {
    exhibitionId: ex.src.id,
    days,
    hoursPerDay: ex.src.hoursPerDay,
    assignments: ex.src.roles.map((role) => ex.original.get(role.id) ?? { roleId: role.id, kind: 'vacant' as const }),
  };
}

/** Violations among fixed commitments alone (independent of any plan). */
export function baselineViolations(s: NormalizedScenario): ConstraintViolation[] {
  return collectViolations(s, []);
}

function collectViolations(s: NormalizedScenario, planUses: readonly NUse[]): ConstraintViolation[] {
  const out: ConstraintViolation[] = [];
  const all = [...s.fixedUses, ...planUses];
  const byObject = new Map<string, NUse[]>();
  for (const u of all) {
    const list = byObject.get(u.objectId) ?? [];
    list.push(u);
    byObject.set(u.objectId, list);
  }
  for (const objectId of [...byObject.keys()].sort(cmpStr)) {
    const o = s.objects.get(objectId)!;
    const uses = byObject.get(objectId)!;
    for (const u of uses) out.push(...useViolations(o, u));
    for (let i = 0; i < uses.length; i++) {
      for (let j = i + 1; j < uses.length; j++) {
        const v = overlapViolation(uses[i]!, uses[j]!);
        if (v) out.push(v);
      }
    }
    const a = allowanceViolation(o, uses, sumQ(uses));
    if (a) out.push(a);
  }
  // Required roles in fixed exhibitions must be covered by a commitment.
  const editableIds = new Set(s.editable.map((e) => e.src.id));
  for (const ex of [...s.exhibitions.values()].sort((a, b) => cmpStr(a.id, b.id))) {
    if (editableIds.has(ex.id)) continue;
    for (const role of ex.roles) {
      if (role.required && !s.fixedUses.some((u) => u.exhibitionId === ex.id && u.roleId === role.id)) {
        out.push({ code: 'REQUIRED_ROLE_UNFILLED', severity: 'blocking', exhibitionIds: [ex.id], preExisting: true, message: `${ex.id}: required role "${role.label}" has no commitment.` });
      }
    }
  }
  return out;
}

/**
 * Full, from-scratch evaluation of any plan (solver output or user-specified).
 * Input is untrusted: it is validated first (audit P0-1). An invalid decision set is
 * returned as REJECTED with INVALID_DECISION violations and is never ranked.
 */
export function evaluatePlan(s: NormalizedScenario, input: unknown): PlanEvaluation {
  const v = validateDecisions(s, input);
  if (!v.ok) return invalidEvaluation(s, v.issues);
  return evaluateValid(s, v.decisions);
}

function invalidEvaluation(s: NormalizedScenario, issues: readonly import('./model.js').DecisionIssue[]): PlanEvaluation {
  const violations: ConstraintViolation[] = issues.map((i) => ({
    code: 'INVALID_DECISION',
    decisionIssue: i.code,
    severity: 'blocking',
    exhibitionIds: [],
    preExisting: false,
    message: `${i.message} (${i.path})`,
  }));
  return {
    plan: { id: 'INVALID', decisions: [] },
    resolution: 'REJECTED',
    resolvesAllAffectedExhibitions: false,
    changedAssignments: [],
    durationChanges: [],
    preservedCommitments: s.preserved,
    replacedReservationIds: s.replacedReservationIds,
    exposure: [],
    violations,
    exhibitions: [...s.exhibitions.keys()].sort(cmpStr).map((id) => ({ exhibitionId: id, affected: false, status: 'ok' as const })),
    explanation: ['Rejected: the supplied decisions are not a valid plan for this scenario.', ...violations.map((x) => x.message)],
    rank: null,
  };
}

function evaluateValid(s: NormalizedScenario, decisions: readonly ExhibitionDecision[]): PlanEvaluation {
  const plan = planOf(decisions);
  const violations: ConstraintViolation[] = [];
  const planUses: NUse[] = [];
  const decided = new Map(plan.decisions.map((d) => [d.exhibitionId, d]));
  let shortfall = 0;
  let changes = 0;
  const changed: AssignmentChange[] = [];
  const durationChanges: PlanEvaluation['durationChanges'][number][] = [];

  for (const ex of s.editable) {
    const d = decided.get(ex.src.id) ?? originalDecision(ex);
    shortfall += Math.max(0, ex.requestedDays - d.days);
    changes += countChanges(ex, d);
    if (d.days !== ex.requestedDays) durationChanges.push({ exhibitionId: ex.src.id, requestedDays: ex.requestedDays, plannedDays: d.days });
    for (const role of ex.src.roles) {
      const a = d.assignments.find((x) => x.roleId === role.id) ?? { roleId: role.id, kind: 'vacant' as const };
      const o = ex.original.get(role.id) ?? { roleId: role.id, kind: 'vacant' as const };
      if (assignmentLabel(a) !== assignmentLabel(o)) changed.push({ exhibitionId: ex.src.id, roleId: role.id, from: assignmentLabel(o), to: assignmentLabel(a) });
      if (a.kind === 'vacant' && role.required) {
        violations.push({ code: 'REQUIRED_ROLE_UNFILLED', severity: 'blocking', exhibitionIds: [ex.src.id], preExisting: false, message: `${ex.src.id}: required role "${role.label}" is left vacant.` });
      }
      for (const obj of objectsOf(a)) {
        if (!role.eligibleObjectIds.includes(obj)) {
          violations.push({ code: 'INELIGIBLE_OBJECT', severity: 'blocking', objectId: obj, exhibitionIds: [ex.src.id], preExisting: false, message: `${obj} is not an eligible substitute for role "${role.label}" in ${ex.src.id}.` });
        }
      }
      if (a.kind !== 'vacant' && !role.luxOptions.includes(a.lux)) {
        violations.push({ code: 'LUX_OUT_OF_RANGE', severity: 'blocking', exhibitionIds: [ex.src.id], preExisting: false, message: `${a.lux} lux is not a permitted level for role "${role.label}" in ${ex.src.id}.` });
      }
      planUses.push(...assignmentUses(ex, d.days, d.hoursPerDay, a));
    }
  }
  violations.push(...collectViolations(s, planUses));

  const touched = new Set(planUses.map((u) => u.objectId));
  const exposureRows: ObjectExposure[] = [];
  let minHead: MicroLuxHours | null = null;
  const allObjects = new Set([...touched, ...s.fixedUses.map((u) => u.objectId)]);
  for (const id of [...allObjects].sort(cmpStr)) {
    const o = s.objects.get(id)!;
    const fixedQ = sumQ(s.fixedUses.filter((u) => u.objectId === id));
    const planQ = sumQ(planUses.filter((u) => u.objectId === id));
    const need = (fixedQ + planQ) as MicroLuxHours;
    const head = o.allowance !== null && o.histUpper !== null ? sub(sub(o.allowance, o.histUpper), need) : null;
    if (touched.has(id) && head !== null) minHead = minHead === null || head < minHead ? head : minHead;
    exposureRows.push({
      objectId: id,
      allowanceLuxHours: o.allowance === null ? null : toLuxHours(o.allowance),
      historicalLuxHours: { lower: toLuxHours(o.histLower), upper: o.histUpper === null ? null : toLuxHours(o.histUpper) },
      remainingLuxHours: {
        worstCase: o.allowance === null || o.histUpper === null ? null : toLuxHours(sub(o.allowance, o.histUpper)),
        bestCase: o.allowance === null ? null : toLuxHours(sub(o.allowance, o.histLower)),
      },
      committedLuxHours: toLuxHours(fixedQ),
      proposedLuxHours: toLuxHours(planQ),
      combinedLuxHours: toLuxHours(need),
      headroomLuxHours: head === null ? null : toLuxHours(head),
    });
  }

  // Allowance problems on objects the plan touches belong to the plan, not the baseline.
  const attributed = violations.map((v) =>
    v.preExisting && ALLOWANCE_CODES.has(v.code) && v.objectId !== undefined && touched.has(v.objectId) ? { ...v, preExisting: false } : v,
  );
  const own = attributed.filter((v) => !v.preExisting);
  const resolution: PlanResolution = own.some((v) => v.severity === 'blocking')
    ? 'REJECTED'
    : own.some((v) => v.severity === 'indeterminate')
      ? 'INDETERMINATE'
      : attributed.some((v) => v.preExisting)
        ? 'CHANGE_ONLY'
        : 'ALL_RESOLVED';

  const affected = new Set<string>([...s.editable.map((e) => e.src.id), ...s.fixedUses.filter((u) => touched.has(u.objectId)).map((u) => u.exhibitionId)]);
  const exhibitions: ExhibitionOutcome[] = [...s.exhibitions.keys()].sort(cmpStr).map((id) => {
    const vs = attributed.filter((v) => v.exhibitionIds.includes(id));
    return {
      exhibitionId: id,
      affected: affected.has(id),
      status: vs.some((v) => v.severity === 'blocking') ? 'violated' : vs.length > 0 ? 'indeterminate' : 'ok',
    };
  });

  const rank: RankKey | null =
    resolution === 'ALL_RESOLVED' || resolution === 'CHANGE_ONLY'
      ? { durationShortfallDays: shortfall, changes, minHeadroomLuxHours: minHead === null ? 0 : toLuxHours(minHead), totalProposedLuxHours: toLuxHours(sumQ(planUses)) }
      : null;

  return {
    plan,
    resolution,
    resolvesAllAffectedExhibitions: resolution === 'ALL_RESOLVED',
    changedAssignments: changed,
    durationChanges,
    preservedCommitments: s.preserved,
    replacedReservationIds: s.replacedReservationIds,
    exposure: exposureRows,
    violations: attributed,
    exhibitions,
    explanation: explain(s, resolution, attributed, changed, durationChanges, exposureRows, touched),
    rank,
  };
}

function explain(
  s: NormalizedScenario,
  resolution: PlanResolution,
  violations: readonly ConstraintViolation[],
  changed: readonly AssignmentChange[],
  durations: PlanEvaluation['durationChanges'],
  rows: readonly ObjectExposure[],
  touched: ReadonlySet<string>,
): string[] {
  const lines: string[] = [];
  const locked = s.preserved.filter((p) => p.status === 'locked').length;
  if (resolution === 'REJECTED' || resolution === 'INDETERMINATE') {
    lines.push(resolution === 'REJECTED' ? 'Rejected:' : 'Cannot be decided reliably:');
    for (const v of violations.filter((x) => !x.preExisting)) lines.push(v.message);
    return lines;
  }
  lines.push(`Preserves all ${s.preserved.length} existing commitments (${locked} locked).`);
  for (const d of durations) lines.push(`${d.exhibitionId}: duration ${d.plannedDays} days instead of the requested ${d.requestedDays}.`);
  if (durations.length === 0) lines.push('Keeps the requested duration.');
  for (const c of changed) lines.push(`${c.exhibitionId} / ${c.roleId}: ${c.from} → ${c.to}.`);
  const tight = rows.filter((r) => touched.has(r.objectId) && r.headroomLuxHours !== null).sort((a, b) => a.headroomLuxHours! - b.headroomLuxHours!)[0];
  if (tight) lines.push(`Lowest remaining headroom: ${tight.objectId} with ${tight.headroomLuxHours!.toLocaleString('en-US')} lux-hours.`);
  if (resolution === 'CHANGE_ONLY') {
    lines.push('Locally feasible only — pre-existing problems remain elsewhere:');
    for (const v of violations.filter((x) => x.preExisting)) lines.push(v.message);
  } else {
    lines.push('All affected exhibitions are resolved under the configured constraints.');
  }
  return lines;
}
