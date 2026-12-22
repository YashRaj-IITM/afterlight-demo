// Rovo actions `simulate-exhibition-plan` and `explain-recovery-choice`.
// TEST DOUBLES for Jira (per-user access) and KVS. This is NOT a live Rovo or Jira integration test.
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { createHandlers } from '../build-test/handlers.js';
import { simulate } from '../build-test/simulate.js';
import { simulateExhibitionPlan, explainRecoveryChoice, parseSimulateInput, parseExplainInput } from '../build-test/rovo-actions.js';

// ------------------------------------------------------------------ Jira and storage doubles (as in rovo.test.mjs)
let data, access, issues, writes;
const store = {
  get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : undefined),
  set: async (k, v) => { writes++; data.set(k, structuredClone(v)); },
  create: async (k, v) => { writes++; if (data.has(k)) return false; data.set(k, structuredClone(v)); return true; },
};
const readOnlyStore = { get: store.get, set: async () => { throw new Error('read-only'); }, create: async () => { throw new Error('read-only'); } };
const jiraFor = (user) => async (key) => {
  const a = access[user]?.[key] ?? 404;
  if (a === 'throw') throw new Error('socket hang up');
  if (a !== 200 || !issues[key]) return { status: a === 200 ? 404 : a, json: async () => ({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }) };
  const i = issues[key];
  return { status: 200, json: async () => ({ key, fields: { summary: i.summary, status: { name: 'To Do' }, issuetype: { name: 'Task' }, project: { key: i.project }, duedate: i.due, updated: i.updated ?? '2027-01-10T10:00:00.000+0000' } }) };
};
const admin = async () => ({ status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }) });
const now = () => new Date(Date.UTC(2027, 0, 15, 10));
const ui = (user) => createHandlers({ getIssueAsUser: jiraFor(user), getMyPermissionsAsUser: admin, store, now });
const action = (user) => createHandlers({ getIssueAsUser: jiraFor(user), getMyPermissionsAsUser: async () => ({ status: 403, json: async () => ({}) }), store: readOnlyStore, now });
const caller = (user) => ({ accountId: `acct-${user}` });
const SECRET = ['DEMO-1', 'SECRET-SUMMARY', 'SECRETPRJ', '2027-04-27'];
const leaks = (x) => SECRET.filter((s) => JSON.stringify(x).includes(s));

beforeEach(() => {
  data = new Map();
  writes = 0;
  issues = {
    'DEMO-1': { summary: 'SECRET-SUMMARY loan', project: 'SECRETPRJ', due: '2027-04-27' },
    'KAN-1': { summary: 'Extend exhibition', project: 'KAN', due: '2027-04-29' },
    'KAN-2': { summary: 'Longer run', project: 'KAN', due: '2027-05-14' },
  };
  access = {
    alice: { 'DEMO-1': 200, 'KAN-1': 200, 'KAN-2': 200 },
    bob: { 'KAN-1': 200, 'KAN-2': 200 },
    unauth: { 'KAN-2': 401 },
    flaky: { 'KAN-2': 503 },
  };
});
async function link(key) {
  const r = await ui('alice').linkIssue({ issueKey: key, expectedRevision: 0 }, caller('alice'));
  assert.equal(r.ok, true);
}

// ------------------------------------------------------------------ 2. Rovo simulate-exhibition-plan

test('rovo simulate: live Jira (14 May → 75 days) — the brief’s questions answered from the shared simulator, same numbers as the UI path', async () => {
  await link('KAN-2');
  const keep = await simulateExhibitionPlan(action('alice'), { keepOriginal: true });
  assert.equal(keep.ok, true);
  assert.equal(keep.kind, 'HYPOTHETICAL');
  assert.equal(keep.evidence.kind, 'LIVE_JIRA');
  assert.equal(keep.evidence.issueKey, 'KAN-2');
  assert.equal(keep.museumRecords, 'SYNTHETIC');
  assert.equal(keep.scenario.input.days, 75);
  assert.equal(keep.artworkOnlyLimit.totalLuxHours, 132_000);
  assert.equal(keep.artworkOnlyLimit.remainingLuxHours, -12_000);
  assert.equal(keep.status, 'EXCEEDS_ALLOWANCE');
  assert.ok(keep.scenario.input.defaultsFromEvidence.some((d) => d.startsWith('days (75')));

  const dim = await simulateExhibitionPlan(action('alice'), { lux: 35 });
  assert.equal(dim.artworkOnlyLimit.totalLuxHours, 123_000);

  const howLong = await simulateExhibitionPlan(action('alice'), { lux: 50 });
  assert.equal(howLong.artworkOnlyLimit.boundaries.maxDaysAtLux, 45);
  assert.equal(howLong.verifiedLimits.longestVerifiedRunAtLux, 45);

  // UI path: the same simulate() on the scenario the app's analysis returns.
  const an = await ui('alice').analyze();
  const uiSim = simulate(an.scenario, { days: 75, lux: 35 });
  assert.deepEqual(dim.artworkOnlyLimit.totalLuxHours, uiSim.objectLimit.totalLuxHours);
  assert.deepEqual(dim.fullExhibitionCheck.conflicts, uiSim.exhibitionCheck.conflicts);
  assert.equal(dim.status, uiSim.status);
});

test('rovo simulate: artwork by name; unknown or ineligible artworks and malformed numbers are refused', async () => {
  const fog = await simulateExhibitionPlan(action('alice'), { artwork: 'coastal fog', days: 60 });
  assert.equal(fog.ok, true);
  assert.equal(fog.scenario.input.artworkId, 'OBJ-SYN-02');
  assert.equal(fog.scenario.input.keepsOriginal, false);
  assert.equal(fog.status, 'FEASIBLE_VERIFIED');
  // Willow Study is not eligible for the feature role, so the role follows from the artwork (supporting drawing).
  const willow = await simulateExhibitionPlan(action('alice'), { artwork: 'Willow Study', days: 60 });
  assert.equal(willow.ok, true);
  assert.equal(willow.scenario.role.label, 'Supporting drawing');
  const cases = [
    [{ artwork: 'Mona Lisa' }, 'IMPOSSIBLE_REQUEST', 'artwork'],
    [{ artwork: 'Willow Study', role: 'Feature watercolour' }, 'IMPOSSIBLE_REQUEST', 'artworkId'],
    [{ role: 'Curator' }, 'IMPOSSIBLE_REQUEST', 'role'],
    [{ days: 'many' }, 'INVALID_INPUT', 'days'],
    [{ days: 45.5 }, 'INVALID_INPUT', 'days'],
    [{ days: 0 }, 'INVALID_INPUT', 'days'],
    [{ lux: 'bright' }, 'INVALID_INPUT', 'lux'],
    [{ lux: -5 }, 'INVALID_INPUT', 'lux'],
    [{ hoursPerDay: 25 }, 'INVALID_INPUT', 'hoursPerDay'],
    [{ keepOriginal: 'maybe' }, 'INVALID_INPUT', 'keepOriginal'],
    [{ issueKey: 'not a key' }, 'INVALID_INPUT', 'issueKey'],
    [{ lastDisplayDate: '2027-02-30' }, 'INVALID_INPUT', 'lastDisplayDate'],
    [{ lastDisplayDate: '14/05/2027' }, 'INVALID_INPUT', 'lastDisplayDate'],
    [{ lastDisplayDate: '2027-01-01' }, 'IMPOSSIBLE_REQUEST', 'lastDisplayDate'],
    [{ lastDisplayDate: '2027-05-14', days: 60 }, 'AMBIGUOUS_INPUT', 'days'],
    [{ keepOriginal: true, artwork: 'Coastal Fog' }, 'AMBIGUOUS_INPUT', 'keepOriginal'],
    [{ days: 2000 }, 'IMPOSSIBLE_REQUEST', 'days'],
  ];
  for (const [p, code, field] of cases) {
    const r = await simulateExhibitionPlan(action('alice'), p);
    assert.equal(r.ok, false, JSON.stringify(p));
    assert.equal(r.code, code, JSON.stringify(p));
    assert.equal(r.field, field, JSON.stringify(p));
    assert.equal(r.analysisPerformed, false);
    assert.ok(r.message.length > 0);
  }
  // Malformed values are refused before Jira is read.
  let reads = 0;
  const counting = { ...action('alice'), analyze: async (...a) => { reads++; return action("alice").analyze(...a); } };
  await simulateExhibitionPlan(counting, { days: 'many' });
  assert.equal(reads, 0, 'no Jira read or solver run for an invalid number');
  // A last display day is turned into a run length: 1 Mar → 14 May 2027 inclusive is 75 days.
  const byDate = await simulateExhibitionPlan(action('alice'), { lastDisplayDate: '2027-05-14' });
  assert.equal(byDate.scenario.input.days, 75);
  assert.equal(byDate.artworkOnlyLimit.totalLuxHours, 132_000);
  assert.deepEqual(parseSimulateInput({ days: '75', lux: 35 }), { ok: true, issueKey: undefined, days: 75, lastDisplayDate: undefined, lux: 35, hoursPerDay: undefined, keepOriginal: undefined, artwork: undefined, role: undefined });
});

test('rovo simulate and explain: the three levels stay distinct; explain limits contrasts the ceiling with verified feasibility', async () => {
  const sim = await simulateExhibitionPlan(action('alice'), { days: 60, lux: 35 });
  assert.equal(sim.ok, true);
  assert.match(sim.levels.artworkBudgetCeiling, /does NOT make the exhibition feasible/);
  assert.ok(sim.highestRankedVerifiedRecovery, 'rank-1 plan for the actual evidence');
  assert.equal(sim.highestRankedVerifiedRecovery.rank, 1);
  assert.match(sim.levels.highestRankedVerifiedRecovery, /not that no better plan exists/);
  const ex = await explainRecoveryChoice(action('alice'), { topic: 'limits' });
  assert.equal(ex.ok, true);
  assert.equal(ex.limits.artwork, 'Evening Clouds');
  assert.equal(ex.limits.artworkBudgetCeiling.maxDaysAtLux, 45);
  assert.equal(ex.limits.artworkBudgetCeiling.maxLuxForDays, 37.5, '60-day evidence: 18,000 / 480 h');
  assert.equal(ex.limits.exhibitionFeasibility.longestVerifiedRunAtLux, 45);
  assert.match(ex.search.meaning, /does not prove that no better plan exists/);
  for (const [p, field] of [[{ topic: 'everything' }, 'topic'], [{ strategy: 'magic' }, 'strategy']]) {
    const r = await explainRecoveryChoice(action('alice'), p);
    assert.equal(r.code, 'INVALID_INPUT');
    assert.equal(r.field, field);
    assert.ok(r.accepted);
  }
});

test('rovo simulate and explain: restricted, unauthorised or unavailable Jira evidence stops both actions — no synthetic fallback, no leak', async () => {
  await link('DEMO-1');
  for (const fn of [simulateExhibitionPlan, explainRecoveryChoice]) {
    const linked = await fn(action('bob'), {});
    assert.equal(linked.ok, false);
    assert.equal(linked.code, 'RESTRICTED');
    assert.equal(linked.analysisPerformed, false);
    assert.deepEqual(leaks(linked), []);
    const asked = await fn(action('bob'), { issueKey: 'DEMO-1' });
    assert.equal(asked.code, 'RESTRICTED');
    assert.equal((await fn(action('unauth'), { issueKey: 'KAN-2' })).code, 'AUTH_REQUIRED');
    const flaky = await fn(action('flaky'), { issueKey: 'KAN-2' });
    assert.equal(flaky.code, 'UNAVAILABLE');
    assert.equal(flaky.retryable, true);
  }
});

test('rovo simulate and explain are read-only and leave proposals intact; a proposal goes stale only when Jira evidence changes', async () => {
  await link('KAN-1');
  const an = await ui('alice').analyze();
  const best = an.result.alternatives[0];
  const p = await ui('alice').proposePlan({ decisions: best.plan.decisions, expectedEvidence: an.evidence, expectedProposalSeq: 0 }, caller('alice'));
  assert.equal(p.ok, true);
  const snapshot = JSON.stringify([...data.entries()]);
  const w0 = writes;

  const sim = await simulateExhibitionPlan(action('alice'), { days: 90, lux: 35 });
  assert.equal(sim.ok, true);
  assert.equal(sim.currentProposal.state, 'CURRENT');
  assert.equal(sim.currentProposal.strategy, 'Object substitution');
  const ex = await explainRecoveryChoice(action('alice'), {});
  assert.equal(ex.ok, true);
  assert.equal(ex.currentProposal.state, 'CURRENT');
  assert.equal(writes, w0, 'no storage writes from either action');
  assert.equal(JSON.stringify([...data.entries()]), snapshot, 'stored workspace and proposal byte-identical');

  issues['KAN-1'].due = '2027-05-14';
  const after = await explainRecoveryChoice(action('alice'), { topic: 'ranking' });
  assert.equal(after.currentProposal.state, 'STALE');
  assert.ok(after.currentProposal.reasons.some((r) => /2027-05-14/.test(r)));
  assert.equal(JSON.stringify([...data.entries()]), snapshot);
});

// ------------------------------------------------------------------ 3. Rovo explain-recovery-choice

test('rovo explain: substitution ranks above rotation on the engine’s own rank keys; commitments and rejections are evidence-grounded', async () => {
  await link('KAN-1');
  const r = await explainRecoveryChoice(action('alice'), { topic: 'all', strategy: 'rotation' });
  assert.equal(r.ok, true);
  assert.equal(r.evidence.kind, 'LIVE_JIRA');
  const an = await ui('alice').analyze();
  const alts = an.result.alternatives;
  assert.equal(r.ranking.recommended.strategy, 'Object substitution');
  const rot = r.ranking.comparisons.find((c) => c.strategy === 'Rotation');
  assert.ok(rot, 'rotation compared');
  const rotEval = alts[rot.rank - 1];
  const keys = ['durationShortfallDays', 'changes', 'minHeadroomLuxHours', 'totalProposedLuxHours'];
  const first = keys.find((k) => alts[0].rank[k] !== rotEval.rank[k]);
  assert.equal(rot.whyLower.recommended, alts[0].rank[first]);
  assert.equal(rot.whyLower.other, rotEval.rank[first]);
  assert.equal(r.ranking.askedStrategy.returned, true);
  assert.equal(r.ranking.askedStrategy.rank, rot.rank);
  assert.equal(r.ranking.rules.length, 5);

  const loan = r.commitments.protected.find((c) => c.exhibition === 'Partner Loan');
  assert.deepEqual([loan.artwork, loan.status, loan.futureLuxHours], ['Evening Clouds', 'locked', 12_000]);
  assert.ok(r.commitments.protected.some((c) => c.exhibition === 'Watercolour Survey' && c.status === 'approved'));

  const req = r.rejected.requestedPlan;
  assert.equal(req.resolution, 'REJECTED');
  assert.deepEqual(req.reasons.filter((x) => x.code === 'ALLOWANCE_EXCEEDED').map((x) => [x.artwork, x.excessLuxHours]), [['Evening Clouds', 6_000]]);
  assert.equal(r.rejected.counts.rejected, an.result.counts.rejected);
  assert.equal(r.rejected.counts.candidatesSearched, an.result.searchSpaceSize);

  assert.equal(parseExplainInput({ topic: 'gossip' }).ok, false);
  assert.equal((await explainRecoveryChoice(action('alice'), { strategy: 'teleport' })).code, 'INVALID_INPUT');
});

test('rovo actions: no safety, approval or certification claims in any result', async () => {
  await link('KAN-2');
  const outs = [
    await simulateExhibitionPlan(action('alice'), {}),
    await simulateExhibitionPlan(action('alice'), { days: 45, lux: 50 }),
    await explainRecoveryChoice(action('alice'), {}),
  ];
  for (const o of outs) {
    const text = JSON.stringify(o).toLowerCase();
    for (const w of ['safe', 'guarantee', 'certif', 'approved by', 'authorized', 'authorised']) {
      // "approved" alone is a reservation status; the commitment status is allowed.
      assert.equal(text.includes(w), false, `"${w}" in ${o.kind ?? o.code}`);
    }
  }
});

test('addendum §3: simulation never changes stored revisions, proposal history, the linked key or the scenario', async () => {
  await link('KAN-2');
  const an = await ui('alice').analyze();
  const best = an.result.alternatives[0];
  const p = await ui('alice').proposePlan({ decisions: best.plan.decisions, expectedEvidence: an.evidence, expectedProposalSeq: 0 }, caller('alice'));
  assert.equal(p.ok, true);
  const before = structuredClone([...data.entries()]);
  const writesBefore = writes;
  // Rovo actions, through a store that WOULD accept writes, so any write attempt would show.
  const writable = createHandlers({ getIssueAsUser: jiraFor('alice'), getMyPermissionsAsUser: admin, store, now });
  for (const q of [{ days: 30 }, { days: 45, lux: 50 }, { days: 75, lux: 35 }, { artwork: 'Coastal Fog' }, { lastDisplayDate: '2027-04-10' }, { days: 2000 }]) await simulateExhibitionPlan(writable, q);
  for (const topic of ['ranking', 'commitments', 'rejected', 'limits', 'all']) await explainRecoveryChoice(writable, { topic });
  // The UI simulator, on the very scenario object the workspace returned.
  const ws = await ui('alice').getWorkspace();
  const sc = ws.scenario ?? an.scenario;
  const scBefore = structuredClone(sc);
  for (const d of [1, 30, 45, 46, 60, 75, 90]) simulate(sc, { days: d, lux: 50 });
  simulate(sc, { days: 60, lux: 35, keepOriginal: false, artworkId: 'OBJ-SYN-02' });
  assert.deepEqual(sc, scBefore, 'the simulator does not mutate the scenario it is given');
  assert.equal(writes, writesBefore, 'no storage writes');
  assert.deepEqual([...data.entries()], before, 'stored workspace, revision, linked key and proposal history unchanged');
  const after = await ui('alice').analyze();
  assert.equal(after.evidence.decisionDigest, an.evidence.decisionDigest);
  assert.equal(after.issue.issue.key, 'KAN-2', 'the linked key is unchanged');
});
