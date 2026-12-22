/**
 * Exact exposure arithmetic.
 *
 * Inputs (lux, hours, lux-hours) are limited to 3 decimal places and are
 * converted to integer thousandths. A lux-hour quantity is held internally as
 * an integer number of micro-lux-hours (µlxh = lux-hours × 10^6), so
 * lux × hours × days is an exact integer product and comparisons such as
 * "exactly equal to the remaining allowance" do not suffer floating-point drift.
 *
 * Safe range: |value| ≤ Number.MAX_SAFE_INTEGER µlxh ≈ 9.0 × 10^9 lux-hours.
 */

export type MicroLuxHours = number & { readonly __brand: 'MicroLuxHours' };

const DECIMALS = 3;
const MILLI = 10 ** DECIMALS;
const MICRO_PER_LUX_HOUR = MILLI * MILLI;

export class PrecisionError extends Error {
  constructor(readonly value: number) {
    super(`Value ${value} has more than ${DECIMALS} decimal places or is not finite.`);
    this.name = 'PrecisionError';
  }
}

/** True when `value` is finite and representable with at most 3 decimals. */
export function hasSupportedPrecision(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * MILLI;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

function toMilli(value: number): number {
  if (!hasSupportedPrecision(value)) throw new PrecisionError(value);
  return Math.round(value * MILLI);
}

function checkSafe(n: number): MicroLuxHours {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError('Exposure quantity exceeds the exactly representable range.');
  }
  return n as MicroLuxHours;
}

export const ZERO = 0 as MicroLuxHours;

/** lux × hoursPerDay × days, exactly. `days` must be a non-negative integer. */
export function exposure(lux: number, hoursPerDay: number, days: number): MicroLuxHours {
  if (!Number.isInteger(days)) throw new RangeError(`days must be an integer, got ${days}`);
  return checkSafe(toMilli(lux) * toMilli(hoursPerDay) * days);
}

export function fromLuxHours(luxHours: number): MicroLuxHours {
  return checkSafe(toMilli(luxHours) * MILLI);
}

export function toLuxHours(q: MicroLuxHours): number {
  return q / MICRO_PER_LUX_HOUR;
}

export function add(a: MicroLuxHours, b: MicroLuxHours): MicroLuxHours {
  return checkSafe(a + b);
}

export function sub(a: MicroLuxHours, b: MicroLuxHours): MicroLuxHours {
  return checkSafe(a - b);
}

export function sum(values: Iterable<MicroLuxHours>): MicroLuxHours {
  let total = ZERO;
  for (const v of values) total = add(total, v);
  return total;
}
