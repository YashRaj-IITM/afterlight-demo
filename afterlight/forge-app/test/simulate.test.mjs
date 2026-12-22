// What-if simulator (forge-app/src/simulate.ts), the one implementation shared by the Custom UI
// and the Rovo actions. Pure engine calculations on the synthetic fixture; no Jira, no storage.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulate, validateWhatIf, evidenceInputs, SIM_LIMITS } from '../build-test/simulate.js';
import { solver } from '../build-test/vendor/engine/index.js';
import fixture from '../build-test/vendor/fixture.js';

const withDays = (days, base = fixture) => ({ ...structuredClone(base), changeRequest: { ...base.changeRequest, requestedDays: days } });
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };

// ------------------------------------------------------------------ 1. exact object-level figures (Evening Clouds, 75-day evidence)

test('simulator: Evening Clouds figures from the brief, computed by the engine (history 90,000 + locked 12,000, allowance 120,000, 8 h/day)', () => {
  const sc = withDays(75);
  const cases = [
    [75, 50, 132_000, -12_000, 'EXCEEDS_ALLOWANCE'],
    [75, 40, 126_000, -6_000, 'EXCEEDS_ALLOWANCE'],
    [75, 35, 123_000, -3_000, 'EXCEEDS_ALLOWANCE'],
    [75, 30, 120_000, 0, 'AT_ALLOWANCE'],
    [45, 50, 120_000, 0, 'AT_ALLOWANCE'],
  ];
  for (const [days, lux, total, remaining, status] of cases) {
    const r = simulate(sc, { days, lux });
    assert.equal(r.ok, true);
    const o = r.objectLimit;
    assert.equal(o.objectId, 'OBJ-SYN-01');
    assert.equal(o.historicalLuxHours.upper, 90_000);
    assert.equal(o.committedLuxHours, 12_000);
    assert.equal(o.allowanceLuxHours, 120_000);
    assert.equal(r.input.hoursPerDay, 8);
    assert.equal(o.totalLuxHours, total, `${days} d @ ${lux} lx`);
    assert.equal(o.remainingLuxHours, remaining, `${days} d @ ${lux} lx`);
    assert.equal(o.status, status, `${days} d @ ${lux} lx`);
  }
  // Boundaries: longest run at 50 lux, highest lux for 75 days.
  const b = simulate(sc, { days: 75, lux: 50 }).objectLimit.boundaries;
  assert.equal(b.maxDaysAtLux, 45);
  assert.equal(b.maxLuxForDays, 30);
  assert.equal(b.belowMinimumLighting, false, '30 lux is the policy minimum, so it is reachable');
});

test('simulator: exact allowance boundary passes the full check; one unit over fails (day and lux-hour)', () => {
  const sc = withDays(75);
  const at = simulate(sc, { days: 45, lux: 50 });
  assert.equal(at.status, 'FEASIBLE_VERIFIED');
  assert.equal(at.exhibitionCheck.performed && at.exhibitionCheck.referenceAgrees, true);
  const over = simulate(sc, { days: 46, lux: 50 });
  assert.equal(over.objectLimit.totalLuxHours, 120_400);
  assert.equal(over.status, 'EXCEEDS_ALLOWANCE');
  assert.equal(over.exhibitionCheck.conflicts.find((c) => c.code === 'ALLOWANCE_EXCEEDED').excessLuxHours, 400);
  // One lux-hour: allowance 119,999 makes the 75-day, 30-lux run exactly 1 lx·h over.
  const tight = withDays(75);
  tight.policies = tight.policies.map((p) => ({ ...p, allowanceLuxHours: 119_999 }));
  const one = simulate(tight, { days: 75, lux: 30 });
  assert.equal(one.objectLimit.remainingLuxHours, -1);
  assert.equal(one.objectLimit.status, 'EXCEEDS_ALLOWANCE');
  assert.equal(one.objectLimit.boundaries.maxLuxForDays, 29.998, '17,999 / 600 = 29.99833… rounded DOWN to 0.001 lx');
  assert.equal(one.objectLimit.boundaries.belowMinimumLighting, true, 'below the 30 lux minimum');
});

test('simulator: invalid or missing numbers are refused with field messages, never defaulted to zero', () => {
  const bad = [
    [{}, ['days', 'lux']],
    [{ days: 0, lux: 50 }, ['days']],
    [{ days: 1.5, lux: 50 }, ['days']],
    [{ days: -3, lux: 50 }, ['days']],
    [{ days: 'abc', lux: 50 }, ['days']],
    [{ days: 30, lux: 0 }, ['lux']],
    [{ days: 30, lux: Number.NaN }, ['lux']],
    [{ days: 30, lux: 1e9 }, ['lux']],
    [{ days: 30, lux: 30.0001 }, ['lux']],
    [{ days: 30, lux: 50, hoursPerDay: 25 }, ['hoursPerDay']],
    [{ days: 30, lux: 50, hoursPerDay: 0 }, ['hoursPerDay']],
    [{ days: 30, lux: 50, keepOriginal: 'yes' }, ['keepOriginal']],
    [{ days: 30, lux: 50, artworkId: 'x y' }, ['artworkId']],
  ];
  for (const [input, fields] of bad) {
    const r = simulate(fixture, input);
    assert.equal(r.ok, false, JSON.stringify(input));
    assert.equal(r.code, 'INVALID_INPUT');
    assert.deepEqual(r.fields.map((f) => f.field).sort(), fields.sort(), JSON.stringify(input));
  }
  assert.equal(validateWhatIf({ days: '45', lux: '50' }).ok, true, 'numeric strings from a form field are accepted');
});

test('simulator: missing historical exposure gives no total and no limit (never zero), and the full check is indeterminate', () => {
  const sc = withDays(75);
  sc.objects = sc.objects.map((o) => (o.id === 'OBJ-SYN-01' ? { ...o, exposureHistoryComplete: false } : o));
  const r = simulate(sc, { days: 45, lux: 50 });
  assert.equal(r.ok, true);
  assert.equal(r.objectLimit.status, 'UNKNOWN');
  assert.equal(r.objectLimit.historicalLuxHours.upper, null);
  assert.equal(r.objectLimit.totalLuxHours, null);
  assert.equal(r.objectLimit.remainingLuxHours, null);
  assert.equal(r.objectLimit.boundaries.maxDaysAtLux, null);
  assert.equal(r.objectLimit.boundaries.maxLuxForDays, null);
  assert.match(r.objectLimit.boundaries.note, /not assumed to be zero/);
  assert.equal(r.status, 'INSUFFICIENT_EVIDENCE');
  assert.ok(r.exhibitionCheck.missingEvidence.length > 0);
  assert.equal(r.verifiedBoundaries.longestVerifiedRunAtLux, null);
});

test('simulator: locked and approved commitments are always kept; there is no input that releases them', () => {
  const r = simulate(withDays(75), { days: 45, lux: 50, preserveCommitments: false, releaseLocked: true });
  assert.equal(r.objectLimit.committedLuxHours, 12_000);
  assert.deepEqual(r.objectLimit.commitments.map((c) => [c.exhibition, c.status, c.luxHours]), [['Partner Loan', 'locked', 12_000]]);
  const kept = r.exhibitionCheck.preservedCommitments.map((p) => `${p.exhibition}/${p.artwork}/${p.status}`).sort();
  assert.deepEqual(kept, ['Partner Loan/Evening Clouds/locked', 'Watercolour Survey/Harbour at Dusk/approved']);
});

test('simulator: original artwork kept by default; substitutes must be eligible; only permitted settings are fully checked', () => {
  const sc = withDays(75);
  const keep = simulate(sc, { days: 75, lux: 50 });
  const feat = keep.exhibitionCheck.decisions[0].assignments.find((a) => a.roleId === 'R-FEATURE');
  assert.deepEqual(feat, { roleId: 'R-FEATURE', kind: 'single', objectId: 'OBJ-SYN-01', lux: 50 });
  assert.equal(keep.input.keepsOriginal, true);

  const sub = simulate(sc, { days: 75, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-02' });
  assert.equal(sub.status, 'FEASIBLE_VERIFIED');
  assert.equal(sub.objectLimit.totalLuxHours, 50_000, 'Coastal Fog: 20,000 history + 75 × 50 × 8');

  assert.equal(simulate(sc, { days: 75, lux: 50, keepOriginal: false }).code, 'INVALID_INPUT');
  const inel = simulate(sc, { days: 75, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-04', roleId: 'R-FEATURE' });
  assert.equal(inel.code, 'IMPOSSIBLE_REQUEST', 'Willow Study cannot fill the feature role');
  assert.match(inel.message, /not eligible/);

  // 40 lux and 6 h/day are not permitted by the domain model: arithmetic only, never "verified".
  const l40 = simulate(sc, { days: 75, lux: 40 });
  assert.equal(l40.status, 'NOT_VERIFIED');
  assert.match(l40.exhibitionCheck.reasons.join(' '), /permitted: 50 or 35 lux/);
  assert.equal(l40.verifiedBoundaries.longestVerifiedRunAtLux, null);
  const h6 = simulate(sc, { days: 45, lux: 50, hoursPerDay: 6 });
  assert.equal(h6.status, 'NOT_VERIFIED');
  assert.equal(h6.objectLimit.runLuxHours, 45 * 50 * 6);
});

test('simulator: hypothetical state is isolated — the input scenario is never mutated and nothing is shared between calls', () => {
  const sc = deepFreeze(withDays(60));
  const before = JSON.stringify(sc);
  const a = simulate(sc, { days: 90, lux: 35 });
  const b = simulate(sc, { days: 45, lux: 50 });
  assert.equal(JSON.stringify(sc), before);
  assert.equal(sc.changeRequest.requestedDays, 60);
  assert.equal(a.exhibition.evidenceDays, 60);
  assert.equal(a.exhibition.hypotheticalDays, 90);
  assert.equal(a.exhibition.durationChangeDays, 30);
  assert.equal(b.exhibition.durationChangeDays, -15);
  assert.equal(JSON.stringify(simulate(sc, { days: 45, lux: 50 })), JSON.stringify(b), 'deterministic');
});

test('simulator: agrees with the solver — at the evidence settings it reproduces the as-requested plan; at the top plan’s settings, that plan', () => {
  for (const days of [60, 75]) {
    const sc = withDays(days);
    const p = solver.parseScenario(sc);
    const res = solver.solve(p.scenario);
    const start = evidenceInputs(sc);
    assert.deepEqual([start.days, start.lux, start.hoursPerDay, start.artworkId], [days, 50, 8, 'OBJ-SYN-01']);
    const sim = simulate(sc, start);
    assert.equal(sim.exhibitionCheck.resolution, res.asRequested.resolution);
    assert.deepEqual(sim.exhibitionCheck.exposure, res.asRequested.exposure);
    const best = res.alternatives[0];
    const feat = best.plan.decisions[0].assignments.find((a) => a.roleId === 'R-FEATURE');
    assert.equal(feat.kind, 'single');
    const alt = simulate(sc, { days: best.plan.decisions[0].days, lux: feat.lux, keepOriginal: false, artworkId: feat.objectId });
    assert.equal(alt.status, 'FEASIBLE_VERIFIED');
    assert.deepEqual(alt.exhibitionCheck.exposure, best.exposure);
  }
});

test('simulator: large bounded scan — the verified-limit search stops at its evaluation cap and says so', () => {
  const sc = withDays(60);
  sc.policies = sc.policies.map((p) => ({ ...p, maxContinuousDays: undefined }));
  sc.historicalExposure = sc.historicalExposure.map((h) => (h.id === 'HIS-SYN-01a' ? { ...h, days: 1 } : h.id === 'HIS-SYN-04a' ? { ...h, luxHours: 119_999 } : h));
  const t0 = performance.now();
  const r = simulate(sc, { days: 60, lux: 50, roleId: 'R-FEATURE' });
  const ms = performance.now() - t0;
  assert.equal(r.ok, true);
  assert.equal(r.objectLimit.boundaries.maxDaysAtLux, 194, 'Evening Clouds alone could run 194 days');
  assert.equal(r.verifiedBoundaries.longestVerifiedRunAtLux, null, 'Willow Study blocks every run');
  const span = r.verifiedBoundaries.scannedDays.to - r.verifiedBoundaries.scannedDays.from + 1;
  assert.ok(span <= SIM_LIMITS.maxScanEvaluations, `scanned ${span} run lengths`);
  assert.equal(r.verifiedBoundaries.scanComplete, false, 'a scan that stops early reports incomplete search');
  assert.match(r.verifiedBoundaries.note, /^Search incomplete/);
  assert.match(r.verifiedBoundaries.note, /limit of 120 evaluations/);
  assert.ok(ms < 5_000, `took ${ms.toFixed(0)} ms`);
});

// ------------------------------------------------------------------ Stage 6 addendum: acceptance cases

test('addendum §1: Evening Clouds at 50 lx × 8 h — 30/45/46/60/75 days give 114,000 / 120,000 / 120,400 / 126,000 / 132,000', () => {
  const sc = withDays(75);
  const want = { 30: 114_000, 45: 120_000, 46: 120_400, 60: 126_000, 75: 132_000 };
  for (const [d, total] of Object.entries(want)) {
    const o = simulate(sc, { days: Number(d), lux: 50, hoursPerDay: 8 }).objectLimit;
    assert.equal(o.historicalLuxHours.upper, 90_000);
    assert.equal(o.committedLuxHours, 12_000);
    assert.equal(o.allowanceLuxHours, 120_000);
    assert.equal(o.totalLuxHours, total, `${d} days`);
    assert.equal(o.boundaries.maxDaysAtLux, 45, 'maximum mathematical duration at 50 lx is 45 days');
  }
});

test('addendum §1: maximum illumination for 60 days is exactly 37.5 lx; a 32 lx lender cap takes precedence; ceilings never round up', () => {
  const b = simulate(withDays(75), { days: 60, lux: 50 }).objectLimit.boundaries;
  assert.equal(b.maxLuxByAllowance, 37.5);
  assert.equal(b.maxLuxForDays, 37.5);
  assert.equal(b.maxLuxLimitedBy, 'allowance');

  const capped = withDays(75);
  capped.loanRestrictions = [...capped.loanRestrictions, { id: 'LR-SYN-01', objectId: 'OBJ-SYN-01', kind: 'MAX_LUX', lux: 32, note: 'Synthetic lender cap' }];
  const c = simulate(capped, { days: 60, lux: 50 });
  assert.equal(c.objectLimit.boundaries.maxLuxByAllowance, 37.5, 'the budget alone still allows 37.5 lx');
  assert.equal(c.objectLimit.boundaries.maxLuxForDays, 32, 'the lender cap is lower, so it decides');
  assert.match(c.objectLimit.boundaries.maxLuxLimitedBy, /LR-SYN-01/);
  assert.ok(c.objectLimit.ruleNotes.some((n) => /above Evening Clouds's maximum of 32 lux/.test(n)));
  assert.notEqual(c.status, 'FEASIBLE_VERIFIED');
  assert.ok(c.exhibitionCheck.conflicts.some((x) => x.code === 'LUX_OUT_OF_RANGE'), '50 lx breaks the lender cap in the full check');
  // At 45 days the budget is met exactly (120,000), yet the cap alone still blocks the plan.
  const c45 = simulate(capped, { days: 45, lux: 50 });
  assert.equal(c45.objectLimit.status, 'AT_ALLOWANCE');
  assert.equal(c45.status, 'BREAKS_RULE');
  // Above the cap, the cap wins; below it, the budget wins.
  const low = simulate(capped, { days: 75, lux: 35 }).objectLimit.boundaries;
  assert.equal(low.maxLuxForDays, 30);
  assert.equal(low.maxLuxLimitedBy, 'allowance');

  // Never round up: 7 days leaves 18,000 lx·h over 56 h → 321.428571… lx → 321.428.
  const r = simulate(withDays(75), { days: 7, lux: 50 }).objectLimit.boundaries;
  assert.equal(r.maxLuxByAllowance, 321.428);
  assert.ok(r.maxLuxByAllowance * 56 <= 18_000 && (r.maxLuxByAllowance + 0.001) * 56 > 18_000);
  assert.equal(r.maxLuxForDays, 50, 'capped by the 50 lx policy maximum');
});

test('addendum §2: an artwork within its own budget is not exhibition feasibility (Harbour at Dusk day 40/41 overlap)', () => {
  const sc = withDays(60);
  // Light and Weather opens 2027-03-01; Watercolour Survey (approved, OBJ-SYN-03) opens 2027-04-10.
  const d40 = simulate(sc, { days: 40, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-03' });
  const d41 = simulate(sc, { days: 41, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-03' });
  assert.equal(d40.exhibition.hypotheticalLastDay, '2027-04-09');
  assert.equal(d41.exhibition.hypotheticalLastDay, '2027-04-10');
  assert.equal(d40.status, 'FEASIBLE_VERIFIED');
  assert.equal(d41.objectLimit.status, 'WITHIN_ALLOWANCE', 'its light budget is fine at 41 days');
  assert.equal(d41.status, 'BREAKS_RULE', 'but day 41 overlaps the approved Watercolour Survey');
  const ov = d41.exhibitionCheck.conflicts.find((x) => x.code === 'OVERLAPPING_ASSIGNMENT');
  assert.ok(ov, 'overlap reported');
  assert.equal(ov.objectId, 'OBJ-SYN-03');
});

test('addendum §2: Figure Studies (missing history) stays indeterminate; Mill Interior (excluded venue) stays rejected; continuous-display limit and accounting period hold', () => {
  // 45 days keeps Evening Clouds (the other role) exactly within its allowance, isolating the artwork under test.
  const sc = withDays(45);
  const six = simulate(sc, { days: 45, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-06' });
  assert.equal(six.exhibitionCheck.resolution, 'INDETERMINATE', 'missing history is never treated as zero');
  assert.equal(six.role.id, 'R-SUPPORT', 'role inferred from the artwork');
  assert.equal(six.objectLimit.status, 'UNKNOWN');
  assert.equal(six.status, 'INSUFFICIENT_EVIDENCE');

  const five = simulate(sc, { days: 45, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-05' });
  assert.equal(five.objectLimit.status, 'WITHIN_ALLOWANCE', 'Mill Interior has light budget to spare');
  assert.equal(five.status, 'BREAKS_RULE');
  assert.ok(five.exhibitionCheck.conflicts.some((x) => x.code === 'EXCLUDED_VENUE' && x.objectId === 'OBJ-SYN-05'));

  const long = simulate(withDays(60), { days: 91, lux: 35, keepOriginal: false, artworkId: 'OBJ-SYN-02' });
  assert.ok(long.objectLimit.ruleNotes.some((n) => /90 days/.test(n)));
  assert.equal(long.status, 'BREAKS_RULE');
  assert.ok(long.exhibitionCheck.conflicts.some((x) => x.code === 'DURATION_EXCEEDED'));

  const out = simulate(sc, { days: 2000, lux: 50 });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'IMPOSSIBLE_REQUEST');
  assert.match(out.message, /accounting period ends \(2029-12-31\)/);
});

test('addendum §4: contradictory or ambiguous requests return structured errors, not guesses', () => {
  const sc = withDays(60);
  const both = simulate(sc, { days: 60, lux: 50, keepOriginal: true, artworkId: 'OBJ-SYN-02' });
  assert.equal(both.code, 'AMBIGUOUS_INPUT');
  assert.equal(both.fields[0].field, 'artworkId');
  const twoRoles = structuredClone(sc);
  twoRoles.exhibitions[0].roles[1].eligibleObjectIds = [...twoRoles.exhibitions[0].roles[1].eligibleObjectIds, 'OBJ-SYN-02'];
  const amb = simulate(twoRoles, { days: 60, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-02' });
  assert.equal(amb.code, 'AMBIGUOUS_INPUT');
  assert.equal(amb.fields[0].field, 'roleId');
  const inel = simulate(sc, { days: 60, lux: 50, keepOriginal: false, artworkId: 'OBJ-SYN-04', roleId: 'R-FEATURE' });
  assert.equal(inel.code, 'IMPOSSIBLE_REQUEST');
});
