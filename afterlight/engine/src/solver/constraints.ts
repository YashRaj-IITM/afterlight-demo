import { formatDay, windowsOverlap } from '../dates.js';
import { add, sub, toLuxHours, ZERO, type MicroLuxHours } from '../quantity.js';
import type { ConstraintViolation } from './model.js';
import type { NObject, NUse } from './scenario.js';

const fmt = (q: MicroLuxHours): string => `${toLuxHours(q).toLocaleString('en-US', { maximumFractionDigits: 3 })} lux-hours`;
const span = (u: NUse): string => `${formatDay(u.startDay)}–${formatDay(u.startDay + u.days - 1)}`;
const pre = (...uses: NUse[]): boolean => uses.every((u) => u.source === 'fixed');
const exIds = (...uses: NUse[]): string[] => [...new Set(uses.map((u) => u.exhibitionId))].sort();

export const ALLOWANCE_CODES: ReadonlySet<string> = new Set(['ALLOWANCE_EXCEEDED', 'ALLOWANCE_UNKNOWN', 'ALLOWANCE_UNCERTAIN', 'MISSING_POLICY']);

/** Fast check: does this window break any single-use rule? (Messages built only when needed.) */
export function useBlocked(o: NObject, u: NUse): boolean {
  if (o.excludedVenues.has(u.venueId)) return true;
  if (u.lux < o.minLux || (o.maxLux !== null && u.lux > o.maxLux)) return true;
  if (o.maxDays !== null && u.days > o.maxDays) return true;
  for (const w of o.unavailable) if (windowsOverlap(u.startDay, u.days, w.startDay, w.endDay - w.startDay + 1)) return true;
  return false;
}

/** 0 = ok, 1 = blocking, 2 = indeterminate. Same rule as `allowanceViolation`, without messages. */
export function allowanceState(o: NObject, need: MicroLuxHours): 0 | 1 | 2 {
  if (o.allowance === null) return 2;
  if (need > o.allowance - o.histLower) return 1;
  if (o.histUpper === null || need > o.allowance - o.histUpper) return 2;
  return 0;
}

/** Constraints on a single display window, independent of other uses. */
export function useViolations(o: NObject, u: NUse): ConstraintViolation[] {
  const out: ConstraintViolation[] = [];
  const base = { severity: 'blocking' as const, objectId: o.id, exhibitionIds: [u.exhibitionId], preExisting: pre(u) };
  if (o.excludedVenues.has(u.venueId)) {
    out.push({ ...base, code: 'EXCLUDED_VENUE', message: `${o.id} may not be shown at venue ${u.venueId} (loan restriction) — ${u.exhibitionId}.` });
  }
  if (u.lux < o.minLux || (o.maxLux !== null && u.lux > o.maxLux)) {
    const why = o.maxLux !== null && u.lux > o.maxLux && o.maxLuxSource ? ` (maximum ${o.maxLux} lux set by ${o.maxLuxSource})` : '';
    out.push({ ...base, code: 'LUX_OUT_OF_RANGE', message: `${o.id}: ${u.lux} lux is outside the permitted range ${o.minLux}–${o.maxLux ?? '∞'} lux${why} — ${u.exhibitionId}.` });
  }
  if (o.maxDays !== null && u.days > o.maxDays) {
    out.push({ ...base, code: 'DURATION_EXCEEDED', message: `${o.id}: ${u.days}-day display exceeds the permitted ${o.maxDays} continuous days — ${u.exhibitionId}.` });
  }
  for (const w of o.unavailable) {
    if (windowsOverlap(u.startDay, u.days, w.startDay, w.endDay - w.startDay + 1)) {
      out.push({ ...base, code: 'UNAVAILABLE', message: `${o.id} is unavailable ${formatDay(w.startDay)}–${formatDay(w.endDay)} (${w.reason}); ${u.exhibitionId} needs it ${span(u)}.` });
    }
  }
  return out;
}

export function overlapViolation(a: NUse, b: NUse): ConstraintViolation | null {
  if (a.objectId !== b.objectId || !windowsOverlap(a.startDay, a.days, b.startDay, b.days)) return null;
  return {
    code: 'OVERLAPPING_ASSIGNMENT',
    severity: 'blocking',
    objectId: a.objectId,
    exhibitionIds: exIds(a, b),
    preExisting: pre(a, b),
    message: `${a.objectId} cannot be in two places: ${a.exhibitionId} (${span(a)}) overlaps ${b.exhibitionId} (${span(b)}).`,
  };
}

export type AllowanceState = 'ok' | 'blocking' | 'indeterminate';

/**
 * Exposure allowance with interval history [lower, upper]:
 *   lower + need > allowance → blocking (exceeds even in the best case)
 *   upper unknown            → indeterminate (missing data)
 *   upper + need > allowance → indeterminate (depends on uncertain data)
 */
export function allowanceViolation(o: NObject, uses: readonly NUse[], need: MicroLuxHours): ConstraintViolation | null {
  const exhibitionIds = exIds(...uses);
  const preExisting = pre(...uses);
  const common = { objectId: o.id, exhibitionIds, preExisting };
  if (o.allowance === null) {
    return { ...common, code: 'MISSING_POLICY', severity: 'indeterminate', message: `${o.id}: ${o.policyNote}; the allowance is unknown, so ${fmt(need)} of planned exposure cannot be assessed.` };
  }
  const remainingBest = sub(o.allowance, o.histLower);
  if (need > remainingBest) {
    const excess = sub(need, remainingBest);
    const exact = o.histUpper !== null && o.histUpper === o.histLower;
    return {
      ...common,
      code: 'ALLOWANCE_EXCEEDED',
      severity: 'blocking',
      excessLuxHours: toLuxHours(excess),
      message: exact
        ? `${o.id}: planned ${fmt(need)} is ${fmt(excess)} beyond the remaining allowance of ${fmt(remainingBest)} (${exhibitionIds.join(', ')}).`
        : `${o.id}: planned ${fmt(need)} exceeds the allowance by at least ${fmt(excess)}, even at the lowest plausible history (${exhibitionIds.join(', ')}).`,
    };
  }
  if (o.histUpper === null) {
    return { ...common, code: 'ALLOWANCE_UNKNOWN', severity: 'indeterminate', message: `${o.id}: historical exposure is unknown (${o.histNote}); it is not assumed to be zero, so ${fmt(need)} of planned exposure cannot be confirmed.` };
  }
  const remainingWorst = sub(o.allowance, o.histUpper);
  if (need > remainingWorst) {
    return {
      ...common,
      code: 'ALLOWANCE_UNCERTAIN',
      severity: 'indeterminate',
      message: `${o.id}: planned ${fmt(need)} fits the best-case remaining allowance (${fmt(remainingBest)}) but not the worst case (${fmt(remainingWorst)}); ${o.histNote}.`,
    };
  }
  return null;
}

export function sumQ(uses: readonly NUse[]): MicroLuxHours {
  let t = ZERO;
  for (const u of uses) t = add(t, u.q);
  return t;
}
