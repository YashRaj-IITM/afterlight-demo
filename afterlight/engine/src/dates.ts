/** Strict calendar-date handling. Dates are UTC days; no time zones, no times. */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Returns the UTC day number for a valid YYYY-MM-DD date, or null if invalid (e.g. 2027-02-30). */
export function parseDay(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = ISO_DATE.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return ms / MS_PER_DAY;
}

export function requireDay(value: string): number {
  const day = parseDay(value);
  if (day === null) throw new RangeError(`Invalid ISO date: ${value}`);
  return day;
}

export function formatDay(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Half-open windows [aStart, aStart+aDays) and [bStart, bStart+bDays) overlap. */
export function windowsOverlap(aStart: number, aDays: number, bStart: number, bDays: number): boolean {
  if (aDays <= 0 || bDays <= 0) return false;
  return aStart < bStart + bDays && bStart < aStart + aDays;
}
