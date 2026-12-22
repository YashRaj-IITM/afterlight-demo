import { add, sub, toLuxHours, ZERO, type MicroLuxHours } from '../quantity.js';
import { ALLOWANCE_CODES, allowanceState, allowanceViolation, overlapViolation, useBlocked, useViolations } from './constraints.js';
import { windowsOverlap } from '../dates.js';
import type {
  CandidateAssignment,
  ConstraintViolation,
  ExhibitionDecision,
  PlanEvaluation,
  PlanResolution,
  RankKey,
  RejectedSample,
  SolverLimits,
  SolverResult,
  SolverStatus,
} from './model.js';
import {
  assignmentUses,
  baselineViolations,
  compareRanked,
  countChanges,
  decisionId,
  evaluatePlan,
  originalDecision,
} from './plan.js';
import type { NExhibition, NormalizedScenario, NUse } from './scenario.js';
import { referenceVerifyPlan } from './reference.js';

type Level =
  | { readonly kind: 'days'; readonly ex: number; readonly options: readonly number[] }
  | { readonly kind: 'hours'; readonly ex: number; readonly options: readonly number[] }
  | { readonly kind: 'role'; readonly ex: number; readonly role: number; readonly options: readonly CandidateAssignment[] };

/** All decision options for one role, in deterministic order: singles, rotations, vacant; lux descending. */
export function roleOptions(ex: NExhibition, roleIndex: number): CandidateAssignment[] {
  const role = ex.src.roles[roleIndex]!;
  const lux = [...new Set(role.luxOptions)].sort((a, b) => b - a);
  const out: CandidateAssignment[] = [];
  for (const objectId of role.eligibleObjectIds) for (const l of lux) out.push({ roleId: role.id, kind: 'single', objectId, lux: l });
  if (role.allowRotation) {
    for (const a of role.eligibleObjectIds)
      for (const b of role.eligibleObjectIds)
        if (a !== b) for (const l of lux) out.push({ roleId: role.id, kind: 'rotation', firstObjectId: a, secondObjectId: b, lux: l });
  }
  if (!role.required) out.push({ roleId: role.id, kind: 'vacant' });
  return out;
}

export function buildLevels(s: NormalizedScenario): Level[] {
  const levels: Level[] = [];
  s.editable.forEach((ex, i) => {
    levels.push({ kind: 'days', ex: i, options: ex.dayOptions });
    levels.push({ kind: 'hours', ex: i, options: ex.hoursOptions });
    ex.src.roles.forEach((_, r) => levels.push({ kind: 'role', ex: i, role: r, options: roleOptions(ex, r) }));
  });
  return levels;
}

export function searchSpaceSize(s: NormalizedScenario): number {
  return buildLevels(s).reduce((n, l) => n * l.options.length, 1);
}

interface Leaf {
  readonly decisions: ExhibitionDecision[];
  readonly id: string;
  readonly resolution: PlanResolution;
  readonly rank: RankKey;
}

const nowMs = (): number => performance.now();

/**
 * Bounded depth-first search with sound pruning.
 *
 * Every hard constraint is monotone in the set of display windows (adding a
 * window can only add exposure, overlaps or rule breaches), so a blocking
 * violation in a partial plan holds for every completion and the subtree can
 * be discarded. Pruned subtrees are counted, so completeness is checked
 * exactly: complete ⇔ leaves evaluated + candidates pruned = search-space size.
 */
export function solve(s: NormalizedScenario, override: SolverLimits = {}): SolverResult {
  const limits = { ...s.limits, ...override };
  const started = nowMs();
  const levels = buildLevels(s);
  const suffix: number[] = new Array(levels.length + 1).fill(1);
  for (let i = levels.length - 1; i >= 0; i--) suffix[i] = suffix[i + 1]! * levels[i]!.options.length;
  const total = suffix[0]!;

  const baseline = baselineViolations(s);
  const ledger = new Map<string, NUse[]>();
  const need = new Map<string, MicroLuxHours>();
  const push = (u: NUse): void => {
    const list = ledger.get(u.objectId);
    if (list) list.push(u);
    else ledger.set(u.objectId, [u]);
    need.set(u.objectId, add(need.get(u.objectId) ?? ZERO, u.q));
  };
  for (const u of s.fixedUses) push(u);
  // Baseline problems that a plan cannot remove vs. allowance problems a plan "takes over" by touching the object.
  const baselineFixedCount = baseline.filter((v) => !(ALLOWANCE_CODES.has(v.code) && v.objectId !== undefined)).length;
  const baselineAllowanceObjects = [...new Set(baseline.filter((v) => ALLOWANCE_CODES.has(v.code) && v.objectId !== undefined).map((v) => v.objectId!))];
  let planQ = ZERO;

  const days: number[] = new Array(s.editable.length).fill(0);
  const hours: number[] = new Array(s.editable.length).fill(0);
  const assigns: CandidateAssignment[][] = s.editable.map(() => []);
  const touchedCount = new Map<string, number>();

  let nodes = 0;
  let leaves = 0;
  let pruned = 0;
  let stoppedBy: SolverResult['stoppedBy'] = 'none';
  const counts = { allResolved: 0, changeOnly: 0, indeterminate: 0, rejected: 0 };
  const best: Leaf[] = [];
  const indeterminate: ExhibitionDecision[][] = [];
  const rejectedSamples: RejectedSample[] = [];
  const seenRejections = new Set<string>();

  const decisionsNow = (upToEx: number): ExhibitionDecision[] =>
    s.editable.slice(0, upToEx + 1).map((ex, i) => ({ exhibitionId: ex.src.id, days: days[i]!, hoursPerDay: hours[i]!, assignments: assigns[i]!.slice() }));

  const recordRejection = (level: number, explain: () => ConstraintViolation[]): void => {
    pruned += suffix[level + 1]!;
    counts.rejected += suffix[level + 1]!;
    if (rejectedSamples.length >= limits.maxRejectedSamples) return;
    const violations = explain();
    const key = violations.map((v) => v.message).join('|');
    if (seenRejections.has(key)) return;
    seenRejections.add(key);
    const l = levels[level]!;
    const partial = decisionsNow(l.ex).map(decisionId).join(';');
    rejectedSamples.push({ partialPlanId: partial, candidatesCovered: suffix[level + 1]!, violations, explanation: violations.map((v) => v.message) });
  };

  const leaf = (): void => {
    leaves++;
    let indet = false;
    let shortfall = 0;
    let changes = 0;
    let minHead: MicroLuxHours | null = null;
    for (const id of touchedCount.keys()) {
      const o = s.objects.get(id)!;
      if (allowanceState(o, need.get(id)!) === 2) indet = true;
      if (o.allowance !== null && o.histUpper !== null) {
        const h = sub(sub(o.allowance, o.histUpper), need.get(id)!);
        minHead = minHead === null || h < minHead ? h : minHead;
      }
    }
    if (indet) {
      counts.indeterminate++;
      if (indeterminate.length < limits.topK) indeterminate.push(decisionsNow(s.editable.length - 1));
      return;
    }
    s.editable.forEach((ex, i) => {
      shortfall += ex.requestedDays - days[i]!;
      changes += countChanges(ex, { exhibitionId: ex.src.id, days: days[i]!, hoursPerDay: hours[i]!, assignments: assigns[i]! });
    });
    const resolution: PlanResolution =
      baselineFixedCount > 0 || baselineAllowanceObjects.some((id) => !touchedCount.has(id)) ? 'CHANGE_ONLY' : 'ALL_RESOLVED';
    if (resolution === 'ALL_RESOLVED') counts.allResolved++;
    else counts.changeOnly++;
    const rank: RankKey = {
      durationShortfallDays: shortfall,
      changes,
      minHeadroomLuxHours: minHead === null ? 0 : toLuxHours(minHead),
      totalProposedLuxHours: toLuxHours(planQ),
    };
    // Cheap reject: strictly worse than the K-th plan on everything except the id tie-break.
    if (best.length >= limits.topK && compareRanked({ resolution, rank, id: '' }, { ...best[best.length - 1]!, id: '' }) > 0) return;
    const decisions = decisionsNow(s.editable.length - 1);
    const entry: Leaf = { decisions, id: decisions.map(decisionId).join(';'), resolution, rank };
    // keep the top-K in rank order (binary insertion)
    let lo = 0;
    let hi = best.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareRanked(best[mid]!, entry) <= 0) lo = mid + 1;
      else hi = mid;
    }
    if (lo < limits.topK) {
      best.splice(lo, 0, entry);
      if (best.length > limits.topK) best.pop();
    }
  };

  const dfs = (level: number): boolean => {
    if (level === levels.length) {
      leaf();
      return true;
    }
    const l = levels[level]!;
    for (const option of l.options) {
      nodes++;
      if (nodes > limits.maxNodes) {
        stoppedBy = 'maxNodes';
        return false;
      }
      if ((nodes & 63) === 0 && nowMs() - started > limits.timeLimitMs) {
        stoppedBy = 'timeLimit';
        return false;
      }
      if (l.kind === 'days') {
        days[l.ex] = option as number;
        if (!dfs(level + 1)) return false;
        continue;
      }
      if (l.kind === 'hours') {
        hours[l.ex] = option as number;
        if (!dfs(level + 1)) return false;
        continue;
      }
      const a = option as CandidateAssignment;
      const ex = s.editable[l.ex]!;
      if (a.kind === 'rotation' && days[l.ex]! < 2) {
        // A rotation over one day would leave the second object an empty interval (audit P0-1).
        assigns[l.ex]!.push(a);
        recordRejection(level, () => [
          { code: 'INVALID_DECISION', decisionIssue: 'ROTATION_TOO_SHORT', severity: 'blocking', exhibitionIds: [ex.src.id], preExisting: false, message: `${ex.src.id}: a rotation needs at least 2 display days.` },
        ]);
        assigns[l.ex]!.pop();
        continue;
      }
      const uses = assignmentUses(ex, days[l.ex]!, hours[l.ex]!, a);
      assigns[l.ex]!.push(a);
      // apply
      for (const u of uses) {
        push(u);
        planQ = add(planQ, u.q);
        touchedCount.set(u.objectId, (touchedCount.get(u.objectId) ?? 0) + 1);
      }
      // fast check of the constraints introduced by these windows (sound: all are monotone)
      let blocked = false;
      for (const u of uses) {
        const o = s.objects.get(u.objectId)!;
        if (useBlocked(o, u) || allowanceState(o, need.get(u.objectId)!) === 1) blocked = true;
        // Windows of one assignment are for distinct objects (rotation requires a ≠ b), so only `other === u` needs skipping.
        else for (const other of ledger.get(u.objectId)!) if (other !== u && windowsOverlap(u.startDay, u.days, other.startDay, other.days)) blocked = true;
        if (blocked) break;
      }
      let ok = true;
      if (blocked) {
        recordRejection(level, () => {
          const out: ConstraintViolation[] = [];
          for (const u of uses) {
            const o = s.objects.get(u.objectId)!;
            out.push(...useViolations(o, u));
            for (const other of ledger.get(u.objectId)!) {
              if (other === u) continue;
              const v = overlapViolation(u, other);
              if (v) out.push(v);
            }
          }
          for (const id of new Set(uses.map((u) => u.objectId))) {
            const v = allowanceViolation(s.objects.get(id)!, ledger.get(id)!, need.get(id)!);
            if (v && v.severity === 'blocking') out.push(v);
          }
          return out;
        });
      } else ok = dfs(level + 1);
      // undo
      for (const u of uses) {
        const list = ledger.get(u.objectId)!;
        list.splice(list.indexOf(u), 1);
        if (list.length === 0) ledger.delete(u.objectId);
        planQ = sub(planQ, u.q);
        const n = sub(need.get(u.objectId)!, u.q);
        if (ledger.has(u.objectId)) need.set(u.objectId, n);
        else need.delete(u.objectId);
        const t = touchedCount.get(u.objectId)! - 1;
        if (t === 0) touchedCount.delete(u.objectId);
        else touchedCount.set(u.objectId, t);
      }
      assigns[l.ex]!.pop();
      if (!ok) return false;
    }
    return true;
  };

  dfs(0);
  const complete = stoppedBy === 'none' && leaves + pruned === total;
  const elapsedMs = nowMs() - started;

  const alternatives: PlanEvaluation[] = best.map((b) => evaluatePlan(s, b.decisions));
  const asRequested = s.editable.length > 0 ? evaluatePlan(s, s.editable.map((ex) => originalDecision(ex))) : null;
  const independentCheck = crossCheck(s, [...(asRequested ? [asRequested] : []), ...alternatives]);
  const found = counts.allResolved > 0;
  const status: SolverStatus = found
    ? complete
      ? 'FEASIBLE_COMPLETE'
      : 'FEASIBLE_BOUNDED'
    : !complete
      ? 'SEARCH_INCOMPLETE'
      : counts.indeterminate > 0
        ? 'INDETERMINATE'
        : 'INFEASIBLE_PROVEN';

  const statement = {
    FEASIBLE_COMPLETE: `Searched all ${total} candidates. ${counts.allResolved} resolve every affected exhibition; the first alternative is the highest-ranked within this search space under the stated ranking.`,
    FEASIBLE_BOUNDED: `Stopped by ${stoppedBy} after covering ${leaves + pruned} of ${total} candidates. ${counts.allResolved} resolving plans found; better plans may exist in the unexamined part.`,
    SEARCH_INCOMPLETE: `Stopped by ${stoppedBy} after covering ${leaves + pruned} of ${total} candidates without finding a resolving plan. This is NOT proof that none exists.`,
    INDETERMINATE: `Searched all ${total} candidates. None is proven feasible, but ${counts.indeterminate} depend on missing or uncertain data, so infeasibility is not proven.`,
    INFEASIBLE_PROVEN: `Searched all ${total} candidates. No plan satisfies every hard constraint within this search space${counts.changeOnly > 0 ? ` (${counts.changeOnly} fix the change itself but leave pre-existing problems elsewhere)` : ''}.`,
  }[status];

  return {
    status,
    statement,
    searchSpaceSize: total,
    nodesVisited: nodes,
    leavesEvaluated: leaves,
    candidatesPrunedAsRejected: pruned,
    complete,
    stoppedBy,
    elapsedMs,
    counts,
    asRequested,
    alternatives,
    indeterminateSamples: indeterminate.map((d) => evaluatePlan(s, d)),
    rejectedSamples,
    baselineViolations: baseline,
    independentCheck,
  };
}

/** Re-checks each evaluated plan with the independent reference verifier (no shared code). */
function crossCheck(s: NormalizedScenario, evaluations: readonly PlanEvaluation[]): SolverResult['independentCheck'] {
  const disagreements: { planId: string; production: string; reference: string }[] = [];
  for (const e of evaluations) {
    const r = referenceVerifyPlan(s.file, e.plan.decisions);
    if (r.resolution !== e.resolution) disagreements.push({ planId: e.plan.id, production: e.resolution, reference: r.resolution });
  }
  return { checked: evaluations.length, agreed: evaluations.length - disagreements.length, disagreements };
}
