import { formatDay, requireDay, windowsOverlap } from './dates.js';
import { historicalExposure } from './exposure.js';
import {
  add,
  exposure,
  fromLuxHours,
  sub,
  sum,
  toLuxHours,
  ZERO,
  type MicroLuxHours,
} from './quantity.js';
import { findReservationOverlaps, futurePortion, resolveReservations, type ResolvedReservations } from './reservations.js';
import type {
  CandidatePlan,
  ConstraintViolation,
  Dataset,
  InputIssue,
  ObjectBudget,
  PlanEvaluation,
  PlanStatus,
  Reservation,
} from './types.js';
import { validateDataset, validatePlan } from './validation.js';

export interface EvaluationOptions {
  /** Count tentative reservations against the allowance. Default true (conservative). */
  readonly countTentative?: boolean;
}

/** Precomputed, plan-independent context. Build once per dataset. */
export interface EvaluationContext {
  readonly ds: Dataset;
  readonly asOfDay: number;
  readonly resolved: ResolvedReservations;
  readonly options: Required<EvaluationOptions>;
}

export function createContext(ds: Dataset, options: EvaluationOptions = {}): EvaluationContext {
  return {
    ds,
    asOfDay: requireDay(ds.asOf),
    resolved: resolveReservations(ds.reservations),
    options: { countTentative: options.countTentative ?? true },
  };
}

const lh = (q: MicroLuxHours): number => toLuxHours(q);
const fmt = (q: MicroLuxHours): string => `${lh(q).toLocaleString('en-US', { maximumFractionDigits: 3 })} lux-hours`;

/** Reservations that still count for an object, excluding lineages the plan replaces. */
function countedReservations(ctx: EvaluationContext, objectId: string, replaces: ReadonlySet<string>): Reservation[] {
  return ctx.resolved.effective.filter(
    (r) =>
      r.objectId === objectId &&
      !replaces.has(r.lineageId) &&
      (ctx.options.countTentative || r.status === 'confirmed'),
  );
}

export function evaluatePlan(ctx: EvaluationContext, plan: CandidatePlan): PlanEvaluation {
  const { ds } = ctx;
  const violations: ConstraintViolation[] = [];
  const budgets: ObjectBudget[] = [];
  const replaces = new Set(plan.replacesLineageIds);
  const planStart = requireDay(plan.start);
  const planLastDay = planStart + plan.days - 1;
  const exhibition = ds.exhibitions.find((e) => e.id === plan.exhibitionId);
  const overlaps = findReservationOverlaps(ctx.resolved.effective.filter((r) => !replaces.has(r.lineageId)));

  for (const placement of plan.placements) {
    const { objectId } = placement;
    const object = ds.objects.find((o) => o.id === objectId);
    if (!object) {
      violations.push({ code: 'UNKNOWN_OBJECT', severity: 'blocking', objectId, message: `Object ${objectId} is not in the dataset.` });
      continue;
    }

    // --- Eligibility and schedule -------------------------------------------------
    const policy = object.policyId === undefined ? undefined : ds.policies.find((p) => p.id === object.policyId);
    const luxCaps = [policy?.maxLux, object.restrictions?.maxLux].filter((v): v is number => v !== undefined);
    const luxCap = luxCaps.length > 0 ? Math.min(...luxCaps) : undefined;
    if (luxCap !== undefined && placement.lux > luxCap) {
      violations.push({
        code: 'LUX_LIMIT',
        severity: 'blocking',
        objectId,
        message: `${objectId}: ${placement.lux} lux exceeds the configured maximum of ${luxCap} lux.`,
      });
    }
    if (exhibition && object.restrictions?.excludedVenueIds?.includes(exhibition.venueId)) {
      violations.push({
        code: 'VENUE_RESTRICTED',
        severity: 'blocking',
        objectId,
        message: `${objectId}: restricted from venue ${exhibition.venueId}.`,
      });
    }
    const from = object.restrictions?.availableFrom;
    const until = object.restrictions?.availableUntil;
    if ((from !== undefined && planStart < requireDay(from)) || (until !== undefined && planLastDay > requireDay(until))) {
      violations.push({
        code: 'OUTSIDE_AVAILABILITY',
        severity: 'blocking',
        objectId,
        message: `${objectId}: display ${plan.start}–${formatDay(planLastDay)} falls outside availability ${from ?? '…'}–${until ?? '…'}.`,
      });
    }
    const counted = countedReservations(ctx, objectId, replaces);
    for (const r of counted) {
      // Any overlapping commitment that this plan does not explicitly replace is a
      // conflict, including one for the same exhibition (it would otherwise be double-counted).
      if (windowsOverlap(planStart, plan.days, requireDay(r.start), r.days)) {
        violations.push({
          code: 'SCHEDULE_OVERLAP',
          severity: 'blocking',
          objectId,
          message: `${objectId}: display window overlaps reservation ${r.lineageId} (${r.exhibitionId}, from ${r.start} for ${r.days} days).`,
        });
      }
    }
    for (const o of overlaps.filter((x) => x.objectId === objectId)) {
      violations.push({
        code: 'RESERVATION_CONFLICT',
        severity: 'warning',
        objectId,
        message: `${objectId}: existing reservations ${o.lineageIds[0]} and ${o.lineageIds[1]} overlap each other; both are counted.`,
      });
    }

    // --- Exposure budget --------------------------------------------------------
    const proposed = exposure(placement.lux, plan.hoursPerDay, plan.days);
    const reserved = sum(counted.map((r) => futurePortion(r, ctx.asOfDay)));
    const combined = add(proposed, reserved);

    if (!policy) {
      violations.push({
        code: 'MISSING_POLICY',
        severity: 'indeterminate',
        objectId,
        message:
          object.policyId === undefined
            ? `${objectId}: no exposure policy is assigned; the allowance is unknown.`
            : `${objectId}: policy ${object.policyId} is not defined; the allowance is unknown.`,
      });
      budgets.push(budget(objectId, null, null, reserved, proposed));
      continue;
    }

    const allowance = fromLuxHours(policy.allowanceLuxHours);
    const history = historicalExposure(ds.exposureRecords, objectId);
    const historyKnown = history.status === 'complete' && object.exposureHistoryComplete;
    if (!historyKnown) {
      const lowerBound = history.status === 'complete' ? history.total : history.lowerBound;
      const reason =
        history.status === 'incomplete'
          ? `records ${history.incompleteRecordIds.join(', ')} lack lux-hours or the parameters to compute them`
          : 'the exposure history is not marked complete';
      violations.push({
        code: 'MISSING_EXPOSURE_DATA',
        severity: 'indeterminate',
        objectId,
        message: `${objectId}: historical exposure is unknown (${reason}); it is not assumed to be zero.`,
      });
      // Even the known lower bound of history can prove a conflict.
      const minimumUsed = add(lowerBound, combined);
      if (minimumUsed > allowance) {
        const excess = sub(minimumUsed, allowance);
        violations.push({
          code: 'ALLOWANCE_EXCEEDED_LOWER_BOUND',
          severity: 'blocking',
          objectId,
          excessLuxHours: lh(excess),
          message: `${objectId}: even counting only known history (${fmt(lowerBound)}), proposed + reserved exposure (${fmt(combined)}) exceeds the ${fmt(allowance)} allowance by at least ${fmt(excess)}.`,
        });
      }
      budgets.push(budget(objectId, allowance, null, reserved, proposed));
      continue;
    }

    const historical = history.total;
    const remaining = sub(allowance, historical);
    if (remaining <= ZERO && proposed > ZERO) {
      violations.push({
        code: 'BUDGET_EXHAUSTED',
        severity: 'blocking',
        objectId,
        excessLuxHours: lh(sub(combined, remaining)),
        message: `${objectId}: the allowance is already exhausted (historical ${fmt(historical)} of ${fmt(allowance)}); no further display exposure fits.`,
      });
    } else if (combined > remaining) {
      const excess = sub(combined, remaining);
      violations.push({
        code: 'ALLOWANCE_EXCEEDED',
        severity: 'blocking',
        objectId,
        excessLuxHours: lh(excess),
        message: `${objectId}: proposed ${fmt(proposed)} + reserved ${fmt(reserved)} = ${fmt(combined)}, which is ${fmt(excess)} beyond the remaining allowance of ${fmt(remaining)}.`,
      });
    }
    budgets.push(budget(objectId, allowance, historical, reserved, proposed));
  }

  const status: PlanStatus = violations.some((v) => v.severity === 'blocking')
    ? 'rejected'
    : violations.some((v) => v.severity === 'indeterminate')
      ? 'indeterminate'
      : 'feasible';

  const explanation =
    status === 'feasible'
      ? ['All configured constraints are satisfied for the objects in this plan.']
      : violations.filter((v) => v.severity !== 'warning').map((v) => v.message);

  return { planId: plan.id, status, violations, budgets, explanation };
}

function budget(
  objectId: string,
  allowance: MicroLuxHours | null,
  historical: MicroLuxHours | null,
  reserved: MicroLuxHours,
  proposed: MicroLuxHours,
): ObjectBudget {
  const combined = add(proposed, reserved);
  const remaining = allowance !== null && historical !== null ? sub(allowance, historical) : null;
  return {
    objectId,
    allowanceLuxHours: allowance === null ? null : lh(allowance),
    historicalLuxHours: historical === null ? null : lh(historical),
    remainingLuxHours: remaining === null ? null : lh(remaining),
    reservedFutureLuxHours: lh(reserved),
    proposedLuxHours: lh(proposed),
    combinedLuxHours: lh(combined),
    headroomLuxHours: remaining === null ? null : lh(sub(remaining, combined)),
  };
}

export type AssessmentResult =
  | { readonly ok: false; readonly issues: readonly InputIssue[] }
  | { readonly ok: true; readonly evaluation: PlanEvaluation };

/** Validates the dataset and plan, then evaluates. Use this for untrusted input. */
export function assessPlan(ds: Dataset, plan: CandidatePlan, options: EvaluationOptions = {}): AssessmentResult {
  const issues = [...validateDataset(ds), ...validatePlan(plan)];
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, evaluation: evaluatePlan(createContext(ds, options), plan) };
}
