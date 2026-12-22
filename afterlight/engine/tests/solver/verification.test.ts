/** Correctness evidence: reference comparison, invariance, boundaries, revisions, truncation. */
import { describe, expect, it } from 'vitest';
import { solver } from '../../src/index.js';
import { generate } from './generator.js';
import { demo, exA, parsed, rng, run, shuffled } from './helpers.js';

function compareWithReference(f: ReturnType<typeof demo>): { ok: boolean; total: number } {
  const p = solver.parseScenario(f);
  if (!p.ok) return { ok: false, total: 0 };
  const prod = solver.solve(p.scenario, { timeLimitMs: Number.POSITIVE_INFINITY, maxNodes: 1e9, topK: 1e9, maxRejectedSamples: 0 });
  const ref = solver.referenceSolve(f);
  const refCount = (r: string) => ref.leaves.filter((l) => l.resolution === r).length;
  expect(prod.complete).toBe(true);
  expect(prod.searchSpaceSize).toBe(ref.total);
  expect(prod.counts).toEqual({
    allResolved: refCount('ALL_RESOLVED'),
    changeOnly: refCount('CHANGE_ONLY'),
    indeterminate: refCount('INDETERMINATE'),
    rejected: refCount('REJECTED'),
  });
  expect(prod.alternatives.map((a) => a.plan.id)).toEqual(ref.ranked);
  const refById = new Map(ref.leaves.map((l) => [l.id, l]));
  for (const a of prod.alternatives) {
    // production leaf classification agrees with its own from-scratch evaluation and with the reference
    expect(a.resolution).toBe(refById.get(a.plan.id)!.resolution);
    expect(a.rank!.changes).toBe(refById.get(a.plan.id)!.changes);
  }
  for (const s of prod.indeterminateSamples) expect(refById.get(s.plan.id)!.resolution).toBe('INDETERMINATE');
  return { ok: true, total: ref.total };
}

describe('independent reference solver agreement', () => {
  it('agrees on the demo fixture (all 324 candidates)', () => {
    expect(compareWithReference(demo())).toEqual({ ok: true, total: 324 });
  });

  it('agrees on 300 deterministic generated instances', () => {
    let compared = 0;
    let candidates = 0;
    const statuses = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const f = generate(seed);
      const res = compareWithReference(f);
      if (res.ok) {
        compared++;
        candidates += res.total;
        statuses.add(run(f).status);
      }
    }
    expect(compared).toBeGreaterThanOrEqual(280); // the generator should almost always produce valid input
    expect(candidates).toBeGreaterThan(5_000);
    // the generated set must exercise every terminal status that a complete search can produce
    expect([...statuses].sort()).toEqual(['FEASIBLE_COMPLETE', 'INDETERMINATE', 'INFEASIBLE_PROVEN']);
  });
});

describe('permutation invariance', () => {
  it('shuffling every input list leaves results unchanged', () => {
    const base = run(demo());
    const r = rng(7);
    for (let i = 0; i < 10; i++) {
      const f = demo();
      f.objects = shuffled(f.objects, r);
      f.policies = shuffled(f.policies, r);
      f.historicalExposure = shuffled(f.historicalExposure, r);
      f.reservations = shuffled(f.reservations, r);
      f.exhibitions = shuffled(f.exhibitions, r);
      f.loanRestrictions = shuffled(f.loanRestrictions, r);
      for (const ex of f.exhibitions) for (const role of ex.roles) role.luxOptions = shuffled(role.luxOptions, r);
      const x = run(f);
      expect(x.status).toBe(base.status);
      expect(x.counts).toEqual(base.counts);
      expect(x.alternatives.map((a) => a.plan.id)).toEqual(base.alternatives.map((a) => a.plan.id));
      expect(x.rejectedSamples.map((s) => s.partialPlanId)).toEqual(base.rejectedSamples.map((s) => s.partialPlanId));
    }
  });

  it('is invariant on generated instances too', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const f = generate(seed);
      if (!solver.parseScenario(f).ok) continue;
      const g = generate(seed);
      const r = rng(seed * 31);
      g.objects = shuffled(g.objects, r);
      g.reservations = shuffled(g.reservations, r);
      g.exhibitions = shuffled(g.exhibitions, r);
      g.historicalExposure = shuffled(g.historicalExposure, r);
      expect(run(g).alternatives.map((a) => a.plan.id)).toEqual(run(f).alternatives.map((a) => a.plan.id));
    }
  });
});

describe('boundaries', () => {
  const plan = (objectId: string, days: number): solver.ExhibitionDecision[] => [
    { exhibitionId: 'EX-SYN-A', days, hoursPerDay: 8, assignments: [
      { roleId: 'R-FEATURE', kind: 'single', objectId, lux: 50 },
      { roleId: 'R-SUPPORT', kind: 'single', objectId: 'OBJ-SYN-04', lux: 50 },
    ] },
  ];
  it('exact allowance is feasible; one lux-hour less allowance is not', () => {
    expect(solver.evaluatePlan(parsed(demo()), plan('OBJ-SYN-01', 45)).resolution).toBe('ALL_RESOLVED');
    const f = demo();
    f.policies[0]!.allowanceLuxHours = 119_999;
    const e = solver.evaluatePlan(parsed(f), plan('OBJ-SYN-01', 45));
    expect(e.resolution).toBe('REJECTED');
    expect(e.violations.find((v) => v.code === 'ALLOWANCE_EXCEEDED')?.excessLuxHours).toBe(1);
  });

  it('date windows: adjacent is allowed, a one-day overlap is not', () => {
    const s = parsed(demo());
    // EX-SYN-C starts 2027-04-10. 40 days from 2027-03-01 ends 2027-04-09 (adjacent); 41 days touches 04-10.
    const codes = (d: number) => solver.evaluatePlan(s, plan('OBJ-SYN-03', d)).violations.map((v) => v.code);
    expect(codes(40)).not.toContain('OVERLAPPING_ASSIGNMENT');
    expect(codes(41)).toContain('OVERLAPPING_ASSIGNMENT');
  });

  it('unavailability windows are inclusive of their end day', () => {
    const f = demo();
    f.availability.push({ id: 'AV-1', objectId: 'OBJ-SYN-02', kind: 'UNAVAILABLE', start: '2027-01-20', endInclusive: '2027-03-01', reason: 'synthetic treatment' });
    const v = solver.evaluatePlan(parsed(f), plan('OBJ-SYN-02', 30)).violations;
    expect(v.map((x) => x.code)).toContain('UNAVAILABLE');
    f.availability[0]!.endInclusive = '2027-02-28';
    expect(solver.evaluatePlan(parsed(f), plan('OBJ-SYN-02', 30)).resolution).toBe('ALL_RESOLVED');
  });

  it('maximum continuous display duration and lux range are enforced', () => {
    const f = demo();
    f.policies[0]!.maxContinuousDays = 44;
    expect(solver.evaluatePlan(parsed(f), plan('OBJ-SYN-02', 45)).violations.map((v) => v.code)).toContain('DURATION_EXCEEDED');
    const g = demo();
    g.policies[0]!.minLux = 45;
    const e = solver.evaluatePlan(parsed(g), [{ exhibitionId: 'EX-SYN-A', days: 30, hoursPerDay: 8, assignments: [
      { roleId: 'R-FEATURE', kind: 'single', objectId: 'OBJ-SYN-01', lux: 50 },
      { roleId: 'R-SUPPORT', kind: 'single', objectId: 'OBJ-SYN-04', lux: 40 },
    ] }]);
    expect(e.violations.map((v) => v.code)).toContain('LUX_OUT_OF_RANGE');
  });

  it('a hand-built plan using an ineligible object is rejected', () => {
    const e = solver.evaluatePlan(parsed(demo()), plan('OBJ-SYN-04', 30));
    expect(e.resolution).toBe('REJECTED');
    expect(e.violations.map((v) => v.decisionIssue)).toContain('INELIGIBLE_OBJECT');
  });
});

describe('locked commitments and revisions', () => {
  const issues = (f: unknown) => {
    const p = solver.parseScenario(f);
    return p.ok ? [] : p.issues.map((i) => i.code);
  };

  it('every generated plan lists the locked commitment as preserved', () => {
    const r = run(demo());
    for (const a of [...r.alternatives, ...r.indeterminateSamples]) {
      expect(a.preservedCommitments.some((c) => c.reservationId === 'RES-SYN-B-r1' && c.status === 'locked')).toBe(true);
    }
  });

  it('a new revision that alters a locked commitment is refused', () => {
    const f = demo();
    f.reservations.push({ ...f.reservations.find((x) => x.id === 'RES-SYN-B-r1')!, id: 'RES-SYN-B-r2', revision: 2, days: 20 });
    expect(issues(f)).toEqual(['LOCKED_COMMITMENT_CHANGE']);
  });

  it('cancelling a locked commitment is refused (it cannot silently disappear)', () => {
    const f = demo();
    f.reservations.push({ ...f.reservations.find((x) => x.id === 'RES-SYN-B-r1')!, id: 'RES-SYN-B-r2', revision: 2, status: 'cancelled' });
    expect(issues(f)).toEqual(['LOCKED_COMMITMENT_CHANGE']);
  });

  it('re-issuing an identical locked revision is accepted', () => {
    const f = demo();
    f.reservations.push({ ...f.reservations.find((x) => x.id === 'RES-SYN-B-r1')!, id: 'RES-SYN-B-r2', revision: 2 });
    expect(issues(f)).toEqual([]);
  });

  it('a change request against a locked exhibition is refused', () => {
    const f = demo();
    f.changeRequest = { id: 'CHG-X', exhibitionId: 'EX-SYN-B', baseRevision: 1, requestedDays: 10 };
    expect(issues(f)).toContain('LOCKED_COMMITMENT_CHANGE');
  });

  it('an approved exhibition cannot be marked editable', () => {
    const f = demo();
    f.exhibitions.find((e) => e.id === 'EX-SYN-C')!.editable = true;
    expect(issues(f)).toContain('INVALID_EDITABLE');
  });

  it('a stale change request (old revision) is refused', () => {
    const f = demo();
    f.changeRequest = { ...f.changeRequest!, baseRevision: 2 };
    expect(issues(f)).toEqual(['STALE_REVISION']);
  });

  it('a lower revision listed after a higher one does not override it', () => {
    const f = demo();
    f.reservations.reverse();
    expect(parsed(f).replacedReservationIds).toEqual(['RES-SYN-A-FEAT-r2', 'RES-SYN-A-SUP-r1']);
  });
});

describe('input validation', () => {
  const codes = (f: unknown) => {
    const p = solver.parseScenario(f);
    return p.ok ? [] : p.issues.map((i) => i.code);
  };
  it('rejects wrong format/version, non-synthetic data, duplicates and bad values', () => {
    expect(codes({ ...demo(), version: 2 })).toEqual(['FORMAT']);
    expect(codes({ ...demo(), synthetic: false })).toEqual(['NOT_SYNTHETIC']);
    const dup = demo();
    dup.objects.push({ ...dup.objects[0]! });
    expect(codes(dup)).toContain('DUPLICATE_ID');
    const rev = demo();
    rev.reservations.push({ ...rev.reservations[0]!, id: 'RES-NEW' });
    expect(codes(rev)).toContain('DUPLICATE_REVISION');
    const bad = demo();
    bad.asOf = '2027-02-30';
    bad.policies[0]!.allowanceLuxHours = -1;
    exA(bad).requestedDays = 1.5;
    expect(codes(bad)).toEqual(expect.arrayContaining(['INVALID_DATE', 'INVALID_NUMBER']));
  });
  it('rejects a non-object without throwing', () => {
    expect(codes(null)).toEqual(['TYPE']);
    expect(codes('x')).toEqual(['TYPE']);
  });
});

describe('search limits never overstate completeness', () => {
  it('node cap on a feasible instance → FEASIBLE_BOUNDED', () => {
    const r = run(demo(), { maxNodes: 20 });
    expect(r.complete).toBe(false);
    expect(r.stoppedBy).toBe('maxNodes');
    expect(r.status).toBe('FEASIBLE_BOUNDED');
    expect(r.statement).toContain('better plans may exist');
  });

  it('node cap before any feasible plan → SEARCH_INCOMPLETE, never INFEASIBLE_PROVEN', () => {
    const r = run(demo(), { maxNodes: 3 });
    expect(r.status).toBe('SEARCH_INCOMPLETE');
    expect(r.statement).toContain('NOT proof that none exists');
  });

  it('a truncated infeasible instance is SEARCH_INCOMPLETE; the complete one is INFEASIBLE_PROVEN', () => {
    const f = demo();
    exA(f).minDays = 60;
    exA(f).roles[0]!.eligibleObjectIds = ['OBJ-SYN-01'];
    exA(f).roles[0]!.allowRotation = false;
    exA(f).roles[0]!.luxOptions = [50];
    expect(run(f).status).toBe('INFEASIBLE_PROVEN');
    expect(run(f, { maxNodes: 1 }).status).toBe('SEARCH_INCOMPLETE');
  });

  it('time limit stops the search and is reported', () => {
    const r = solver.solve(parsed(demo()), { timeLimitMs: 1e-9 });
    expect(r.stoppedBy).toBe('timeLimit');
    expect(r.complete).toBe(false);
    expect(['FEASIBLE_BOUNDED', 'SEARCH_INCOMPLETE']).toContain(r.status);
  });

  it('is deterministic across repeated runs', () => {
    const a = run(demo());
    const b = run(demo());
    expect(JSON.stringify({ ...a, elapsedMs: 0 })).toBe(JSON.stringify({ ...b, elapsedMs: 0 }));
  });
});
