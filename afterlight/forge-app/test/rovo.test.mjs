// Rovo action `analyze-exhibition-change` — local tests with TEST DOUBLES for Jira (per-user
// access) and KVS. This is NOT a live Rovo or Jira integration test: it proves the adapter's
// behaviour given each Jira response, not that the Rovo runtime delivers asUser() identity.
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { createHandlers } from '../build-test/handlers.js';
import { analyzeExhibitionChange, parseAnalyzeInput } from '../build-test/rovo.js';
import { solver } from '../build-test/vendor/engine/index.js';
import fixture from '../build-test/vendor/fixture.js';

const SECRET = ['DEMO-1', 'SECRET-SUMMARY', 'SECRETPRJ', 'SECRET-STATUS', '2027-04-27'];
const leaks = (x) => SECRET.filter((s) => JSON.stringify(x).includes(s));

let data, access, issues, jiraCalls, writes;
const store = {
  get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : undefined),
  set: async (k, v) => { writes++; data.set(k, structuredClone(v)); },
  create: async (k, v) => { writes++; if (data.has(k)) return false; data.set(k, structuredClone(v)); return true; },
};
/** Same contract as src/action.ts: any write throws. */
const readOnlyStore = {
  get: store.get,
  set: async () => { throw new Error('read-only'); },
  create: async () => { throw new Error('read-only'); },
};
const jiraFor = (user) => async (key) => {
  jiraCalls.push(key);
  const a = access[user]?.[key] ?? 404;
  if (a === 'throw') throw new Error('socket hang up');
  if (a !== 200 || !issues[key]) return { status: a === 200 ? 404 : a, json: async () => ({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }) };
  const i = issues[key];
  return { status: 200, json: async () => ({ key, fields: { summary: i.summary, status: { name: i.status }, issuetype: { name: 'Task' }, project: { key: i.project }, duedate: i.due, updated: '2027-01-10T10:00:00.000+0000' } }) };
};
const now = () => new Date(Date.UTC(2027, 0, 15, 10));
/** Full handlers (UI path, may write) — used only to set up the workspace. */
const ui = (user) => createHandlers({ getIssueAsUser: jiraFor(user), getMyPermissionsAsUser: async () => ({ status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }) }), store, now });
/** What the Rovo action gets: the same handlers, with storage that refuses writes. */
const action = (user) => createHandlers({ getIssueAsUser: jiraFor(user), getMyPermissionsAsUser: async () => ({ status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }) }), store: readOnlyStore, now });
const caller = (user) => ({ accountId: `acct-${user}` });

beforeEach(() => {
  data = new Map();
  jiraCalls = [];
  writes = 0;
  issues = {
    'DEMO-1': { summary: 'SECRET-SUMMARY loan', status: 'SECRET-STATUS', project: 'SECRETPRJ', due: '2027-04-27' },
    'KAN-1': { summary: 'Extend exhibition', status: 'To Do', project: 'KAN', due: '2027-04-29' },
    'KAN-2': { summary: 'Longer run', status: 'To Do', project: 'KAN', due: '2027-05-14' },
    'KAN-3': { summary: 'No due date', status: 'To Do', project: 'KAN', due: null },
  };
  access = {
    alice: { 'DEMO-1': 200, 'KAN-1': 200, 'KAN-2': 200, 'KAN-3': 200 },
    bob: { 'KAN-1': 200, 'KAN-2': 200 },
    unauth: { 'KAN-1': 401 },
    flaky: { 'KAN-1': 503 },
    limited: { 'KAN-1': 429 },
    broken: { 'KAN-1': 'throw' },
  };
});

async function link(key) {
  const r = await ui('alice').linkIssue({ issueKey: key, expectedRevision: 0 }, caller('alice'));
  assert.equal(r.ok, true);
}

/** Independent expectation: run the engine directly on the fixture with the given duration. */
function direct(days) {
  const s = { ...fixture, changeRequest: { id: 'X', exhibitionId: 'EX-SYN-A', baseRevision: 3, requestedDays: days, source: 'test' } };
  const p = solver.parseScenario(s);
  assert.equal(p.ok, true);
  const lim = p.scenario.limits;
  return solver.solve(p.scenario, { maxNodes: Math.min(lim.maxNodes, 1_000_000), timeLimitMs: Math.min(lim.timeLimitMs, 5_000), topK: Math.min(lim.topK, 25) });
}

// ------------------------------------------------------------------ input handling

test('input: keys are normalised; anything that is not a work item key is refused before Jira is called', async () => {
  assert.deepEqual(parseAnalyzeInput({ issueKey: ' kan-1 ' }), { ok: true, issueKey: 'KAN-1' });
  assert.deepEqual(parseAnalyzeInput({}), { ok: true, issueKey: undefined });
  assert.deepEqual(parseAnalyzeInput({ issueKey: '' }), { ok: true, issueKey: undefined });
  for (const bad of ['../../rest/api/3/myself', 'KAN-1 OR 1=1', 'KAN-0', 42, { key: 'KAN-1' }, 'x'.repeat(400)]) {
    const r = await analyzeExhibitionChange(action('alice'), { issueKey: bad });
    assert.equal(r.ok, false, String(bad));
    assert.equal(r.code, 'INVALID_INPUT');
    assert.equal(r.analysisPerformed, false);
  }
  assert.deepEqual(jiraCalls, []);
});

// ------------------------------------------------------------------ genuine engine, authorized evidence

test('linked work item (authorized): live due date drives the genuine engine; 60-day conflict and recovery match a direct solve', async () => {
  await link('KAN-1');
  jiraCalls = [];
  const r = await analyzeExhibitionChange(action('alice'), {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.evidence.source, 'linked-work-item');
  assert.equal(r.evidence.issueKey, 'KAN-1');
  assert.equal(r.evidence.dueDate, '2027-04-29');
  assert.equal(r.evidence.retrievedLiveAsUser, true);
  assert.match(r.evidence.mapping, /→ 60 days/);
  assert.ok(jiraCalls.includes('KAN-1'), 'Jira was read for this invocation');

  const d = direct(60);
  assert.equal(r.asRequested.resolution, 'REJECTED');
  assert.equal(r.asRequested.resolution, d.asRequested.resolution);
  const over = r.asRequested.conflicts.find((c) => c.code === 'ALLOWANCE_EXCEEDED' && c.objectId === 'OBJ-SYN-01');
  assert.ok(over, 'OBJ-SYN-01 allowance conflict reported');
  assert.equal(over.excessLuxHours, 6000);
  assert.equal(r.recommendation.reference.planId, d.alternatives[0].plan.id);
  assert.match(r.recommendation.reference.planId, /R-FEATURE=OBJ-SYN-02/);
  assert.equal(r.search.candidatesSearched, 324);
  assert.equal(r.search.feasible, d.counts.allResolved + d.counts.changeOnly);
  assert.equal(r.search.insufficientEvidence, d.counts.indeterminate);
  assert.equal(r.search.rejected, d.counts.rejected);
  assert.equal(r.search.returnedPlans, d.alternatives.length);
  assert.equal(r.search.independentlyVerified.checked, d.independentCheck.checked);
  assert.equal(r.search.independentlyVerified.disagreements, 0);
  assert.equal(r.search.independentlyVerified.agreed, r.search.independentlyVerified.checked);
  assert.equal(r.evidence.kind, 'LIVE_JIRA');
});

test('requested work item: analysed as the caller, not stored; a different due date gives a different (75-day) result', async () => {
  await link('KAN-1');
  const before = JSON.stringify([...data]);
  const r = await analyzeExhibitionChange(action('bob'), { issueKey: 'kan-2' });
  assert.equal(r.ok, true);
  assert.equal(r.evidence.source, 'requested-work-item');
  assert.equal(r.evidence.issueKey, 'KAN-2');
  assert.match(r.evidence.mapping, /→ 75 days/);
  const d = direct(75);
  assert.equal(r.search.candidatesSearched, d.searchSpaceSize);
  assert.equal(r.recommendation.reference.planId, d.alternatives[0].plan.id);
  assert.equal(r.asRequested.conflicts.find((c) => c.objectId === 'OBJ-SYN-01').excessLuxHours, 12000);
  assert.equal(JSON.stringify([...data]), before, 'storage unchanged');
});

test('work item without a due date: the planned duration is analysed and the mapping says so', async () => {
  const r = await analyzeExhibitionChange(action('alice'), { issueKey: 'KAN-3' });
  assert.equal(r.ok, true);
  assert.equal(r.evidence.dueDate, null);
  assert.match(r.evidence.mapping, /has no due date/);
  assert.equal(r.exhibition.requestedDays, null);
  assert.equal(r.asRequested.resolution, 'ALL_RESOLVED');
});

test('no link and no key: the synthetic change request is used and labelled as such (no Jira call)', async () => {
  const r = await analyzeExhibitionChange(action('alice'), {});
  assert.equal(r.ok, true);
  assert.equal(r.evidence.source, 'synthetic-change-request');
  assert.equal(r.evidence.kind, 'SYNTHETIC');
  assert.match(r.evidence.label, /Synthetic/);
  assert.match(r.summary, /synthetic change request/);
  assert.equal(r.museumRecords, 'SYNTHETIC');
  assert.equal(r.evidence.retrievedLiveAsUser, false);
  assert.equal(r.evidence.issueKey, null);
  assert.equal(r.exhibition.requestedDays, 60);
  assert.ok(r.notices.some((n) => /SYNTHETIC/.test(n)));
  assert.deepEqual(jiraCalls, []);
});

// ------------------------------------------------------------------ permissions: never a fallback, never a leak

test('unauthorized requested item: RESTRICTED, no analysis, nothing about the item', async () => {
  const r = await analyzeExhibitionChange(action('bob'), { issueKey: 'DEMO-1' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'RESTRICTED');
  assert.equal(r.analysisPerformed, false);
  assert.equal(r.asRequested, undefined);
  assert.equal(r.search, undefined);
  assert.match(r.message, /did not substitute synthetic data/);
  // The caller typed this key, so echoing the key is fine; its contents are not disclosed.
  assert.deepEqual(leaks(r).filter((s) => s !== 'DEMO-1'), []);
});

test('linked item the caller cannot read (permission revoked / never granted): RESTRICTED, no synthetic baseline, no leak', async () => {
  await link('DEMO-1');
  const r = await analyzeExhibitionChange(action('bob'), {});
  assert.equal(r.ok, false);
  assert.equal(r.code, 'RESTRICTED');
  assert.equal(r.analysisPerformed, false);
  assert.equal(r.search, undefined);
  assert.deepEqual(leaks(r), [], 'stored key and every cached field withheld');

  // Revocation after alice could read it: the next invocation reflects it.
  access.alice['DEMO-1'] = 403;
  const r2 = await analyzeExhibitionChange(action('alice'), {});
  assert.equal(r2.code, 'RESTRICTED');
  assert.deepEqual(leaks(r2), []);
});

test('deleted or non-existent (possibly hallucinated) item: RESTRICTED, never a fallback', async () => {
  const r = await analyzeExhibitionChange(action('alice'), { issueKey: 'KAN-999' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'RESTRICTED');
  assert.equal(r.analysisPerformed, false);

  await link('KAN-1');
  delete issues['KAN-1'];
  const r2 = await analyzeExhibitionChange(action('alice'), {});
  assert.equal(r2.code, 'RESTRICTED');
  assert.equal(r2.search, undefined);
});

test('401 (user has not granted AFTERLIGHT access): AUTH_REQUIRED — reported, not retried as the app', async () => {
  const r = await analyzeExhibitionChange(action('unauth'), { issueKey: 'KAN-1' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'AUTH_REQUIRED');
  assert.equal(r.analysisPerformed, false);
});

test('temporary upstream errors (503, 429, network): UNAVAILABLE, retryable, no analysis', async () => {
  for (const user of ['flaky', 'limited', 'broken']) {
    const r = await analyzeExhibitionChange(action(user), { issueKey: 'KAN-1' });
    assert.equal(r.ok, false, user);
    assert.equal(r.code, 'UNAVAILABLE', user);
    assert.equal(r.retryable, true, user);
    assert.equal(r.search, undefined, user);
  }
});

// ------------------------------------------------------------------ missing evidence, size, read-only, wording

test('missing evidence stays "cannot be decided": ALLOWANCE_UNKNOWN is reported separately and headroom is null, not 0', async () => {
  const s = structuredClone(fixture);
  s.objects.find((o) => o.id === 'OBJ-SYN-01').exposureHistoryComplete = false;
  assert.equal((await ui('alice').updateScenario({ scenario: s, expectedRevision: 0 }, caller('alice'))).ok, true);
  // At 60 days the KNOWN history alone already exceeds the allowance (correctly REJECTED), so use
  // the planned 30 days (KAN-3 has no due date), where only the unknown history blocks a decision.
  const r60 = await analyzeExhibitionChange(action('alice'), {});
  assert.equal(r60.asRequested.resolution, 'REJECTED');
  const r = await analyzeExhibitionChange(action('alice'), { issueKey: 'KAN-3' });
  assert.equal(r.ok, true);
  assert.equal(r.asRequested.resolution, 'INDETERMINATE');
  const unknown = r.asRequested.missingEvidence.find((v) => v.objectId === 'OBJ-SYN-01');
  assert.equal(unknown.code, 'ALLOWANCE_UNKNOWN');
  assert.match(unknown.description, /not assumed to be zero/);
  const row = r.asRequested.exposure.find((x) => x.objectId === 'OBJ-SYN-01');
  assert.equal(row.remainingLuxHours, null, 'unknown remaining allowance is null, never 0');
  assert.equal(row.totalLuxHours, null, 'unknown total is null, never history-as-zero');
  assert.equal(row.historicalLuxHours.upper, null);
  assert.equal(r.asRequested.outcome, 'INSUFFICIENT_EVIDENCE');
  assert.match(r.summary, /cannot be judged/);
  assert.doesNotMatch(r.summary, /within every configured allowance/);
  assert.ok(r.search.insufficientEvidence > 0);
});

test('response is compact, invents no records and never claims approval', async () => {
  await link('KAN-1');
  const r = await analyzeExhibitionChange(action('alice'), {});
  const json = JSON.stringify(r);
  assert.ok(Buffer.byteLength(json) < 20_000, `response ${Buffer.byteLength(json)} bytes`);
  // Every object id mentioned exists in the scenario.
  const known = new Set(fixture.objects.map((o) => o.id));
  for (const id of json.match(/OBJ-[A-Z0-9-]+/g) ?? []) assert.ok(known.has(id), `unknown object ${id}`);
  assert.doesNotMatch(json, /\b(approved for display|safe to display|certified|authori[sz]ed by AFTERLIGHT)\b/i);
  assert.ok(r.notices.some((n) => /not predictions of physical damage/.test(n)));
});

test('read-only: the action path performs no storage writes (writes would throw)', async () => {
  await link('KAN-1');
  writes = 0;
  const r = await analyzeExhibitionChange(action('alice'), { issueKey: 'KAN-2' });
  assert.equal(r.ok, true);
  assert.equal(writes, 0);
});

test('readable result: artwork and exhibition names beside ids, strategies in plain words, plan ids only under reference', async () => {
  await link('KAN-1');
  const r = await analyzeExhibitionChange(action('alice'), {});
  assert.equal(r.exhibition.name, 'Light and Weather');
  const over = r.asRequested.conflicts.find((c) => c.code === 'ALLOWANCE_EXCEEDED');
  assert.equal(over.artwork, 'Evening Clouds');
  assert.match(over.description, /Evening Clouds \(OBJ-SYN-01\)/);
  assert.equal(r.asRequested.outcome, 'EXCEEDS_ALLOWANCE');
  assert.equal(r.recommendation.strategy, 'Object substitution');
  assert.equal(r.recommendation.summary, 'Substitute Coastal Fog for Evening Clouds');
  assert.deepEqual(r.recommendation.effect.map((e) => [e.artwork, e.totalLuxHours, e.remainingLuxHours]), [['Evening Clouds', 102000, 18000], ['Coastal Fog', 44000, 76000]]);
  assert.deepEqual(r.recommendation.tightestDisplayedWork, { artwork: 'Willow Study', remainingLuxHours: 56000 });
  assert.deepEqual(r.otherStrategies.map((x) => [x.rank, x.strategy]), [[2, 'Reduced illumination'], [5, 'Rotation'], [23, 'Shorter exhibition']]);
  assert.match(r.summary, /Evening Clouds to 126,000 lx·h against its 120,000 lx·h allowance, 6,000 lx·h over/);
  assert.match(r.summary, /live Jira KAN-1/);
  assert.match(r.search.explanation, /324 candidate plans searched \(complete\); 82 feasible, 82 cannot be judged.*160 rejected\. 25 best-ranked feasible plans returned\. 26 of 26 plans independently verified/);
  // Raw solver plan identifiers appear only in the traceability field.
  const { reference, ...rest } = r.recommendation;
  assert.doesNotMatch(JSON.stringify({ ...r, recommendation: rest }), /R-FEATURE=|d60h8|EX-SYN-A:/);
});

test('wording: no safe / safety / guaranteed / certified / approved language anywhere in the result', async () => {
  await link('KAN-1');
  for (const input of [{}, { issueKey: 'KAN-2' }, { issueKey: 'KAN-3' }, { issueKey: 'KAN-999' }]) {
    const r = await analyzeExhibitionChange(action('alice'), input);
    assert.doesNotMatch(JSON.stringify(r), /\b(safe|safely|safety|guarantee[sd]?|certif\w*|approved|approval)\b/i, JSON.stringify(input));
  }
});
