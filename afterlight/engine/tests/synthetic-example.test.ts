import { describe, expect, it } from 'vitest';
import { assessPlan, exposure, historicalExposure, searchPlans, toLuxHours } from '../src/index.js';
import { OBJ, plan, requirement, syntheticDataset } from './fixtures.js';

function evaluate(over: Parameters<typeof plan>[0] = {}) {
  const r = assessPlan(syntheticDataset(), plan(over));
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.evaluation;
}

describe('required synthetic example', () => {
  it('computes lux-hours for the original and updated proposals', () => {
    expect(toLuxHours(exposure(50, 8, 30))).toBe(12_000);
    expect(toLuxHours(exposure(50, 8, 60))).toBe(24_000);
    expect(toLuxHours(exposure(50, 8, 45))).toBe(18_000);
  });

  it('aggregates historical exposure from computed and measured records', () => {
    const h = historicalExposure(syntheticDataset().exposureRecords, OBJ);
    expect(h.status).toBe('complete');
    if (h.status === 'complete') expect(toLuxHours(h.total)).toBe(90_000);
  });

  it('original 30-day proposal fits: 12,000 + 12,000 reserved within 30,000 remaining', () => {
    const e = evaluate({ days: 30 });
    expect(e.status).toBe('feasible');
    expect(e.budgets[0]).toMatchObject({
      allowanceLuxHours: 120_000,
      historicalLuxHours: 90_000,
      remainingLuxHours: 30_000,
      reservedFutureLuxHours: 12_000,
      proposedLuxHours: 12_000,
      combinedLuxHours: 24_000,
      headroomLuxHours: 6_000,
    });
  });

  it('updated 60-day proposal conflicts by exactly 6,000 lux-hours', () => {
    const e = evaluate({ days: 60 });
    expect(e.status).toBe('rejected');
    expect(e.budgets[0]).toMatchObject({ proposedLuxHours: 24_000, combinedLuxHours: 36_000, headroomLuxHours: -6_000 });
    const v = e.violations.find((x) => x.code === 'ALLOWANCE_EXCEEDED');
    expect(v?.excessLuxHours).toBe(6_000);
    expect(e.explanation.join(' ')).toContain('6,000 lux-hours beyond the remaining allowance of 30,000 lux-hours');
  });

  it('45-day alternative exactly meets the remaining allowance (equality is allowed)', () => {
    const e = evaluate({ days: 45 });
    expect(e.status).toBe('feasible');
    expect(e.budgets[0]).toMatchObject({ combinedLuxHours: 30_000, headroomLuxHours: 0 });
  });

  it('does not double-count the original proposal the update replaces', () => {
    // Without declaring the replacement, the tentative original is counted too
    // and also occupies the same dates.
    const e = evaluate({ days: 45, replacesLineageIds: [] });
    expect(e.status).toBe('rejected');
    expect(e.budgets[0]?.reservedFutureLuxHours).toBe(24_000);
    expect(e.violations.map((v) => v.code)).toEqual(expect.arrayContaining(['ALLOWANCE_EXCEEDED', 'SCHEDULE_OVERLAP']));
  });

  it('search enumerates 30/45/60 days, rejects 60 with an explanation, and ranks 45 first', () => {
    const r = searchPlans(syntheticDataset(), requirement());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.searchSpaceSize).toBe(3);
    expect(r.examined).toBe(3);
    expect(r.exhaustive).toBe(true);
    expect(r.best?.plan.days).toBe(45);
    expect(r.feasible.map((p) => p.plan.days)).toEqual([45, 30]);
    expect(r.rejected.map((p) => p.plan.days)).toEqual([60]);
    expect(r.rejected[0]?.evaluation.explanation.length).toBeGreaterThan(0);
    expect(r.bestStatement).toContain('fully examined search space (3 candidates)');
    expect(r.bestStatement).not.toMatch(/global/i);
  });
});
