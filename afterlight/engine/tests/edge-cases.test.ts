import { describe, expect, it } from 'vitest';
import {
  assessPlan,
  exposure,
  parseDay,
  PrecisionError,
  resolveReservations,
  searchPlans,
  toLuxHours,
  type Dataset,
} from '../src/index.js';
import { OBJ, plan, requirement, reservation, syntheticDataset } from './fixtures.js';

function evaluated(ds: Dataset, p = plan()) {
  const r = assessPlan(ds, p);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.evaluation;
}
const codes = (e: { violations: readonly { code: string }[] }) => e.violations.map((v) => v.code);

const OBJ2 = 'OBJ-SYN-002';
function twoObjectDataset(over: Partial<Dataset> = {}): Dataset {
  const base = syntheticDataset();
  return {
    ...base,
    objects: [
      ...base.objects,
      { id: OBJ2, title: 'Synthetic textile B', policyId: 'POL-SYN-20K', exposureHistoryComplete: true },
    ],
    policies: [
      ...base.policies,
      { id: 'POL-SYN-20K', label: 'Synthetic 20k allowance', allowanceLuxHours: 20_000, maxLux: 50, provenance: 'synthetic' },
    ],
    ...over,
  };
}

describe('exact equality and floating-point precision', () => {
  it('accepts a combined exposure exactly equal to the remaining allowance', () => {
    // remaining 30,000; reserved 12,000; proposal 45 days = 18,000 → headroom exactly 0
    const e = evaluated(syntheticDataset(), plan({ days: 45 }));
    expect(e.status).toBe('feasible');
    expect(e.budgets[0]?.headroomLuxHours).toBe(0);
  });

  it('is exact where naive floating-point arithmetic would wrongly reject', () => {
    // Naive: 1.2 − (0.1 + 0.2) = 0.8999999999999999 < 0.1 × 3 × 3 = 0.9000000000000001
    expect(1.2 - (0.1 + 0.2) < 0.1 * 3 * 3).toBe(true);
    const ds = syntheticDataset({
      policies: [{ id: 'POL-SYN-120K', label: 'tiny', allowanceLuxHours: 1.2, provenance: 'synthetic' }],
      exposureRecords: [
        { id: 'R1', objectId: OBJ, start: '2026-01-01', luxHours: 0.1 },
        { id: 'R2', objectId: OBJ, start: '2026-02-01', luxHours: 0.2 },
      ],
      reservations: [],
    });
    const e = evaluated(ds, plan({ days: 3, hoursPerDay: 3, placements: [{ objectId: OBJ, lux: 0.1 }], replacesLineageIds: [] }));
    expect(e.status).toBe('feasible');
    expect(e.budgets[0]).toMatchObject({ remainingLuxHours: 0.9, proposedLuxHours: 0.9, headroomLuxHours: 0 });
  });

  it('rejects inputs with more than 3 decimal places instead of silently rounding', () => {
    expect(() => exposure(50.0001, 8, 1)).toThrow(PrecisionError);
    const r = assessPlan(syntheticDataset(), plan({ placements: [{ objectId: OBJ, lux: 49.9999 }] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]?.code).toBe('EXCESS_PRECISION');
  });

  it('handles decimal inputs exactly', () => {
    expect(toLuxHours(exposure(50.1, 7.3, 3))).toBe(1097.19);
  });
});

describe('zero values', () => {
  it('treats an explicit zero record as zero, and a zero-lux proposal as zero exposure', () => {
    const ds = syntheticDataset({
      exposureRecords: [{ id: 'R0', objectId: OBJ, start: '2026-01-01', luxHours: 0 }],
      reservations: [],
    });
    const e = evaluated(ds, plan({ placements: [{ objectId: OBJ, lux: 0 }], replacesLineageIds: [] }));
    expect(e.status).toBe('feasible');
    expect(e.budgets[0]).toMatchObject({ historicalLuxHours: 0, proposedLuxHours: 0 });
  });

  it('a zero allowance blocks any positive proposal', () => {
    const ds = syntheticDataset({
      policies: [{ id: 'POL-SYN-120K', label: 'zero', allowanceLuxHours: 0, provenance: 'synthetic' }],
      exposureRecords: [],
      reservations: [],
    });
    expect(codes(evaluated(ds, plan({ replacesLineageIds: [] })))).toContain('BUDGET_EXHAUSTED');
  });

  it('rejects a zero-day plan as invalid input', () => {
    const r = assessPlan(syntheticDataset(), plan({ days: 0 }));
    expect(r.ok).toBe(false);
  });
});

describe('missing data is never treated as zero', () => {
  it('missing policy assignment → indeterminate, not feasible', () => {
    const ds = syntheticDataset({ objects: [{ id: OBJ, title: 'No policy', exposureHistoryComplete: true }] });
    const e = evaluated(ds);
    expect(e.status).toBe('indeterminate');
    expect(codes(e)).toContain('MISSING_POLICY');
    expect(e.budgets[0]?.remainingLuxHours).toBeNull();
  });

  it('reference to an undefined policy → indeterminate', () => {
    const ds = syntheticDataset({ policies: [] });
    expect(evaluated(ds).status).toBe('indeterminate');
  });

  it('a record without lux-hours or parameters → indeterminate history', () => {
    const base = syntheticDataset();
    const ds = { ...base, exposureRecords: [...base.exposureRecords, { id: 'REC-GAP', objectId: OBJ, start: '2026-05-01', lux: 50 }] };
    const e = evaluated(ds, plan({ days: 30 }));
    expect(e.status).toBe('indeterminate');
    expect(e.violations.find((v) => v.code === 'MISSING_EXPOSURE_DATA')?.message).toContain('REC-GAP');
    expect(e.budgets[0]?.historicalLuxHours).toBeNull();
  });

  it('an object with no records and history not marked complete → indeterminate', () => {
    const ds = syntheticDataset({
      objects: [{ id: OBJ, title: 'Unknown history', policyId: 'POL-SYN-120K', exposureHistoryComplete: false }],
      exposureRecords: [],
    });
    expect(evaluated(ds, plan({ days: 30 })).status).toBe('indeterminate');
  });

  it('the known lower bound can still prove a conflict when history is incomplete', () => {
    const base = syntheticDataset();
    const ds = { ...base, exposureRecords: [...base.exposureRecords, { id: 'REC-GAP', objectId: OBJ, start: '2026-05-01' }] };
    const e = evaluated(ds, plan({ days: 60 }));
    expect(e.status).toBe('rejected');
    expect(e.violations.find((v) => v.code === 'ALLOWANCE_EXCEEDED_LOWER_BOUND')?.excessLuxHours).toBe(6_000);
  });

  it('search with only indeterminate candidates returns no best plan', () => {
    const r = searchPlans(syntheticDataset({ policies: [] }), requirement());
    expect(r.ok && r.best).toBe(null);
    if (r.ok) expect(r.indeterminate).toHaveLength(3);
  });
});

describe('input validation', () => {
  it.each([
    ['impossible calendar date', { asOf: '2027-02-30' }],
    ['non-ISO date', { asOf: '15/01/2027' }],
  ])('rejects %s', (_label, over) => {
    const r = searchPlans(syntheticDataset(over), requirement());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.code)).toContain('INVALID_DATE');
  });

  it('accepts leap days and rejects invalid ones', () => {
    expect(parseDay('2028-02-29')).not.toBeNull();
    expect(parseDay('2027-02-29')).toBeNull();
  });

  it('rejects an invalid reservation date', () => {
    const ds = syntheticDataset({ reservations: [reservation({ id: 'X', lineageId: 'L', start: '2027-13-01' })] });
    const r = searchPlans(ds, requirement());
    expect(!r.ok && r.issues.some((i) => i.path === 'reservations[0].start')).toBe(true);
  });

  it('rejects negative values everywhere they can appear', () => {
    const ds = syntheticDataset({
      policies: [{ id: 'POL-SYN-120K', label: 'neg', allowanceLuxHours: -1, provenance: 'synthetic' }],
      exposureRecords: [{ id: 'R', objectId: OBJ, start: '2026-01-01', luxHours: -5 }],
      reservations: [reservation({ id: 'X', lineageId: 'L', lux: -50 })],
    });
    const r = searchPlans(ds, requirement({ luxOptions: [-10] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.filter((i) => i.code === 'NEGATIVE_VALUE').map((i) => i.path)).toEqual([
      'policies[0].allowanceLuxHours',
      'exposureRecords[0].luxHours',
      'reservations[0].lux',
      'luxOptions[0]',
    ]);
  });

  it('rejects historical records dated on or after asOf', () => {
    const ds = syntheticDataset({ exposureRecords: [{ id: 'R', objectId: OBJ, start: '2027-02-01', luxHours: 1 }] });
    const r = searchPlans(ds, requirement());
    expect(!r.ok && r.issues[0]?.code).toBe('RECORD_IN_FUTURE');
  });

  it('rejects duplicate identifiers across each collection and within a requirement', () => {
    const base = syntheticDataset();
    const ds = {
      ...base,
      objects: [...base.objects, base.objects[0]!],
      exposureRecords: [...base.exposureRecords, base.exposureRecords[0]!],
    };
    const r = searchPlans(ds, requirement({ optionalObjectIds: [OBJ] }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.filter((i) => i.code === 'DUPLICATE_ID').map((i) => i.path)).toEqual([
        'objects[1].id',
        'exposureRecords[2].id',
        'objects',
      ]);
    }
  });

  it('rejects a plan that places the same object twice', () => {
    const r = assessPlan(syntheticDataset(), plan({ placements: [{ objectId: OBJ, lux: 50 }, { objectId: OBJ, lux: 40 }] }));
    expect(!r.ok && r.issues[0]?.code).toBe('DUPLICATE_ID');
  });
});

describe('reservations: revisions, cancellations and conflicts', () => {
  it('only the latest revision of a lineage counts', () => {
    const ds = syntheticDataset({
      reservations: [
        reservation({ id: 'F-r1', lineageId: 'LIN-FUTURE', revision: 1, days: 30 }), // 12,000
        reservation({ id: 'F-r2', lineageId: 'LIN-FUTURE', revision: 2, days: 20 }), //  8,000
      ],
    });
    const e = evaluated(ds, plan({ days: 45, replacesLineageIds: [] }));
    expect(e.budgets[0]?.reservedFutureLuxHours).toBe(8_000);
    expect(resolveReservations(ds.reservations).supersededIds).toEqual(['F-r1']);
  });

  it('is independent of input order for revisions', () => {
    const rs = [
      reservation({ id: 'F-r3', lineageId: 'LIN-FUTURE', revision: 3, days: 10 }),
      reservation({ id: 'F-r1', lineageId: 'LIN-FUTURE', revision: 1 }),
      reservation({ id: 'F-r2', lineageId: 'LIN-FUTURE', revision: 2 }),
    ];
    expect(resolveReservations(rs).effective.map((r) => r.id)).toEqual(['F-r3']);
    expect(resolveReservations([...rs].reverse()).effective.map((r) => r.id)).toEqual(['F-r3']);
  });

  it('a cancelled latest revision withdraws the commitment', () => {
    const ds = syntheticDataset({
      reservations: [
        reservation({ id: 'F-r1', lineageId: 'LIN-FUTURE' }),
        reservation({ id: 'F-r2', lineageId: 'LIN-FUTURE', revision: 2, status: 'cancelled' }),
      ],
    });
    const e = evaluated(ds, plan({ days: 60, replacesLineageIds: [] }));
    expect(e.budgets[0]?.reservedFutureLuxHours).toBe(0);
    expect(e.status).toBe('feasible'); // 24,000 ≤ 30,000 once the reservation is cancelled
  });

  it('two different reservations claiming the same revision are rejected', () => {
    const ds = syntheticDataset({
      reservations: [reservation({ id: 'A', lineageId: 'L' }), reservation({ id: 'B', lineageId: 'L', days: 5 })],
    });
    const r = searchPlans(ds, requirement());
    expect(!r.ok && r.issues[0]?.code).toBe('DUPLICATE_REVISION');
  });

  it('overlapping commitments for one object are flagged and both counted', () => {
    const ds = syntheticDataset({
      reservations: [
        reservation({ id: 'A', lineageId: 'L-A', start: '2027-09-01', days: 30 }),
        reservation({ id: 'B', lineageId: 'L-B', start: '2027-09-20', days: 10 }), // 4,000
      ],
    });
    const e = evaluated(ds, plan({ days: 30, replacesLineageIds: [] }));
    expect(codes(e)).toContain('RESERVATION_CONFLICT');
    expect(e.violations.find((v) => v.code === 'RESERVATION_CONFLICT')?.severity).toBe('warning');
    expect(e.budgets[0]?.reservedFutureLuxHours).toBe(16_000);
  });

  it('a proposal overlapping another exhibition reservation is a schedule conflict', () => {
    const ds = syntheticDataset({ reservations: [reservation({ id: 'A', lineageId: 'L-A', start: '2027-03-20', days: 5 })] });
    const e = evaluated(ds, plan({ days: 30, replacesLineageIds: [] }));
    expect(codes(e)).toContain('SCHEDULE_OVERLAP');
  });

  it('counts only the not-yet-recorded portion of a reservation already under way', () => {
    // Started 2027-01-05, asOf 2027-01-15: 10 days elapsed (assumed in records), 20 remain → 8,000
    const ds = syntheticDataset({ reservations: [reservation({ id: 'A', lineageId: 'L-A', start: '2027-01-05', days: 30 })] });
    const e = evaluated(ds, plan({ days: 30, replacesLineageIds: [] }));
    expect(e.budgets[0]?.reservedFutureLuxHours).toBe(8_000);
  });

  it('can exclude tentative reservations when configured', () => {
    const ds = syntheticDataset({ reservations: [reservation({ id: 'A', lineageId: 'L-A', status: 'tentative' })] });
    const strict = assessPlan(ds, plan({ replacesLineageIds: [] }));
    const lenient = assessPlan(ds, plan({ replacesLineageIds: [] }), { countTentative: false });
    expect(strict.ok && strict.evaluation.budgets[0]?.reservedFutureLuxHours).toBe(12_000);
    expect(lenient.ok && lenient.evaluation.budgets[0]?.reservedFutureLuxHours).toBe(0);
  });
});

describe('budgets, eligibility and multiple objects', () => {
  it('already exhausted budget blocks display and is explained', () => {
    const ds = syntheticDataset({
      exposureRecords: [{ id: 'R', objectId: OBJ, start: '2020-01-01', luxHours: 125_000 }],
      reservations: [],
    });
    const e = evaluated(ds, plan({ days: 30, replacesLineageIds: [] }));
    expect(codes(e)).toEqual(['BUDGET_EXHAUSTED']);
    expect(e.explanation[0]).toContain('already exhausted');
  });

  it('enforces the lower of policy and object lux limits', () => {
    const ds = syntheticDataset({
      objects: [{ id: OBJ, title: 'x', policyId: 'POL-SYN-120K', exposureHistoryComplete: true, restrictions: { maxLux: 30 } }],
    });
    expect(codes(evaluated(ds, plan({ days: 30 })))).toContain('LUX_LIMIT');
    expect(evaluated(ds, plan({ days: 30, placements: [{ objectId: OBJ, lux: 30 }] })).status).toBe('feasible');
  });

  it('enforces venue and availability restrictions', () => {
    const ds = syntheticDataset({
      objects: [
        {
          id: OBJ,
          title: 'x',
          policyId: 'POL-SYN-120K',
          exposureHistoryComplete: true,
          restrictions: { excludedVenueIds: ['VEN-MAIN'], availableUntil: '2027-03-15' },
        },
      ],
    });
    expect(codes(evaluated(ds, plan({ days: 30 })))).toEqual(['VENUE_RESTRICTED', 'OUTSIDE_AVAILABILITY']);
  });

  it('availableUntil is inclusive', () => {
    const ds = syntheticDataset({
      objects: [{ id: OBJ, title: 'x', policyId: 'POL-SYN-120K', exposureHistoryComplete: true, restrictions: { availableUntil: '2027-03-30' } }],
    });
    // 2027-03-01 + 30 days → last display day 2027-03-30
    expect(evaluated(ds, plan({ days: 30 })).status).toBe('feasible');
    expect(codes(evaluated(ds, plan({ days: 31 })))).toContain('OUTSIDE_AVAILABILITY');
  });

  it('one conflicting object rejects the plan and is named in the explanation', () => {
    const ds = twoObjectDataset();
    // OBJ2: 20,000 allowance, no history; 50 × 8 × 60 = 24,000 → 4,000 over
    const e = evaluated(ds, plan({ days: 60, placements: [{ objectId: OBJ2, lux: 50 }], replacesLineageIds: [] }));
    expect(e.status).toBe('rejected');
    expect(e.explanation[0]).toContain(OBJ2);
    expect(e.violations[0]?.excessLuxHours).toBe(4_000);
  });

  it('search trades off optional objects and light levels deterministically', () => {
    const ds = twoObjectDataset();
    const req = requirement({ optionalObjectIds: [OBJ2], luxOptions: [50, 30], dayOptions: { min: 45, max: 60, step: 15 } });
    const r = searchPlans(ds, req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // days{60,45} × hours{8} × lux{50,30}^1 × (1+2)^1 = 12
    expect(r.searchSpaceSize).toBe(12);
    expect(r.exhaustive).toBe(true);
    // Best keeps both objects at the preferred 60 days by lowering light: OBJ 30 lux → 14,400 (+12,000 = 26,400 ≤ 30,000); OBJ2 30 lux → 14,400 ≤ 20,000
    expect(r.best?.plan.id).toBe(`d60-h8-${OBJ}@30,${OBJ2}@30`);
    const again = searchPlans(ds, req);
    expect(again.ok && again.feasible.map((p) => p.plan.id)).toEqual(r.feasible.map((p) => p.plan.id));
    expect(r.feasible.length + r.rejected.length + r.indeterminate.length).toBe(12);
  });
});

describe('search bounds and infeasibility', () => {
  it('reports no feasible arrangement after an exhaustive search', () => {
    const ds = syntheticDataset({ exposureRecords: [{ id: 'R', objectId: OBJ, start: '2020-01-01', luxHours: 119_000 }] });
    const r = searchPlans(ds, requirement());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.best).toBeNull();
    expect(r.exhaustive).toBe(true);
    expect(r.rejected).toHaveLength(3);
    expect(r.bestStatement).toBe('No feasible plan exists within the specified search space (all 3 candidates examined).');
    for (const p of r.rejected) expect(p.evaluation.explanation.length).toBeGreaterThan(0);
  });

  it('a truncated search never claims to be complete', () => {
    const r = searchPlans(syntheticDataset(), requirement(), { maxCandidates: 1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.examined).toBe(1);
    expect(r.exhaustive).toBe(false);
    expect(r.bestStatement).toContain('No feasible plan found among 1 of 3 candidates; the search was truncated');
  });
});
