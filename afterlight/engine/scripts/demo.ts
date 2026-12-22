/**
 * Runs the required SYNTHETIC example through the engine and prints the actual output.
 * All data is synthetic and labelled as such.
 */
import { searchPlans, type Dataset, type ExhibitionRequirement } from '../src/index.js';

const OBJ = 'OBJ-SYN-001';
const ds: Dataset = {
  asOf: '2027-01-15',
  objects: [{ id: OBJ, title: 'Synthetic watercolour A', policyId: 'POL-SYN-120K', exposureHistoryComplete: true }],
  policies: [{ id: 'POL-SYN-120K', label: 'SYNTHETIC 120k lux-hour allowance', allowanceLuxHours: 120_000, maxLux: 50, provenance: 'synthetic' }],
  exposureRecords: [
    { id: 'REC-SYN-1', objectId: OBJ, start: '2024-02-01', lux: 50, hoursPerDay: 8, days: 150 },
    { id: 'REC-SYN-2', objectId: OBJ, start: '2025-06-01', luxHours: 30_000 },
  ],
  exhibitions: [
    { id: 'EX-SYN-CURRENT', name: 'Synthetic current exhibition', venueId: 'VEN-MAIN' },
    { id: 'EX-SYN-FUTURE', name: 'Synthetic future loan', venueId: 'VEN-PARTNER' },
  ],
  reservations: [
    { id: 'RES-FUT-r1', lineageId: 'LIN-FUTURE', revision: 1, objectId: OBJ, exhibitionId: 'EX-SYN-FUTURE', status: 'confirmed', start: '2027-09-01', days: 30, lux: 50, hoursPerDay: 8 },
    { id: 'RES-CUR-r1', lineageId: 'LIN-CURRENT', revision: 1, objectId: OBJ, exhibitionId: 'EX-SYN-CURRENT', status: 'tentative', start: '2027-03-01', days: 30, lux: 50, hoursPerDay: 8 },
  ],
};
const req: ExhibitionRequirement = {
  exhibitionId: 'EX-SYN-CURRENT',
  start: '2027-03-01',
  requiredObjectIds: [OBJ],
  optionalObjectIds: [],
  dayOptions: { min: 30, max: 60, step: 15 },
  preferredDays: 60,
  hoursPerDayOptions: [8],
  luxOptions: [50],
  replacesLineageIds: ['LIN-CURRENT'],
};

const r = searchPlans(ds, req);
if (!r.ok) {
  console.error('Invalid input', r.issues);
  process.exit(1);
}
console.log('SYNTHETIC DATA — not a real policy or object history');
console.log(`search space ${r.searchSpaceSize}, examined ${r.examined}, exhaustive ${r.exhaustive}`);
for (const { plan, evaluation } of [...r.feasible, ...r.rejected, ...r.indeterminate]) {
  const b = evaluation.budgets[0]!;
  console.log(
    `${plan.id.padEnd(28)} ${evaluation.status.padEnd(9)} proposed=${b.proposedLuxHours} reserved=${b.reservedFutureLuxHours} combined=${b.combinedLuxHours} remaining=${b.remainingLuxHours} headroom=${b.headroomLuxHours}`,
  );
  if (evaluation.status !== 'feasible') for (const line of evaluation.explanation) console.log(`    ↳ ${line}`);
}
console.log(`best: ${r.best?.plan.id ?? 'none'}`);
console.log(r.bestStatement);
