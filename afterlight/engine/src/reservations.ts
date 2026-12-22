import { requireDay, windowsOverlap } from './dates.js';
import { ZERO, exposure, type MicroLuxHours } from './quantity.js';
import type { Reservation } from './types.js';

export interface ResolvedReservations {
  /** Latest, non-cancelled revision of each lineage. Exactly one entry per active lineage. */
  readonly effective: readonly Reservation[];
  /** Reservation ids replaced by a later revision of the same lineage. */
  readonly supersededIds: readonly string[];
  /** Lineages whose latest revision is cancelled. */
  readonly cancelledLineageIds: readonly string[];
}

/**
 * Collapses revision history so each commitment is counted at most once.
 * Assumes `validateDataset` has rejected duplicate (lineage, revision) pairs.
 */
export function resolveReservations(reservations: readonly Reservation[]): ResolvedReservations {
  const latest = new Map<string, Reservation>();
  const superseded: string[] = [];
  for (const r of reservations) {
    const current = latest.get(r.lineageId);
    if (!current) {
      latest.set(r.lineageId, r);
    } else if (r.revision > current.revision) {
      superseded.push(current.id);
      latest.set(r.lineageId, r);
    } else {
      superseded.push(r.id);
    }
  }
  const effective: Reservation[] = [];
  const cancelled: string[] = [];
  for (const [lineageId, r] of [...latest.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (r.status === 'cancelled') cancelled.push(lineageId);
    else effective.push(r);
  }
  return { effective, supersededIds: superseded.sort(), cancelledLineageIds: cancelled };
}

export interface ReservationOverlap {
  readonly objectId: string;
  readonly lineageIds: readonly [string, string];
}

/** Effective reservations that place the same object in two commitments at once. */
export function findReservationOverlaps(effective: readonly Reservation[]): ReservationOverlap[] {
  const out: ReservationOverlap[] = [];
  for (let i = 0; i < effective.length; i++) {
    for (let j = i + 1; j < effective.length; j++) {
      const a = effective[i]!;
      const b = effective[j]!;
      if (a.objectId !== b.objectId) continue;
      if (windowsOverlap(requireDay(a.start), a.days, requireDay(b.start), b.days)) {
        out.push({ objectId: a.objectId, lineageIds: [a.lineageId, b.lineageId] });
      }
    }
  }
  return out;
}

/**
 * Exposure of a reservation not yet covered by historical records.
 * Days before `asOfDay` are assumed to be captured by exposure records, so
 * only the portion from `asOfDay` onward is counted (prevents double-counting).
 */
export function futurePortion(r: Reservation, asOfDay: number): MicroLuxHours {
  const elapsed = Math.max(0, asOfDay - requireDay(r.start));
  const remainingDays = Math.max(0, r.days - elapsed);
  return remainingDays === 0 ? ZERO : exposure(r.lux, r.hoursPerDay, remainingDays);
}
