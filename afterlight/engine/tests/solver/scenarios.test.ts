/** Required scenarios A–H on the SYNTHETIC demo fixture. */
import { describe, expect, it } from 'vitest';
import { solver } from '../../src/index.js';
import { demo, exA, parsed, role, run } from './helpers.js';

const BEST_SUB = 'EX-SYN-A:d60h8[R-FEATURE=OBJ-SYN-02@50,R-SUPPORT=OBJ-SYN-04@50]';
const ALT_45 = 'EX-SYN-A:d45h8[R-FEATURE=OBJ-SYN-01@50,R-SUPPORT=OBJ-SYN-04@50]';
const exposureOf = (e: solver.PlanEvaluation, id: string) => e.exposure.find((x) => x.objectId === id)!;

describe('fixture', () => {
  it('meets the demonstration-scale requirements', () => {
    const f = demo();
    expect(f.synthetic).toBe(true);
    expect(f.objects).toHaveLength(6);
    expect(f.exhibitions).toHaveLength(3);
    expect(f.reservations.filter((r) => r.status === 'locked')).toHaveLength(1);
    expect(f.loanRestrictions).toHaveLength(1);
    expect(f.objects.filter((o) => !o.exposureHistoryComplete)).toHaveLength(1);
    expect(f.exhibitions.filter((e) => e.editable)).toHaveLength(1);
    expect(exA(f).roles.filter((r) => r.eligibleObjectIds.length > 1)).toHaveLength(2);
  });
});

describe('Scenario A — original 30-day plan is feasible', () => {
  it('as-requested evaluation resolves everything', () => {
    const f = demo();
    f.changeRequest = null;
    const r = run(f);
    expect(r.asRequested?.resolution).toBe('ALL_RESOLVED');
    expect(exposureOf(r.asRequested!, 'OBJ-SYN-01')).toMatchObject({ committedLuxHours: 12_000, proposedLuxHours: 12_000, combinedLuxHours: 24_000, headroomLuxHours: 6_000 });
    expect(r.alternatives[0]?.plan.id).toBe('EX-SYN-A:d30h8[R-FEATURE=OBJ-SYN-01@50,R-SUPPORT=OBJ-SYN-04@50]');
    expect(r.alternatives[0]?.rank?.changes).toBe(0);
  });
});

describe('Scenario B — extending to 60 days causes a 6,000 lux-hour excess', () => {
  it('as-requested plan is rejected with the exact excess and explanation', () => {
    const r = run(demo());
    const a = r.asRequested!;
    expect(a.resolution).toBe('REJECTED');
    const v = a.violations.find((x) => x.code === 'ALLOWANCE_EXCEEDED')!;
    expect(v.objectId).toBe('OBJ-SYN-01');
    expect(v.excessLuxHours).toBe(6_000);
    expect(v.exhibitionIds).toEqual(['EX-SYN-A', 'EX-SYN-B']);
    expect(exposureOf(a, 'OBJ-SYN-01')).toMatchObject({ proposedLuxHours: 24_000, committedLuxHours: 12_000, combinedLuxHours: 36_000, headroomLuxHours: -6_000 });
    expect(a.explanation.join(' ')).toContain('6,000 lux-hours beyond the remaining allowance of 30,000 lux-hours');
  });
});

describe('Scenario C — a 45-day alternative resolves the conflict', () => {
  it('is generated, fully resolved, and lands exactly on the allowance', () => {
    const r = run(demo());
    const alt = r.alternatives.find((x) => x.plan.id === ALT_45)!;
    expect(alt.resolution).toBe('ALL_RESOLVED');
    expect(alt.durationChanges).toEqual([{ exhibitionId: 'EX-SYN-A', requestedDays: 60, plannedDays: 45 }]);
    expect(exposureOf(alt, 'OBJ-SYN-01')).toMatchObject({ proposedLuxHours: 18_000, combinedLuxHours: 30_000, headroomLuxHours: 0 });
    expect(alt.changedAssignments).toEqual([]);
  });
});

describe('Scenario D — an eligible substitution preserves the 60-day run', () => {
  it('is the top-ranked plan, with the change and preserved commitments listed', () => {
    const r = run(demo());
    expect(r.status).toBe('FEASIBLE_COMPLETE');
    const best = r.alternatives[0]!;
    expect(best.plan.id).toBe(BEST_SUB);
    expect(best.durationChanges).toEqual([]);
    expect(best.changedAssignments).toEqual([{ exhibitionId: 'EX-SYN-A', roleId: 'R-FEATURE', from: 'OBJ-SYN-01@50', to: 'OBJ-SYN-02@50' }]);
    expect(best.preservedCommitments.map((c) => c.reservationId)).toEqual(['RES-SYN-B-r1', 'RES-SYN-C-r1']);
    expect(best.resolvesAllAffectedExhibitions).toBe(true);
    expect(best.exhibitions.every((e) => e.status === 'ok')).toBe(true);
    // ranked strictly before every shortened plan
    const idx45 = r.alternatives.findIndex((x) => x.plan.id === ALT_45);
    expect(idx45).toBeGreaterThan(0);
  });
});

describe('Scenario E — a substitution that clashes with another exhibition is rejected', () => {
  it('OBJ-SYN-03 at 60 days overlaps the approved EX-SYN-C', () => {
    const s = parsed(demo());
    const e = solver.evaluatePlan(s, [
      { exhibitionId: 'EX-SYN-A', days: 60, hoursPerDay: 8, assignments: [
        { roleId: 'R-FEATURE', kind: 'single', objectId: 'OBJ-SYN-03', lux: 50 },
        { roleId: 'R-SUPPORT', kind: 'single', objectId: 'OBJ-SYN-04', lux: 50 },
      ] },
    ]);
    expect(e.resolution).toBe('REJECTED');
    expect(e.violations.filter((v) => !v.preExisting).map((v) => v.code)).toEqual(['OVERLAPPING_ASSIGNMENT']);
    expect(e.explanation[1]).toContain('EX-SYN-C');
    const r = run(demo());
    expect(r.alternatives.some((a) => a.plan.id.includes('R-FEATURE=OBJ-SYN-03@50') && a.plan.id.includes('d60'))).toBe(false);
    expect(r.rejectedSamples.some((x) => x.partialPlanId === 'EX-SYN-A:d60h8[R-FEATURE=OBJ-SYN-03@50]')).toBe(true);
  });

  it('the loan-restricted object is rejected at the main venue', () => {
    const r = run(demo());
    expect(r.rejectedSamples.some((x) => x.violations.some((v) => v.code === 'EXCLUDED_VENUE' && v.objectId === 'OBJ-SYN-05'))).toBe(true);
  });
});

describe('Scenario F — no feasible arrangement exists', () => {
  it('is proven infeasible after an exhaustive search', () => {
    const f = demo();
    exA(f).minDays = 60;
    role(f, 'R-FEATURE').eligibleObjectIds = ['OBJ-SYN-01'];
    role(f, 'R-FEATURE').allowRotation = false;
    role(f, 'R-FEATURE').luxOptions = [50]; // the 35 lux option would otherwise resolve it
    const r = run(f);
    expect(r.status).toBe('INFEASIBLE_PROVEN');
    expect(r.complete).toBe(true);
    expect(r.alternatives).toEqual([]);
    expect(r.statement).toMatch(/^Searched all 6 candidates\. No plan satisfies every hard constraint/);
    expect(r.rejectedSamples[0]?.explanation[0]).toContain('6,000 lux-hours beyond');
  });
});

describe('Scenario G — missing history prevents a reliable decision', () => {
  it('reports INDETERMINATE, never assumes zero, and never claims infeasibility', () => {
    const f = demo();
    f.objects.find((o) => o.id === 'OBJ-SYN-01')!.exposureHistoryComplete = false;
    role(f, 'R-FEATURE').eligibleObjectIds = ['OBJ-SYN-01'];
    role(f, 'R-FEATURE').allowRotation = false;
    role(f, 'R-SUPPORT').eligibleObjectIds = ['OBJ-SYN-04'];
    const r = run(f);
    expect(r.status).toBe('INDETERMINATE');
    expect(r.counts.allResolved).toBe(0);
    expect(r.counts.indeterminate).toBeGreaterThan(0);
    expect(r.indeterminateSamples[0]?.violations.some((v) => v.code === 'ALLOWANCE_UNKNOWN')).toBe(true);
    // the 60-day plans exceed even the known lower bound, so they are still rejected outright
    expect(r.rejectedSamples.some((x) => x.partialPlanId.startsWith('EX-SYN-A:d60'))).toBe(true);
  });

  it('estimated history with stated uncertainty gives INDETERMINATE only when the outcome depends on it', () => {
    const f = demo();
    const h = f.historicalExposure.find((x) => x.id === 'HIS-SYN-01b')!;
    h.quality = 'estimated';
    h.uncertaintyLuxHours = 1000;
    f.changeRequest = { ...f.changeRequest!, requestedDays: 45 }; // 18,000 + 12,000 = exactly the nominal remaining
    const a = run(f).asRequested!;
    expect(a.resolution).toBe('INDETERMINATE');
    expect(a.violations.find((v) => v.objectId === 'OBJ-SYN-01')?.code).toBe('ALLOWANCE_UNCERTAIN');
    f.changeRequest = { ...f.changeRequest, requestedDays: 30 };
    expect(run(f).asRequested?.resolution).toBe('ALL_RESOLVED');
  });
});

describe('Scenario H — a changed reservation replaces the older proposal without double counting', () => {
  it('superseded revisions and replaced proposals are excluded from exposure', () => {
    const s = parsed(demo());
    expect(s.replacedReservationIds).toEqual(['RES-SYN-A-FEAT-r2', 'RES-SYN-A-SUP-r1']);
    expect(s.fixedUses.map((u) => u.reservationId)).toEqual(['RES-SYN-B-r1', 'RES-SYN-C-r1']);
    const r = run(demo());
    const best = r.alternatives[0]!;
    // OBJ-SYN-01 carries only the locked 12,000: neither the r1 (20 d) nor r2 (30 d) proposal is counted
    expect(exposureOf(best, 'OBJ-SYN-01')).toMatchObject({ committedLuxHours: 12_000, proposedLuxHours: 0 });
  });
});
