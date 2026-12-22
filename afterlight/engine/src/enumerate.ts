import { createContext, evaluatePlan, type EvaluationOptions } from './evaluate.js';
import type { CandidatePlan, Dataset, ExhibitionRequirement, InputIssue, PlanEvaluation } from './types.js';
import { validateDataset, validateRequirement } from './validation.js';

export interface SearchOptions extends EvaluationOptions {
  /** Hard bound on candidates examined. Default 10,000. */
  readonly maxCandidates?: number;
}

export interface RankedPlan {
  readonly plan: CandidatePlan;
  readonly evaluation: PlanEvaluation;
}

export type SearchResult =
  | { readonly ok: false; readonly issues: readonly InputIssue[] }
  | {
      readonly ok: true;
      /** Number of candidates in the specified search space. */
      readonly searchSpaceSize: number;
      readonly examined: number;
      /** True only when every candidate in the specified space was evaluated. */
      readonly exhaustive: boolean;
      /** Feasible plans in deterministic rank order (best first). */
      readonly feasible: readonly RankedPlan[];
      readonly rejected: readonly RankedPlan[];
      readonly indeterminate: readonly RankedPlan[];
      readonly best: RankedPlan | null;
      /** Precise description of what "best" means for this result. */
      readonly bestStatement: string;
    };

const uniqueDesc = (xs: readonly number[]): number[] => [...new Set(xs)].sort((a, b) => b - a);

function dayValues(req: ExhibitionRequirement): number[] {
  const out: number[] = [];
  for (let d = req.dayOptions.max; d >= req.dayOptions.min; d -= req.dayOptions.step) out.push(d);
  return out;
}

export function searchSpaceSize(req: ExhibitionRequirement): number {
  const l = uniqueDesc(req.luxOptions).length;
  return (
    dayValues(req).length *
    uniqueDesc(req.hoursPerDayOptions).length *
    l ** req.requiredObjectIds.length *
    (1 + l) ** req.optionalObjectIds.length
  );
}

/**
 * Enumerates the bounded search space in a fixed order:
 * days (desc) → hours/day (desc) → optional-object subsets (largest first) →
 * per-object lux (desc, mixed radix). Each candidate has a stable id.
 */
export function* enumeratePlans(req: ExhibitionRequirement): Generator<CandidatePlan> {
  const days = dayValues(req);
  const hours = uniqueDesc(req.hoursPerDayOptions);
  const lux = uniqueDesc(req.luxOptions);
  const opt = req.optionalObjectIds;
  const masks = Array.from({ length: 2 ** opt.length }, (_, m) => m).sort(
    (a, b) => popcount(b) - popcount(a) || b - a,
  );
  for (const d of days) {
    for (const h of hours) {
      for (const mask of masks) {
        const objects = [...req.requiredObjectIds, ...opt.filter((_, i) => (mask >> i) & 1)];
        const total = lux.length ** objects.length;
        for (let n = 0; n < total; n++) {
          let k = n;
          const placements = objects.map((objectId) => {
            const choice = lux[k % lux.length]!;
            k = Math.floor(k / lux.length);
            return { objectId, lux: choice };
          });
          yield {
            id: `d${d}-h${h}-${placements.map((p) => `${p.objectId}@${p.lux}`).join(',') || 'none'}`,
            exhibitionId: req.exhibitionId,
            start: req.start,
            days: d,
            hoursPerDay: h,
            placements,
            replacesLineageIds: req.replacesLineageIds ?? [],
          };
        }
      }
    }
  }
}

function popcount(n: number): number {
  let c = 0;
  for (let x = n; x; x &= x - 1) c++;
  return c;
}

/**
 * Deterministic ranking of feasible plans (documented policy, not a judgement of safety):
 *  1. more objects displayed
 *  2. duration closest to preferredDays
 *  3. longer duration
 *  4. more hours per day
 *  5. higher total illuminance across objects
 *  6. plan id (code-unit order) as the final tie-break
 */
export function comparePlans(req: ExhibitionRequirement) {
  return (a: CandidatePlan, b: CandidatePlan): number => {
    const luxSum = (p: CandidatePlan) => p.placements.reduce((s, x) => s + x.lux, 0);
    return (
      b.placements.length - a.placements.length ||
      Math.abs(a.days - req.preferredDays) - Math.abs(b.days - req.preferredDays) ||
      b.days - a.days ||
      b.hoursPerDay - a.hoursPerDay ||
      luxSum(b) - luxSum(a) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  };
}

export function searchPlans(ds: Dataset, req: ExhibitionRequirement, options: SearchOptions = {}): SearchResult {
  const issues = [...validateDataset(ds), ...validateRequirement(req, ds)];
  if (issues.length > 0) return { ok: false, issues };

  const maxCandidates = options.maxCandidates ?? 10_000;
  const ctx = createContext(ds, options);
  const size = searchSpaceSize(req);
  const feasible: RankedPlan[] = [];
  const rejected: RankedPlan[] = [];
  const indeterminate: RankedPlan[] = [];
  let examined = 0;
  for (const plan of enumeratePlans(req)) {
    if (examined >= maxCandidates) break;
    examined++;
    const evaluation = evaluatePlan(ctx, plan);
    const bucket = evaluation.status === 'feasible' ? feasible : evaluation.status === 'rejected' ? rejected : indeterminate;
    bucket.push({ plan, evaluation });
  }
  const cmp = comparePlans(req);
  feasible.sort((a, b) => cmp(a.plan, b.plan));
  const exhaustive = examined === size;
  const best = feasible[0] ?? null;

  let bestStatement: string;
  if (best === null) {
    bestStatement = exhaustive
      ? `No feasible plan exists within the specified search space (all ${size} candidates examined).`
      : `No feasible plan found among ${examined} of ${size} candidates; the search was truncated, so one may exist.`;
  } else {
    bestStatement = exhaustive
      ? `Highest-ranked feasible plan within the fully examined search space (${size} candidates) under the stated ranking policy.`
      : `Highest-ranked feasible plan among the ${examined} of ${size} candidates examined; not proven best for the full search space.`;
  }
  return { ok: true, searchSpaceSize: size, examined, exhaustive, feasible, rejected, indeterminate, best, bestStatement };
}
