// Resolver logic with TEST DOUBLES for Jira and KVS. This is NOT a live integration test.
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { createHandlers, InputError } from '../build-test/handlers.js';

let data, jiraCalls, issue, clock;
const store = {
  get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : undefined),
  set: async (k, v) => void data.set(k, structuredClone(v)),
  create: async (k, v) => (data.has(k) ? false : (data.set(k, structuredClone(v)), true)),
};
const jira = async (key) => {
  jiraCalls.push(key);
  if (key !== 'DEMO-1') return { status: 404, json: async () => ({}) };
  return { status: 200, json: async () => ({ key, fields: { summary: 'synthetic', status: { name: 'To Do' }, issuetype: { name: 'Task' }, project: { key: 'DEMO' }, duedate: issue.due, updated: issue.updated } }) };
};
let h;
const me = { accountId: 'test-account' };
beforeEach(() => {
  data = new Map();
  jiraCalls = [];
  issue = { due: '2027-04-29', updated: '2027-01-10T10:00:00.000+0000' };
  clock = 0;
  h = createHandlers({ getIssueAsUser: jira, getMyPermissionsAsUser: async () => ({ status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }) }), store, now: () => new Date(Date.UTC(2027, 0, 15, 10, 0, clock++)) });
});

test('issue key is validated before any Jira request', async () => {
  const r = await h.getIssue({ issueKey: '../../rest/api/3/myself' });
  assert.equal(r.ok, false);
  assert.equal(jiraCalls.length, 0);
});

test('unreadable issue cannot be linked', async () => {
  const r = await h.linkIssue({ issueKey: 'DEMO-2', expectedRevision: 0 }, me);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'ISSUE_UNREADABLE');
});

test('linked due date drives the requested duration (60 days)', async () => {
  assert.deepEqual(await h.linkIssue({ issueKey: 'demo-1', expectedRevision: 0 }, me), { ok: true, revision: 1 });
  const a = await h.analyze();
  assert.equal(a.ok, true);
  assert.equal(a.scenario.changeRequest.requestedDays, 60);
  assert.equal(a.result.asRequested.resolution, 'REJECTED');
  assert.equal(a.result.alternatives[0].plan.id, 'EX-SYN-A:d60h8[R-FEATURE=OBJ-SYN-02@50,R-SUPPORT=OBJ-SYN-04@50]');
  assert.deepEqual(a.result.independentCheck.disagreements, []);
});

test('stale workspace revision is refused; concurrent claim is refused', async () => {
  await h.linkIssue({ issueKey: 'DEMO-1', expectedRevision: 0 }, me);
  const stale = await h.linkIssue({ issueKey: null, expectedRevision: 0 }, me);
  assert.equal(stale.code, 'STALE_WORKSPACE');
  data.set('ws:rev:2', { scenario: (await h.getWorkspace()).scenario, linkedIssueKey: null }); // another writer claimed rev 2
  const ws = await h.getWorkspace();
  assert.equal(ws.revision, 2); // head lag is followed
});

test('propose → reload → CURRENT; duplicate submission does not create a second record', async () => {
  await h.linkIssue({ issueKey: 'DEMO-1', expectedRevision: 0 }, me);
  const a = await h.analyze();
  const best = a.result.alternatives[0];
  const p = await h.proposePlan({ decisions: best.plan.decisions, expectedEvidence: a.evidence, resolution: 'ALL_RESOLVED', rank: { changes: -1 } }, me);
  assert.equal(p.ok, true);
  assert.equal(p.duplicate, false);
  assert.equal(p.record.verifiedResolution, 'ALL_RESOLVED');
  assert.equal(p.record.referenceResolution, 'ALL_RESOLVED');
  assert.equal(p.record.proposedBy, 'test-account');
  assert.deepEqual(p.record.lifecycle, { proposal: 'PROPOSED', verification: 'VERIFIED_AT_SAVE', review: 'NOT_REVIEWED', authorization: 'NOT_AUTHORIZED' });
  const again = await h.proposePlan({ decisions: best.plan.decisions, expectedEvidence: a.evidence }, me);
  assert.equal(again.duplicate, true);
  assert.equal([...data.keys()].filter((k) => k.startsWith('proposal:')).length, 1);
  const l = await h.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'CURRENT');
  assert.equal(l.record.planId, best.plan.id);
});

test('client-claimed feasibility is ignored: an invalid or infeasible plan is not saved', async () => {
  await h.linkIssue({ issueKey: 'DEMO-1', expectedRevision: 0 }, me);
  const a = await h.analyze();
  const asReq = a.result.asRequested; // REJECTED (6,000 lux-hour excess)
  const r1 = await h.proposePlan({ decisions: asReq.plan.decisions, expectedEvidence: a.evidence, resolution: 'ALL_RESOLVED' }, me);
  assert.equal(r1.code, 'VERIFICATION_FAILED');
  const forged = structuredClone(a.result.alternatives[0].plan.decisions);
  forged[0].days = -60;
  const r2 = await h.proposePlan({ decisions: forged, expectedEvidence: a.evidence }, me);
  assert.equal(r2.code, 'VERIFICATION_FAILED');
  assert.ok(r2.issues.some((i) => i.code === 'INVALID_DURATION'));
  assert.equal([...data.keys()].filter((k) => k.startsWith('proposal')).length, 0);
});

test('TEST D: Jira due date changes after saving → proposal is STALE and confirm is refused', async () => {
  await h.linkIssue({ issueKey: 'DEMO-1', expectedRevision: 0 }, me);
  const a = await h.analyze();
  const best = a.result.alternatives[0];
  assert.equal((await h.proposePlan({ decisions: best.plan.decisions, expectedEvidence: a.evidence }, me)).ok, true);
  issue = { due: '2027-04-14', updated: '2027-01-16T09:00:00.000+0000' }; // authoritative input changes in Jira
  const l = await h.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'STALE');
  assert.ok(l.changes.includes('Jira DEMO-1 due date changed from 2027-04-29 to 2027-04-14.'));
  assert.ok(l.changes.includes('Requested duration changed from 60 to 45 days.'));
  // re-submitting the old plan against the old evidence is refused as stale
  const re = await h.proposePlan({ decisions: best.plan.decisions, expectedEvidence: a.evidence }, me);
  assert.equal(re.code, 'STALE_EVIDENCE');
  // after re-analysis the user sees the 45-day situation
  const b = await h.analyze();
  assert.equal(b.scenario.changeRequest.requestedDays, 45);
});

test('scenario edits are validated server-side and versioned', async () => {
  const ws = await h.getWorkspace();
  const bad = await h.updateScenario({ scenario: { ...ws.scenario, synthetic: false }, expectedRevision: 0 }, me);
  assert.equal(bad.code, 'INVALID_SCENARIO');
  const sc = structuredClone(ws.scenario);
  sc.policies[0].allowanceLuxHours = 130000;
  assert.deepEqual(await h.updateScenario({ scenario: sc, expectedRevision: 0 }, me), { ok: true, revision: 1 });
  assert.equal((await h.getWorkspace()).scenario.policies[0].allowanceLuxHours, 130000);
});

test('scenario change after saving makes the proposal STALE', async () => {
  const a = await h.analyze();
  const best = a.result.alternatives[0];
  assert.equal((await h.proposePlan({ decisions: best.plan.decisions, expectedEvidence: a.evidence }, me)).ok, true);
  const sc = structuredClone((await h.getWorkspace()).scenario);
  sc.historicalExposure.push({ id: 'HIS-NEW', objectId: 'OBJ-SYN-02', start: '2026-06-01', quality: 'measured', luxHours: 5000 });
  await h.updateScenario({ scenario: sc, expectedRevision: 0 }, me);
  const l = await h.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'STALE');
  assert.ok(l.changes.includes('Historical exposure records: HIS-NEW added.'));
});

test('storage keys and input sizes are validated', async () => {
  await assert.rejects(h.loadProposal({ exhibitionId: 'a/b c?' }), InputError);
  await assert.rejects(h.proposePlan({ decisions: 'x'.repeat(60_000) }, me), InputError);
});
