/** Deterministic generator of tiny SYNTHETIC scenarios for reference comparison and benchmarks. */
import type { MutableScenario } from './helpers.js';
import { rng } from './helpers.js';

export interface GenOptions {
  readonly objects?: number;
  readonly editable?: number;
  readonly maxRoles?: number;
}

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function generate(seed: number, opt: GenOptions = {}): MutableScenario {
  const r = rng(seed);
  const nObj = opt.objects ?? 2 + Math.floor(r() * 3);
  const objIds = Array.from({ length: nObj }, (_, i) => `O${i}`);
  const f: MutableScenario = {
    format: 'afterlight.scenario',
    version: 1,
    synthetic: true,
    label: `generated seed ${seed}`,
    asOf: '2027-01-15',
    accountingPeriod: { id: 'AP-GEN', label: 'generated synthetic period', start: '2020-01-01', endInclusive: '2029-12-31' },
    policies: [
      { id: 'P-A', label: 'gen A', allowanceLuxHours: pick(r, [0, 15_000, 30_000, 60_000]), maxLux: 50, minLux: pick(r, [0, 40]), provenance: 'synthetic' },
      { id: 'P-B', label: 'gen B', allowanceLuxHours: pick(r, [20_000, 45_000]), maxContinuousDays: pick(r, [25, 90]), provenance: 'synthetic' },
    ],
    objects: objIds.map((id) => ({ id, title: `gen ${id}`, exposureHistoryComplete: r() > 0.1, ...(r() > 0.08 ? { policyId: pick(r, ['P-A', 'P-B']) } : {}) })),
    historicalExposure: [],
    loanRestrictions: [],
    availability: [],
    exhibitions: [],
    reservations: [],
    changeRequest: null,
  };
  objIds.forEach((id, i) => {
    const q = r();
    if (q < 0.1) f.historicalExposure.push({ id: `H${i}`, objectId: id, start: '2025-01-01', quality: 'measured', lux: 50 });
    else if (q < 0.25) f.historicalExposure.push({ id: `H${i}`, objectId: id, start: '2025-01-01', quality: 'estimated', luxHours: pick(r, [5_000, 10_000]), uncertaintyLuxHours: pick(r, [1_000, 4_000]) });
    else if (q < 0.85) f.historicalExposure.push({ id: `H${i}`, objectId: id, start: '2025-01-01', quality: 'measured', luxHours: pick(r, [0, 5_000, 10_000, 20_000]) });
    if (r() < 0.15) f.loanRestrictions.push({ id: `LR${i}`, objectId: id, kind: 'EXCLUDED_VENUE', venueId: 'V1' });
    if (r() < 0.1) f.loanRestrictions.push({ id: `LD${i}`, objectId: id, kind: 'MAX_DISPLAY_DAYS', days: 15 });
    if (r() < 0.15) f.availability.push({ id: `AV${i}`, objectId: id, kind: 'UNAVAILABLE', start: addDays('2027-03-01', pick(r, [5, 20, 40])), endInclusive: addDays('2027-03-01', pick(r, [25, 45])), reason: 'gen' });
  });
  // remove inverted availability windows
  f.availability = f.availability.filter((a) => a.endInclusive >= a.start);

  const nEd = opt.editable ?? 1 + Math.floor(r() * 2);
  for (let e = 0; e < nEd; e++) {
    const exId = `E${e}`;
    const nRoles = 1 + Math.floor(r() * (opt.maxRoles ?? 2));
    const start = addDays('2027-03-01', pick(r, [0, 10, 30]));
    const roles = Array.from({ length: nRoles }, (_, k) => {
      const elig = objIds.filter(() => r() < 0.6);
      if (elig.length === 0) elig.push(pick(r, objIds));
      return { id: `R${k}`, label: `role ${k}`, required: r() > 0.25, eligibleObjectIds: elig, allowRotation: elig.length > 1 && r() < 0.4, luxOptions: r() < 0.5 ? [50] : [50, 40] };
    });
    f.exhibitions.push({ id: exId, name: `gen ${exId}`, venueId: pick(r, ['V1', 'V2']), start, revision: 1, status: 'proposed', editable: true, requestedDays: pick(r, [20, 30]), hoursPerDay: 8, minDays: 10, dayStep: 10, ...(r() < 0.3 ? { hoursPerDayOptions: [8, 6] } : {}), roles });
    roles.forEach((role, k) => {
      if (r() < 0.8) f.reservations.push({ id: `RS${e}${k}`, lineageId: `L${e}${k}`, revision: 1, objectId: role.eligibleObjectIds[0]!, exhibitionId: exId, roleId: role.id, status: 'proposed', start, days: 20, lux: 50, hoursPerDay: 8 });
    });
  }
  // one fixed exhibition with a locked or approved commitment
  const fixedObj = pick(r, objIds);
  f.exhibitions.push({ id: 'F0', name: 'gen fixed', venueId: 'V2', start: addDays('2027-03-01', pick(r, [15, 60])), revision: 1, status: pick(r, ['locked', 'approved'] as const), editable: false, requestedDays: 20, hoursPerDay: 8, roles: [{ id: 'FR', label: 'fixed role', required: true, eligibleObjectIds: [fixedObj], allowRotation: false, luxOptions: [50] }] });
  f.reservations.push({ id: 'RSF', lineageId: 'LF', revision: 1, objectId: fixedObj, exhibitionId: 'F0', roleId: 'FR', status: f.exhibitions.at(-1)!.status === 'locked' ? 'locked' : 'approved', start: f.exhibitions.at(-1)!.start, days: 20, lux: 50, hoursPerDay: 8 });
  return f;
}
