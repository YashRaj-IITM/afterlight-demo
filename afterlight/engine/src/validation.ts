import { parseDay } from './dates.js';
import { hasSupportedPrecision } from './quantity.js';
import type { CandidatePlan, Dataset, ExhibitionRequirement, InputIssue } from './types.js';

type Issues = InputIssue[];

function checkNumber(
  issues: Issues,
  path: string,
  value: unknown,
  opts: { integer?: boolean; min?: number } = {},
): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push({ code: 'NON_FINITE_VALUE', path, message: `${path} must be a finite number.` });
    return;
  }
  if (value < 0) {
    issues.push({ code: 'NEGATIVE_VALUE', path, message: `${path} must not be negative (got ${value}).` });
    return;
  }
  if (opts.integer && !Number.isInteger(value)) {
    issues.push({ code: 'INVALID_INTEGER', path, message: `${path} must be a whole number (got ${value}).` });
    return;
  }
  if (opts.min !== undefined && value < opts.min) {
    issues.push({ code: 'INVALID_RANGE', path, message: `${path} must be at least ${opts.min} (got ${value}).` });
    return;
  }
  if (!hasSupportedPrecision(value)) {
    issues.push({ code: 'EXCESS_PRECISION', path, message: `${path} supports at most 3 decimal places.` });
  }
}

function checkOptionalNumber(issues: Issues, path: string, value: unknown, opts: { integer?: boolean } = {}): void {
  if (value !== undefined) checkNumber(issues, path, value, opts);
}

function checkDate(issues: Issues, path: string, value: unknown): number | null {
  const day = parseDay(value);
  if (day === null) {
    issues.push({ code: 'INVALID_DATE', path, message: `${path} must be a valid YYYY-MM-DD date (got ${String(value)}).` });
  }
  return day;
}

function checkUniqueIds(issues: Issues, collection: string, items: readonly { id: string }[]): void {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (seen.has(item.id)) {
      issues.push({ code: 'DUPLICATE_ID', path: `${collection}[${i}].id`, message: `Duplicate ${collection} id "${item.id}".` });
    }
    seen.add(item.id);
  });
}

/** Structural validation. Any issue here means the dataset must not be evaluated. */
export function validateDataset(ds: Dataset): InputIssue[] {
  const issues: Issues = [];
  const asOf = checkDate(issues, 'asOf', ds.asOf);

  checkUniqueIds(issues, 'objects', ds.objects);
  checkUniqueIds(issues, 'policies', ds.policies);
  checkUniqueIds(issues, 'exposureRecords', ds.exposureRecords);
  checkUniqueIds(issues, 'exhibitions', ds.exhibitions);
  checkUniqueIds(issues, 'reservations', ds.reservations);

  const objectIds = new Set(ds.objects.map((o) => o.id));
  const exhibitionIds = new Set(ds.exhibitions.map((e) => e.id));

  ds.policies.forEach((p, i) => {
    checkNumber(issues, `policies[${i}].allowanceLuxHours`, p.allowanceLuxHours);
    checkOptionalNumber(issues, `policies[${i}].maxLux`, p.maxLux);
  });

  ds.objects.forEach((o, i) => {
    const r = o.restrictions;
    if (!r) return;
    checkOptionalNumber(issues, `objects[${i}].restrictions.maxLux`, r.maxLux);
    const from = r.availableFrom === undefined ? null : checkDate(issues, `objects[${i}].restrictions.availableFrom`, r.availableFrom);
    const until = r.availableUntil === undefined ? null : checkDate(issues, `objects[${i}].restrictions.availableUntil`, r.availableUntil);
    if (from !== null && until !== null && until < from) {
      issues.push({ code: 'INVALID_RANGE', path: `objects[${i}].restrictions`, message: `availableUntil precedes availableFrom for "${o.id}".` });
    }
  });

  ds.exposureRecords.forEach((r, i) => {
    const p = `exposureRecords[${i}]`;
    if (!objectIds.has(r.objectId)) {
      issues.push({ code: 'UNKNOWN_REFERENCE', path: `${p}.objectId`, message: `Unknown object "${r.objectId}".` });
    }
    const start = checkDate(issues, `${p}.start`, r.start);
    if (start !== null && asOf !== null && start >= asOf) {
      issues.push({ code: 'RECORD_IN_FUTURE', path: `${p}.start`, message: `Exposure record "${r.id}" starts on or after asOf; historical records must precede it.` });
    }
    checkOptionalNumber(issues, `${p}.luxHours`, r.luxHours);
    checkOptionalNumber(issues, `${p}.lux`, r.lux);
    checkOptionalNumber(issues, `${p}.hoursPerDay`, r.hoursPerDay);
    checkOptionalNumber(issues, `${p}.days`, r.days, { integer: true });
  });

  const revisions = new Map<string, string>();
  ds.reservations.forEach((r, i) => {
    const p = `reservations[${i}]`;
    if (!objectIds.has(r.objectId)) {
      issues.push({ code: 'UNKNOWN_REFERENCE', path: `${p}.objectId`, message: `Unknown object "${r.objectId}".` });
    }
    if (!exhibitionIds.has(r.exhibitionId)) {
      issues.push({ code: 'UNKNOWN_REFERENCE', path: `${p}.exhibitionId`, message: `Unknown exhibition "${r.exhibitionId}".` });
    }
    checkDate(issues, `${p}.start`, r.start);
    checkNumber(issues, `${p}.revision`, r.revision, { integer: true });
    checkNumber(issues, `${p}.days`, r.days, { integer: true });
    checkNumber(issues, `${p}.lux`, r.lux);
    checkNumber(issues, `${p}.hoursPerDay`, r.hoursPerDay);
    const key = `${r.lineageId}#${r.revision}`;
    const prior = revisions.get(key);
    if (prior !== undefined) {
      issues.push({
        code: 'DUPLICATE_REVISION',
        path: `${p}.revision`,
        message: `Reservations "${prior}" and "${r.id}" both claim revision ${r.revision} of lineage "${r.lineageId}".`,
      });
    }
    revisions.set(key, r.id);
  });

  return issues;
}

export function validateRequirement(req: ExhibitionRequirement, ds: Dataset): InputIssue[] {
  const issues: Issues = [];
  if (!ds.exhibitions.some((e) => e.id === req.exhibitionId)) {
    issues.push({ code: 'UNKNOWN_REFERENCE', path: 'exhibitionId', message: `Unknown exhibition "${req.exhibitionId}".` });
  }
  checkDate(issues, 'start', req.start);

  const all = [...req.requiredObjectIds, ...req.optionalObjectIds];
  const seen = new Set<string>();
  const known = new Set(ds.objects.map((o) => o.id));
  for (const id of all) {
    if (!known.has(id)) {
      issues.push({ code: 'UNKNOWN_REFERENCE', path: 'objects', message: `Unknown object "${id}".` });
    }
    if (seen.has(id)) {
      issues.push({ code: 'DUPLICATE_ID', path: 'objects', message: `Object "${id}" is listed more than once in the requirement.` });
    }
    seen.add(id);
  }

  const { min, max, step } = req.dayOptions;
  checkNumber(issues, 'dayOptions.min', min, { integer: true, min: 1 });
  checkNumber(issues, 'dayOptions.max', max, { integer: true, min: 1 });
  checkNumber(issues, 'dayOptions.step', step, { integer: true, min: 1 });
  if (Number.isFinite(min) && Number.isFinite(max) && max < min) {
    issues.push({ code: 'INVALID_RANGE', path: 'dayOptions', message: 'dayOptions.max must be ≥ dayOptions.min.' });
  }
  checkNumber(issues, 'preferredDays', req.preferredDays, { integer: true, min: 1 });

  if (req.hoursPerDayOptions.length === 0) {
    issues.push({ code: 'EMPTY_OPTIONS', path: 'hoursPerDayOptions', message: 'At least one hours-per-day option is required.' });
  }
  if (req.luxOptions.length === 0) {
    issues.push({ code: 'EMPTY_OPTIONS', path: 'luxOptions', message: 'At least one lux option is required.' });
  }
  req.hoursPerDayOptions.forEach((h, i) => checkNumber(issues, `hoursPerDayOptions[${i}]`, h));
  req.hoursPerDayOptions.forEach((h, i) => {
    if (typeof h === 'number' && h > 24) {
      issues.push({ code: 'INVALID_RANGE', path: `hoursPerDayOptions[${i}]`, message: 'Hours per day cannot exceed 24.' });
    }
  });
  req.luxOptions.forEach((l, i) => checkNumber(issues, `luxOptions[${i}]`, l));
  return issues;
}

export function validatePlan(plan: CandidatePlan): InputIssue[] {
  const issues: Issues = [];
  checkDate(issues, 'start', plan.start);
  checkNumber(issues, 'days', plan.days, { integer: true, min: 1 });
  checkNumber(issues, 'hoursPerDay', plan.hoursPerDay);
  if (typeof plan.hoursPerDay === 'number' && plan.hoursPerDay > 24) {
    issues.push({ code: 'INVALID_RANGE', path: 'hoursPerDay', message: 'Hours per day cannot exceed 24.' });
  }
  const seen = new Set<string>();
  plan.placements.forEach((p, i) => {
    checkNumber(issues, `placements[${i}].lux`, p.lux);
    if (seen.has(p.objectId)) {
      issues.push({ code: 'DUPLICATE_ID', path: `placements[${i}].objectId`, message: `Object "${p.objectId}" is placed more than once.` });
    }
    seen.add(p.objectId);
  });
  return issues;
}
