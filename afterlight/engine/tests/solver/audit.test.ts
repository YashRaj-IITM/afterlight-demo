/**
 * Audit remediation (P0-1, P0-2, P1-1, P1-2, P1-3) and adversarial acceptance tests A–H.
 * Every scenario here is SYNTHETIC.
 */
import { describe, expect, it } from 'vitest';
import { solver } from '../../src/index.js';
import { generate } from './generator.js';
import { demo, exA, parsed, rng, run, type MutableScenario } from './helpers.js';

type Dec = solver.ExhibitionDecision;
const single = (roleId: string, objectId: string, lux = 50) => ({ roleId, kind: 'single' as const, objectId, lux });
const decA = (days: number, feature: unknown, support: unknown = single('R-SUPPORT', 'OBJ-SYN-04'), hours: unknown = 8): unknown[] => [
  { exhibitionId: 'EX-SYN-A', days, hoursPerDay: hours, assignments: [feature, support] },
];
const issueCodes = (s: solver.NormalizedScenario, d: unknown) => {
  const v = solver.validateDecisions(s, d);
  return v.ok ? [] : v.issues.map((i) => i.code);
};

// --------------------------------------------------------------------------- chain scenario (tests A/B)

/** Three simultaneous editable exhibitions: A∈{1,2}, B∈{2,3}, C∈{3,4}; originally A=1, B=2, C=3. */
function chain(): MutableScenario {
  const objs = ['OBJ-1', 'OBJ-2', 'OBJ-3', 'OBJ-4'];
  const ex = (id: string, eligible: string[]) => ({
    id, name: `chain ${id}`, venueId: 'VEN-SYN', start: '2027-03-01', revision: 1, status: 'proposed' as const, editable: true,
    requestedDays: 30, hoursPerDay: 8,
    roles: [{ id: 'R', label: `${id} role`, required: true, eligibleObjectIds: eligible, allowRotation: false, luxOptions: [50] }],
  });
  const res = (id: string, exhibitionId: string, objectId: string) => ({
    id, lineageId: `L-${id}`, revision: 1, objectId, exhibitionId, roleId: 'R', status: 'proposed' as const, start: '2027-03-01', days: 30, lux: 50, hoursPerDay: 8,
  });
  return {
    format: 'afterlight.scenario', version: 1, synthetic: true, label: 'SYNTHETIC cascading substitution', asOf: '2027-01-15',
    accountingPeriod: { id: 'AP-SYN', label: 'synthetic', start: '2020-01-01', endInclusive: '2029-12-31' },
    policies: [{ id: 'P', label: 'synthetic', allowanceLuxHours: 100_000, maxLux: 50, provenance: 'synthetic' }],
    objects: objs.map((id) => ({ id, title: `synthetic ${id}`, policyId: 'P', exposureHistoryComplete: true })),
    historicalExposure: [], loanRestrictions: [],
    availability: [{ id: 'AV-1', objectId: 'OBJ-1', kind: 'UNAVAILABLE', start: '2027-02-01', endInclusive: '2027-06-30', reason: 'synthetic treatment' }],
    exhibitions: [ex('EX-A', ['OBJ-1', 'OBJ-2']), ex('EX-B', ['OBJ-2', 'OBJ-3']), ex('EX-C', ['OBJ-3', 'OBJ-4'])],
    reservations: [res('RA', 'EX-A', 'OBJ-1'), res('RB', 'EX-B', 'OBJ-2'), res('RC', 'EX-C', 'OBJ-3')],
    changeRequest: null,
  };
}

describe('TEST A — cascading substitution', () => {
  it('discovers A→2, B→3, C→4 and keeps every exhibition filled', () => {
    const r = run(chain());
    expect(r.asRequested!.resolution).toBe('REJECTED'); // OBJ-1 unavailable
    expect(r.status).toBe('FEASIBLE_COMPLETE');
    expect(r.counts.allResolved).toBe(1);
    const best = r.alternatives[0]!;
    expect(best.plan.id).toBe('EX-A:d30h8[R=OBJ-2@50];EX-B:d30h8[R=OBJ-3@50];EX-C:d30h8[R=OBJ-4@50]');
    expect(best.resolution).toBe('ALL_RESOLVED');
    expect(best.exhibitions.every((e) => e.status === 'ok')).toBe(true);
    expect(best.changedAssignments).toHaveLength(3);
    expect(r.independentCheck.disagreements).toEqual([]);
    const ref = solver.referenceSolve(chain());
    expect(ref.ranked).toEqual([best.plan.id]);
  });
});

describe('TEST B — proven infeasibility vs. incomplete search', () => {
  const blocked = () => {
    const f = chain();
    f.availability.push({ id: 'AV-4', objectId: 'OBJ-4', kind: 'UNAVAILABLE', start: '2027-02-01', endInclusive: '2027-06-30', reason: 'synthetic loan' });
    return f;
  };
  it('reports INFEASIBLE_PROVEN only after exhaustive examination', () => {
    const r = run(blocked());
    expect(r.status).toBe('INFEASIBLE_PROVEN');
    expect(r.complete).toBe(true);
    expect(r.candidatesPrunedAsRejected + r.leavesEvaluated).toBe(r.searchSpaceSize);
    expect(solver.referenceSolve(blocked()).ranked).toEqual([]);
  });
  it('a node or time cap leaves it SEARCH_INCOMPLETE', () => {
    expect(run(blocked(), { maxNodes: 2 }).status).toBe('SEARCH_INCOMPLETE');
    // The time limit is checked every 64 nodes; this tiny space may finish first, so assert the invariant:
    const t = solver.solve(parsed(blocked()), { timeLimitMs: 1e-9 });
    if (!t.complete) expect(t.status).toBe('SEARCH_INCOMPLETE');
    if (t.status === 'INFEASIBLE_PROVEN') expect(t.complete).toBe(true);
  });
});

describe('TEST C — lender restriction overrides an allowance that fits', () => {
  const f = () => {
    const x = demo();
    x.changeRequest = null;
    x.loanRestrictions.push({ id: 'LR-SYN-02-LUX', objectId: 'OBJ-SYN-02', kind: 'MAX_LUX', lux: 50 });
    x.policies[0]!.maxLux = 100;
    exA(x).roles[0]!.luxOptions = [60];
    return x;
  };
  it('rejects 60 lux against a 50 lux lender maximum and names the restriction', () => {
    const s = parsed(f());
    const e = solver.evaluatePlan(s, decA(30, single('R-FEATURE', 'OBJ-SYN-02', 60)));
    expect(e.resolution).toBe('REJECTED');
    const v = e.violations.find((x) => x.code === 'LUX_OUT_OF_RANGE')!;
    expect(v.message).toContain('loan restriction LR-SYN-02-LUX');
    // cumulative exposure alone would have been within allowance
    expect(20_000 + 60 * 8 * 30).toBeLessThan(120_000);
    expect(solver.referenceVerifyPlan(f(), decA(30, single('R-FEATURE', 'OBJ-SYN-02', 60))).resolution).toBe('REJECTED');
  });
});

describe('TEST D — stale decision requires re-verification', () => {
  it('detects a changed Jira due date and a changed scenario revision', () => {
    const f60 = demo();
    const s60 = parsed(f60);
    const best = run(f60).alternatives[0]!;
    const check = solver.verifyPlanForProposal(s60, best.plan.decisions);
    expect(check.ok).toBe(true);
    const jira = (due: string) => ({ kind: 'jira' as const, issueKey: 'DEMO-1', dueDate: due, issueUpdated: null });
    const saved = solver.buildEvidence(s60, 1, 'EX-SYN-A', jira('2027-04-29'));
    expect(solver.evidenceChanges(saved, solver.buildEvidence(s60, 1, 'EX-SYN-A', jira('2027-04-29')))).toEqual([]);

    // authoritative input changes: due date moves, so the requested duration becomes 45 days
    const f45 = demo();
    f45.changeRequest = { ...f45.changeRequest!, requestedDays: 45 };
    const s45 = parsed(f45);
    const changes = solver.evidenceChanges(saved, solver.buildEvidence(s45, 1, 'EX-SYN-A', jira('2027-04-14')));
    expect(changes).toContain('Jira DEMO-1 due date changed from 2027-04-29 to 2027-04-14.');
    expect(changes).toContain('Requested duration changed from 60 to 45 days.');
    // and the old 60-day plan is no longer even a valid decision under the new evidence
    const recheck = solver.verifyPlanForProposal(s45, best.plan.decisions);
    expect(recheck.ok).toBe(false);
    expect(recheck.ok ? [] : recheck.issues.map((i) => i.code)).toContain('INVALID_DURATION');
    // a workspace revision bump with identical content is informational only (Stage 2B semantics)
    expect(solver.evidenceChanges(saved, solver.buildEvidence(s60, 2, 'EX-SYN-A', jira('2027-04-29')))).toEqual([]);
  });
});

describe('Stage 2B — decision-relevant evidence semantics', () => {
  const jira = (due: string, updated: string | null = null) => ({ kind: 'jira' as const, issueKey: 'DEMO-1', dueDate: due, issueUpdated: updated });
  const ev = (f: MutableScenario, rev = 1, change: solver.ChangeEvidence = jira('2027-04-29')) => solver.buildEvidence(parsed(f), rev, 'EX-SYN-A', change);
  const saved = () => ev(demo());

  it('ignores informational changes: Jira updated timestamp, workspace revision, labels, titles, names, notes, solver limits', () => {
    expect(solver.evidenceChanges(saved(), ev(demo(), 7, jira('2027-04-29', '2027-01-20T10:00:00.000+0000')))).toEqual([]);
    const f = demo() as any;
    f.label = 'SYNTHETIC renamed scenario';
    f.policies[0].label = 'renamed policy';
    f.objects[0].title = 'Synthetic watercolour 1 (retitled)';
    f.exhibitions[0].name = 'Renamed synthetic exhibition';
    f.exhibitions[0].roles[0].label = 'Renamed role';
    f.loanRestrictions[0].note = 'edited note';
    f.accountingPeriod.label = 'relabelled period';
    f.solver = { ...(f.solver ?? {}), maxNodes: 12345 };
    const e = ev(f);
    expect(solver.evidenceChanges(saved(), e)).toEqual([]);
    expect(e.decisionDigest).toBe(saved().decisionDigest);
    expect(solver.proposalIdentity('P', e)).toBe(solver.proposalIdentity('P', saved()));
    expect(e.fullScenarioDigest).not.toBe(saved().fullScenarioDigest); // still recorded
  });

  it('invalidates on every decision-relevant source and names what changed', () => {
    const cases: [string, (f: any) => void, string][] = [
      ['policy allowance', (f) => (f.policies[0].allowanceLuxHours += 1000), 'Exposure policies: POL-SYN-PAPER changed.'],
      ['policy lux range', (f) => (f.policies[0].maxLux = 45), 'Exposure policies: POL-SYN-PAPER changed.'],
      ['reservation lux', (f) => (f.reservations.find((r: any) => r.id === 'RES-SYN-B-r1').lux = 40), 'Reservations: RES-SYN-B-r1 changed.'],
      ['reservation added', (f) => f.reservations.push({ ...f.reservations.find((r: any) => r.id === 'RES-SYN-C-r1'), id: 'RES-SYN-C-r2', revision: 2 }), 'Reservations: RES-SYN-C-r2 added.'],
      ['reservation status', (f) => (f.reservations.find((r: any) => r.id === 'RES-SYN-C-r1').status = 'cancelled'), 'Reservations: RES-SYN-C-r1 changed.'],
      ['history', (f) => (f.historicalExposure[0].luxHours = (f.historicalExposure[0].luxHours ?? 0) + 1), 'Historical exposure records: HIS-SYN-01a changed.'],
      ['history uncertainty', (f) => Object.assign(f.historicalExposure[0], { quality: 'estimated', uncertaintyLuxHours: 500 }), 'Historical exposure records: HIS-SYN-01a changed.'],
      ['loan restriction removed', (f) => (f.loanRestrictions = []), 'Loan restrictions: LR-SYN-05 removed.'],
      ['eligibility', (f) => (f.exhibitions[0].roles[0].eligibleObjectIds = f.exhibitions[0].roles[0].eligibleObjectIds.slice(0, 2)), 'Exhibitions and roles: EX-SYN-A changed.'],
      ['object policy', (f) => (f.objects[1].exposureHistoryComplete = !f.objects[1].exposureHistoryComplete), 'Objects: OBJ-SYN-02 changed.'],
      ['asOf', (f) => (f.asOf = '2027-01-16'), 'Evaluation date (asOf) changed.'],
    ];
    for (const [name, mutate, message] of cases) {
      const f = demo();
      mutate(f);
      const r = solver.parseScenario(f);
      expect(r.ok, name).toBe(true);
      const changes = solver.evidenceChanges(saved(), ev(f));
      expect(changes, name).toContain(message);
      expect(ev(f).decisionDigest, name).not.toBe(saved().decisionDigest);
    }
    // Jira identity and due date
    expect(solver.evidenceChanges(saved(), ev(demo(), 1, { ...jira('2027-04-29'), issueKey: 'DEMO-2' }))).toContain('Linked Jira evidence changed from DEMO-1 to DEMO-2.');
    expect(solver.evidenceChanges(saved(), ev(demo(), 1, { kind: 'none' }))).toContain('Linked Jira evidence changed from DEMO-1 to none.');
  });

  it('never treats missing, malformed or older-format saved evidence as unchanged', () => {
    const cur = saved();
    for (const bad of [undefined, null, {}, 'x', { ...cur, evidenceVersion: 1 }, { ...cur, change: null }, { ...cur, decisionDigest: 5 }]) {
      expect(solver.evidenceChanges(bad, cur)).toEqual(['The saved evidence is missing or in an older format, so this proposal must be re-verified.']);
    }
    // a Stage 2A record (no evidenceVersion)
    const legacy = { workspaceRevision: 1, scenarioDigest: 'abc', accountingPeriodId: 'AP', exhibitionId: 'EX-SYN-A', exhibitionRevision: 1, requestedDays: 60, change: { kind: 'none' } };
    expect(solver.evidenceChanges(legacy, cur)).toHaveLength(1);
  });
});

describe('TEST E — missing evidence is never assumed to be zero or approval', () => {
  it('missing history records → INDETERMINATE, never ALL_RESOLVED', () => {
    const f = demo();
    f.historicalExposure = f.historicalExposure.filter((h) => h.objectId !== 'OBJ-SYN-02');
    f.objects.find((o) => o.id === 'OBJ-SYN-02')!.exposureHistoryComplete = false;
    const e = solver.evaluatePlan(parsed(f), decA(60, single('R-FEATURE', 'OBJ-SYN-02')));
    expect(e.resolution).toBe('INDETERMINATE');
    expect(e.violations.map((v) => v.code)).toContain('ALLOWANCE_UNKNOWN');
    expect(solver.verifyPlanForProposal(parsed(f), decA(60, single('R-FEATURE', 'OBJ-SYN-02'))).ok).toBe(false);
  });
  it('missing exposure policy → MISSING_POLICY, plan cannot be proposed', () => {
    const f = demo();
    delete (f.objects.find((o) => o.id === 'OBJ-SYN-02') as { policyId?: string }).policyId;
    const e = solver.evaluatePlan(parsed(f), decA(60, single('R-FEATURE', 'OBJ-SYN-02')));
    expect(e.resolution).toBe('INDETERMINATE');
    expect(e.violations.map((v) => v.code)).toContain('MISSING_POLICY');
  });
  it('a record without a value makes history unknown rather than zero', () => {
    const f = demo();
    f.historicalExposure.push({ id: 'HIS-X', objectId: 'OBJ-SYN-02', start: '2026-01-01', quality: 'measured', lux: 50 });
    const row = solver.evaluatePlan(parsed(f), decA(60, single('R-FEATURE', 'OBJ-SYN-02'))).exposure.find((x) => x.objectId === 'OBJ-SYN-02');
    expect(row?.historicalLuxHours.upper).toBeNull();
  });
});

describe('TEST F / P0-1 — malformed external decisions are rejected with structured errors', () => {
  const s = parsed(demo());
  const cases: [string, unknown, string][] = [
    ['negative days', decA(-60, single('R-FEATURE', 'OBJ-SYN-01')), 'INVALID_DURATION'],
    ['below minimum days', decA(1, single('R-FEATURE', 'OBJ-SYN-01')), 'INVALID_DURATION'],
    ['above requested days', decA(61, single('R-FEATURE', 'OBJ-SYN-02')), 'INVALID_DURATION'],
    ['fractional days', decA(45.5, single('R-FEATURE', 'OBJ-SYN-02')), 'INVALID_DURATION'],
    ['excessive hours', decA(60, single('R-FEATURE', 'OBJ-SYN-02'), single('R-SUPPORT', 'OBJ-SYN-04'), 25), 'INVALID_HOURS'],
    ['tiny hours', decA(60, single('R-FEATURE', 'OBJ-SYN-02'), single('R-SUPPORT', 'OBJ-SYN-04'), 0.001), 'INVALID_HOURS'],
    ['duplicate role', [{ exhibitionId: 'EX-SYN-A', days: 60, hoursPerDay: 8, assignments: [single('R-FEATURE', 'OBJ-SYN-02'), single('R-FEATURE', 'OBJ-SYN-01'), single('R-SUPPORT', 'OBJ-SYN-04')] }], 'DUPLICATE_ROLE'],
    ['unknown role', [{ exhibitionId: 'EX-SYN-A', days: 60, hoursPerDay: 8, assignments: [single('R-FEATURE', 'OBJ-SYN-02'), single('R-SUPPORT', 'OBJ-SYN-04'), single('R-X', 'OBJ-SYN-01')] }], 'UNKNOWN_ROLE'],
    ['missing role', [{ exhibitionId: 'EX-SYN-A', days: 60, hoursPerDay: 8, assignments: [single('R-FEATURE', 'OBJ-SYN-02')] }], 'MISSING_ROLE'],
    ['required role vacant', decA(60, { roleId: 'R-FEATURE', kind: 'vacant' }), 'REQUIRED_ROLE_VACANT'],
    ['identical rotation objects', decA(60, { roleId: 'R-FEATURE', kind: 'rotation', firstObjectId: 'OBJ-SYN-02', secondObjectId: 'OBJ-SYN-02', lux: 50 }), 'ROTATION_SAME_OBJECT'],
    ['disallowed rotation', decA(60, single('R-FEATURE', 'OBJ-SYN-02'), { roleId: 'R-SUPPORT', kind: 'rotation', firstObjectId: 'OBJ-SYN-04', secondObjectId: 'OBJ-SYN-06', lux: 50 }), 'ROTATION_NOT_ALLOWED'],
    ['ineligible substitute', decA(60, single('R-FEATURE', 'OBJ-SYN-05')), 'INELIGIBLE_OBJECT'],
    ['unknown object', decA(60, single('R-FEATURE', 'OBJ-NOPE')), 'UNKNOWN_OBJECT'],
    ['lux not permitted', decA(60, single('R-FEATURE', 'OBJ-SYN-02', 45)), 'LUX_NOT_PERMITTED'],
    ['NaN lux', decA(60, single('R-FEATURE', 'OBJ-SYN-02', Number.NaN)), 'INVALID_LUX'],
    ['locked exhibition', [{ exhibitionId: 'EX-SYN-B', days: 1, hoursPerDay: 8, assignments: [] }, ...decA(60, single('R-FEATURE', 'OBJ-SYN-02'))], 'NOT_EDITABLE'],
    ['unknown exhibition', [{ exhibitionId: 'EX-NOPE', days: 1, hoursPerDay: 8, assignments: [] }], 'UNKNOWN_EXHIBITION'],
    ['duplicate decision', [...decA(60, single('R-FEATURE', 'OBJ-SYN-02')), ...decA(45, single('R-FEATURE', 'OBJ-SYN-02'))], 'DUPLICATE_DECISION'],
    ['no decision', [], 'MISSING_DECISION'],
    ['assignments not an array', [{ exhibitionId: 'EX-SYN-A', days: 60, hoursPerDay: 8, assignments: 'x' }], 'MALFORMED'],
    ['not an array', { exhibitionId: 'EX-SYN-A' }, 'MALFORMED'],
  ];
  for (const [label, d, code] of cases) {
    it(`${label} → ${code}, REJECTED, never ranked, reference agrees it is invalid`, () => {
      expect(issueCodes(s, d)).toContain(code);
      const e = solver.evaluatePlan(s, d);
      expect(e.resolution).toBe('REJECTED');
      expect(e.rank).toBeNull();
      expect(e.violations.some((v) => v.code === 'INVALID_DECISION' && v.decisionIssue === code)).toBe(true);
      expect(solver.referenceVerifyPlan(demo(), d).valid).toBe(false);
    });
  }
  it('a one-day rotation is rejected by validation and by the search', () => {
    const f = demo();
    f.changeRequest = null;
    exA(f).requestedDays = 1;
    exA(f).minDays = 1;
    const s1 = parsed(f);
    const d = decA(1, { roleId: 'R-FEATURE', kind: 'rotation', firstObjectId: 'OBJ-SYN-02', secondObjectId: 'OBJ-SYN-03', lux: 50 });
    expect(issueCodes(s1, d)).toContain('ROTATION_TOO_SHORT');
    const r = run(f);
    expect(r.alternatives.some((a) => a.plan.id.includes('>'))).toBe(false);
    expect(r.rejectedSamples.some((x) => x.violations.some((v) => v.decisionIssue === 'ROTATION_TOO_SHORT'))).toBe(true);
    const ref = solver.referenceSolve(f);
    expect(r.alternatives.map((a) => a.plan.id)).toEqual(ref.ranked.slice(0, r.alternatives.length));
  });
});

describe('TEST G / P1-1 — numeric overflow yields structured errors, never exceptions', () => {
  const variants: [string, (f: MutableScenario) => void, string[]][] = [
    ['allowance 1e12', (f) => void (f.policies[0]!.allowanceLuxHours = 1e12), ['INVALID_NUMBER']],
    ['history days 1e12', (f) => void ((f.historicalExposure[0] as { days?: number }).days = 1e12), ['INVALID_NUMBER']],
    ['requestedDays 1e12', (f) => { exA(f).requestedDays = 1e12; f.changeRequest = null; }, ['INVALID_NUMBER']],
    ['change request 1e12 days', (f) => void (f.changeRequest = { ...f.changeRequest!, requestedDays: 1e12 }), ['INVALID_NUMBER']],
    ['lux 1e300', (f) => void (exA(f).roles[0]!.luxOptions = [1e300]), ['INVALID_NUMBER']],
    ['revision 1e15', (f) => void (f.reservations[0]!.revision = 1e15), ['INVALID_NUMBER']],
    ['solver maxNodes 1e18', (f) => void (f.solver = { maxNodes: 1e18 }), ['INVALID_NUMBER']],
    ['Infinity', (f) => void (f.policies[0]!.allowanceLuxHours = Number.POSITIVE_INFINITY), ['INVALID_NUMBER']],
    [
      'many in-range values whose total overflows',
      (f) => {
        for (let i = 0; i < 4_000; i++) f.historicalExposure.push({ id: `HX-${i}`, objectId: 'OBJ-SYN-02', start: '2020-01-01', quality: 'measured', luxHours: 1_000_000_000 });
      },
      ['NUMERIC_RANGE'],
    ],
    ['oversized list', (f) => void (f.objects = Array.from({ length: 6_000 }, (_, i) => ({ id: `O${i}`, title: 't', exposureHistoryComplete: true }))), ['NUMERIC_RANGE']],
  ];
  for (const [label, mutate, codes] of variants) {
    it(`${label} → ${codes.join(', ')}`, () => {
      const f = demo();
      mutate(f);
      let r: solver.ParseResult | undefined;
      expect(() => (r = solver.parseScenario(f))).not.toThrow();
      expect(r!.ok).toBe(false);
      if (!r!.ok) expect(r!.issues.map((i) => i.code)).toEqual(expect.arrayContaining(codes));
    });
  }
  it('evaluatePlan with 1e12 days returns a structured rejection', () => {
    const e = solver.evaluatePlan(parsed(demo()), decA(1e12, single('R-FEATURE', 'OBJ-SYN-02')));
    expect(e.resolution).toBe('REJECTED');
    expect(e.violations[0]!.decisionIssue).toBe('INVALID_DURATION');
  });
});

describe('P1-2 — accounting period', () => {
  it('is required', () => {
    const f = demo() as Partial<MutableScenario>;
    delete f.accountingPeriod;
    const r = solver.parseScenario(f);
    expect(r.ok ? [] : r.issues.map((i) => i.code)).toContain('ACCOUNTING_PERIOD');
  });
  it('rejects history from another period instead of combining it', () => {
    const f = demo();
    (f.historicalExposure[1] as { accountingPeriodId?: string }).accountingPeriodId = 'AP-OTHER';
    const r = solver.parseScenario(f);
    expect(r.ok ? [] : r.issues.map((i) => i.message).join(' ')).toContain('cannot be combined');
    const g = demo();
    g.historicalExposure[0]!.start = '2018-06-01';
    const r2 = solver.parseScenario(g);
    expect(r2.ok ? [] : r2.issues.map((i) => i.code)).toContain('ACCOUNTING_PERIOD');
  });
  it('rejects a change that would run past the period end', () => {
    const f = demo();
    f.accountingPeriod.endInclusive = '2027-04-15';
    f.exhibitions = f.exhibitions.filter((e) => e.id === 'EX-SYN-A');
    f.reservations = f.reservations.filter((r) => r.exhibitionId === 'EX-SYN-A');
    const r = solver.parseScenario(f);
    expect(r.ok ? [] : r.issues.map((i) => i.path)).toContain('changeRequest.requestedDays');
  });
});

describe('P1-3 — reversing a rotation is a change', () => {
  it('A>B → B>A counts one change in production and in the reference', () => {
    const f = demo();
    f.changeRequest = null;
    f.reservations = f.reservations.filter((r) => r.lineageId !== 'LIN-SYN-A-FEAT');
    f.reservations.push(
      { id: 'R1', lineageId: 'L1', revision: 1, objectId: 'OBJ-SYN-02', exhibitionId: 'EX-SYN-A', roleId: 'R-FEATURE', status: 'proposed', start: '2027-03-01', days: 15, lux: 50, hoursPerDay: 8 },
      { id: 'R2', lineageId: 'L2', revision: 1, objectId: 'OBJ-SYN-01', exhibitionId: 'EX-SYN-A', roleId: 'R-FEATURE', status: 'proposed', start: '2027-03-16', days: 15, lux: 50, hoursPerDay: 8 },
    );
    const s = parsed(f);
    const same = decA(30, { roleId: 'R-FEATURE', kind: 'rotation', firstObjectId: 'OBJ-SYN-02', secondObjectId: 'OBJ-SYN-01', lux: 50 });
    const reversed = decA(30, { roleId: 'R-FEATURE', kind: 'rotation', firstObjectId: 'OBJ-SYN-01', secondObjectId: 'OBJ-SYN-02', lux: 50 });
    expect(solver.evaluatePlan(s, same).rank!.changes).toBe(0);
    expect(solver.evaluatePlan(s, reversed).rank!.changes).toBe(1);
    expect(solver.referenceVerifyPlan(f, reversed).changes).toBe(1);
  });
});

describe('TEST H — independent verification catches corrupted feasible plans', () => {
  const corruptions: [string, (d: Dec[]) => unknown][] = [
    ['ineligible object', (d) => d.map((x) => ({ ...x, assignments: x.assignments.map((a, i) => (i !== 0 ? a : a.kind === 'single' ? { ...a, objectId: 'OBJ-SYN-05' } : a.kind === 'rotation' ? { ...a, firstObjectId: 'OBJ-SYN-05' } : a)) }))],
    ['days above request', (d) => d.map((x) => ({ ...x, days: 999 }))],
    ['hours not permitted', (d) => d.map((x) => ({ ...x, hoursPerDay: 9 }))],
    ['lux not permitted', (d) => d.map((x) => ({ ...x, assignments: x.assignments.map((a) => (a.kind === 'vacant' ? a : { ...a, lux: 55 })) }))],
    ['role dropped', (d) => d.map((x) => ({ ...x, assignments: x.assignments.slice(1) }))],
    ['role duplicated', (d) => d.map((x) => ({ ...x, assignments: [...x.assignments, x.assignments[0]] }))],
    ['decision duplicated', (d) => [...d, ...d]],
  ];
  it('every corruption of every feasible demo alternative is caught by both verifiers', () => {
    const r = run(demo());
    expect(r.independentCheck).toMatchObject({ checked: r.alternatives.length + 1, disagreements: [] });
    for (const alt of r.alternatives) {
      const ok = solver.referenceVerifyPlan(demo(), alt.plan.decisions);
      expect(ok).toMatchObject({ valid: true, resolution: alt.resolution, id: alt.plan.id });
      for (const [, corrupt] of corruptions) {
        const bad = corrupt(alt.plan.decisions as Dec[]);
        expect(solver.validateDecisions(parsed(demo()), bad).ok).toBe(false);
        expect(solver.referenceVerifyPlan(demo(), bad).valid).toBe(false);
        expect(solver.evaluatePlan(parsed(demo()), bad).resolution).toBe('REJECTED');
      }
    }
  });
  it('random corruptions on generated instances: production and reference agree on validity and verdict', () => {
    const r = rng(2026);
    let compared = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const f = generate(seed);
      const p = solver.parseScenario(f);
      if (!p.ok) continue;
      const res = solver.solve(p.scenario, { timeLimitMs: Number.POSITIVE_INFINITY, topK: 5 });
      expect(res.independentCheck.disagreements).toEqual([]);
      for (const alt of res.alternatives) {
        const [, corrupt] = corruptions[Math.floor(r() * corruptions.length)]!;
        for (const d of [alt.plan.decisions, corrupt(alt.plan.decisions as Dec[])]) {
          const prodValid = solver.validateDecisions(p.scenario, d).ok;
          const ref = solver.referenceVerifyPlan(f, d);
          // Some corruptions can be legal in a generated instance (e.g. a 9 h option); validity must still agree.
          expect(ref.valid).toBe(prodValid);
          expect(ref.resolution).toBe(solver.evaluatePlan(p.scenario, d).resolution);
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(200);
  });
});

describe('P0-1 — every as-requested and alternative plan passes validation', () => {
  it('holds across generated instances', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const p = solver.parseScenario(generate(seed));
      if (!p.ok) continue;
      const res = solver.solve(p.scenario, { timeLimitMs: Number.POSITIVE_INFINITY });
      for (const a of res.alternatives) expect(solver.validateDecisions(p.scenario, a.plan.decisions).ok).toBe(true);
    }
  });
});
