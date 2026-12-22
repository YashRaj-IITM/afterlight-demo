/**
 * SYNTHETIC DATA. Every object, policy, record and number here is invented
 * for testing. None of it is a real conservation policy or object history.
 */
import type { CandidatePlan, Dataset, ExhibitionRequirement, Reservation } from '../src/index.js';

export const OBJ = 'OBJ-SYN-001';

export function reservation(over: Partial<Reservation> & Pick<Reservation, 'id' | 'lineageId'>): Reservation {
  return {
    revision: 1,
    objectId: OBJ,
    exhibitionId: 'EX-SYN-FUTURE',
    status: 'confirmed',
    start: '2027-09-01',
    days: 30,
    lux: 50,
    hoursPerDay: 8,
    ...over,
  };
}

/** Required example: allowance 120,000; history 90,000; fixed future reservation 12,000. */
export function syntheticDataset(over: Partial<Dataset> = {}): Dataset {
  return {
    asOf: '2027-01-15',
    objects: [
      { id: OBJ, title: 'Synthetic watercolour A', policyId: 'POL-SYN-120K', exposureHistoryComplete: true },
    ],
    policies: [{ id: 'POL-SYN-120K', label: 'Synthetic 120k lux-hour allowance', allowanceLuxHours: 120_000, maxLux: 50, provenance: 'synthetic' }],
    exposureRecords: [
      // 50 lux × 8 h × 150 days = 60,000 (computed) + 30,000 (measured) = 90,000
      { id: 'REC-SYN-1', objectId: OBJ, start: '2024-02-01', lux: 50, hoursPerDay: 8, days: 150 },
      { id: 'REC-SYN-2', objectId: OBJ, start: '2025-06-01', luxHours: 30_000 },
    ],
    exhibitions: [
      { id: 'EX-SYN-CURRENT', name: 'Synthetic current exhibition', venueId: 'VEN-MAIN' },
      { id: 'EX-SYN-FUTURE', name: 'Synthetic future loan', venueId: 'VEN-PARTNER' },
    ],
    reservations: [
      // Fixed future commitment: 50 × 8 × 30 = 12,000
      reservation({ id: 'RES-FUT-r1', lineageId: 'LIN-FUTURE' }),
      // The exhibition's own original proposal (tentative): 50 × 8 × 30 = 12,000
      reservation({ id: 'RES-CUR-r1', lineageId: 'LIN-CURRENT', exhibitionId: 'EX-SYN-CURRENT', status: 'tentative', start: '2027-03-01' }),
    ],
    ...over,
  };
}

export function plan(over: Partial<CandidatePlan> = {}): CandidatePlan {
  return {
    id: 'P-TEST',
    exhibitionId: 'EX-SYN-CURRENT',
    start: '2027-03-01',
    days: 60,
    hoursPerDay: 8,
    placements: [{ objectId: OBJ, lux: 50 }],
    replacesLineageIds: ['LIN-CURRENT'],
    ...over,
  };
}

export function requirement(over: Partial<ExhibitionRequirement> = {}): ExhibitionRequirement {
  return {
    exhibitionId: 'EX-SYN-CURRENT',
    start: '2027-03-01',
    requiredObjectIds: [OBJ],
    optionalObjectIds: [],
    dayOptions: { min: 30, max: 60, step: 15 },
    preferredDays: 60,
    hoursPerDayOptions: [8],
    luxOptions: [50],
    replacesLineageIds: ['LIN-CURRENT'],
    ...over,
  };
}
