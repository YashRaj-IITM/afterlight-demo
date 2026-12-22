import { add, exposure, fromLuxHours, ZERO, type MicroLuxHours } from './quantity.js';
import type { ExposureRecord } from './types.js';

/** Lux-hours of one record, or null when the record lacks the data to compute it. */
export function recordExposure(r: ExposureRecord): MicroLuxHours | null {
  if (r.luxHours !== undefined) return fromLuxHours(r.luxHours);
  if (r.lux !== undefined && r.hoursPerDay !== undefined && r.days !== undefined) {
    return exposure(r.lux, r.hoursPerDay, r.days);
  }
  return null;
}

export type HistoricalExposure =
  | { readonly status: 'complete'; readonly total: MicroLuxHours }
  | {
      readonly status: 'incomplete';
      /** Sum of the records that could be computed: a lower bound only. */
      readonly lowerBound: MicroLuxHours;
      readonly incompleteRecordIds: readonly string[];
    };

/**
 * Aggregates historical exposure for one object.
 * An object with no records at all has a complete history of zero only if the
 * caller knows that to be true; this function reports exactly what the
 * records say. Incomplete records are never counted as zero.
 */
export function historicalExposure(records: readonly ExposureRecord[], objectId: string): HistoricalExposure {
  let total = ZERO;
  const incomplete: string[] = [];
  for (const r of records) {
    if (r.objectId !== objectId) continue;
    const q = recordExposure(r);
    if (q === null) incomplete.push(r.id);
    else total = add(total, q);
  }
  return incomplete.length === 0
    ? { status: 'complete', total }
    : { status: 'incomplete', lowerBound: total, incompleteRecordIds: incomplete.sort() };
}
