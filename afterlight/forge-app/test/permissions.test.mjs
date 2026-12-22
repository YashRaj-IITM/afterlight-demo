// Stage 2B: permission handling, evidence semantics and concurrent saves.
// TEST DOUBLES for Jira (per-user access) and KVS. This is NOT a live integration test.
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { createHandlers } from '../build-test/handlers.js';

// Distinctive values that must never reach a user who cannot read the work item.
const SECRET = { key: 'DEMO-1', summary: 'SECRET-SUMMARY loan negotiation', project: 'SECRETPRJ', status: 'SECRET-STATUS', due: '2027-04-27' };
const leaks = (x) => {
  const j = JSON.stringify(x);
  return ['DEMO-1', 'SECRET-SUMMARY', 'SECRETPRJ', 'SECRET-STATUS', '2027-04-27', 'JIRA-DEMO'].filter((s) => j.includes(s));
};

let data, access, issues, clock, delay;
const tick = () => new Promise((r) => setTimeout(r, delay));
const store = {
  get: async (k) => (await tick(), data.has(k) ? structuredClone(data.get(k)) : undefined),
  set: async (k, v) => (await tick(), void data.set(k, structuredClone(v))),
  // Atomic like KVS FAIL_IF_EXISTS: check and write happen together.
  create: async (k, v) => { await tick(); if (data.has(k)) return false; data.set(k, structuredClone(v)); return true; },
};
/** access[user][key] = 200 | 401 | 403 | 404 | 429 | 503 | 'throw'; missing = 404. */
const jiraFor = (user) => async (key) => {
  const a = access[user]?.[key] ?? 404;
  if (a === 'throw') throw new Error('socket hang up');
  if (a !== 200 || !issues[key]) return { status: a === 200 ? 404 : a, json: async () => ({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }) };
  const i = issues[key];
  return { status: 200, json: async () => ({ key, fields: { summary: i.summary, status: { name: i.status }, issuetype: { name: 'Task' }, project: { key: i.project }, duedate: i.due, updated: i.updated } }) };
};
/** perms[user] = 'admin' | 'member' | 401 | 503 | 'throw' | 'garbled'; missing = 'admin' (existing tests act as administrators). */
let perms, permCalls;
const permsFor = (user) => async (p) => {
  permCalls.push(p);
  const m = perms[user] ?? 'admin';
  if (m === 'throw') throw new Error('socket hang up');
  if (typeof m === 'number') return { status: m, json: async () => ({}) };
  if (m === 'garbled') return { status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: 'yes' } } }) };
  return { status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: m === 'admin' } } }) };
};
const as = (user) => createHandlers({ getIssueAsUser: jiraFor(user), getMyPermissionsAsUser: permsFor(user), store, now: () => new Date(Date.UTC(2027, 0, 15, 10, 0, clock++)) });
const caller = (user) => ({ accountId: `acct-${user}` });

beforeEach(() => {
  perms = {};
  permCalls = [];
  data = new Map();
  clock = 0;
  delay = 0;
  issues = {
    'DEMO-1': { summary: SECRET.summary, status: SECRET.status, project: SECRET.project, due: SECRET.due, updated: '2027-01-10T10:00:00.000+0000' },
    'OPEN-7': { summary: 'public synthetic item', status: 'To Do', project: 'OPEN', due: '2027-04-14', updated: '2027-01-10T10:00:00.000+0000' },
  };
  access = { alice: { 'DEMO-1': 200, 'OPEN-7': 200 }, bob: { 'OPEN-7': 200 } };
});

/** Alice links DEMO-1, analyses and proposes the best plan. */
async function aliceProposes() {
  const alice = as('alice');
  assert.equal((await alice.linkIssue({ issueKey: 'DEMO-1', expectedRevision: 0 }, caller('alice'))).ok, true);
  const a = await alice.analyze();
  const best = a.result.alternatives[0];
  const p = await alice.proposePlan({ decisions: best.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 0 }, caller('alice'));
  assert.equal(p.ok, true);
  return { alice, a, best, p };
}

// ---------------------------------------------------------------- Priority 1: permissions

test('authorized user sees the linked key, the issue and the full proposal', async () => {
  const { alice } = await aliceProposes();
  const ws = await alice.getWorkspace();
  assert.equal(ws.linkedIssueKey, 'DEMO-1');
  assert.equal(ws.link.state, 'VISIBLE');
  const l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'CURRENT');
  assert.equal(l.record.issue.summary, SECRET.summary);
  assert.equal(l.record.redacted, undefined);
});

test('unauthorized user: workspace, analysis, proposal and propose reveal nothing about the linked item', async () => {
  await aliceProposes();
  const bob = as('bob');
  const ws = await bob.getWorkspace();
  assert.equal(ws.linkedIssueKey, null);
  assert.equal(ws.link.state, 'RESTRICTED');
  assert.deepEqual(leaks(ws), []);

  const a = await bob.analyze();
  assert.equal(a.link.state, 'RESTRICTED');
  assert.equal(a.workspace.linkedIssueKey, undefined); // removed: the link view carries the state
  assert.equal(a.evidence, null); // nothing can be proposed without readable evidence
  // No analysis at all: the synthetic change request is not analysed in place of the unreadable item.
  assert.equal(a.ok, false);
  assert.equal(a.code, 'EVIDENCE_UNAVAILABLE');
  assert.equal(a.result, undefined);
  assert.equal(a.scenario.changeRequest, null);
  assert.match(a.message, /does not substitute synthetic data/);
  assert.deepEqual(leaks(a), []);

  const l = await bob.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'RESTRICTED');
  assert.equal(l.record.redacted, true);
  assert.equal(l.record.issue, null);
  assert.equal(l.record.evidence, null);
  assert.deepEqual(leaks(l), []);

  const before = data.size;
  const p = await bob.proposePlan({ decisions: [], expectedEvidence: {} }, caller('bob'));
  assert.equal(p.code, 'EVIDENCE_UNAVAILABLE');
  assert.equal(p.retryable, false);
  assert.deepEqual(leaks(p), []);
  assert.equal(data.size, before);
});

test('permission revoked after the proposal was stored → redacted RESTRICTED for that same user', async () => {
  const { alice } = await aliceProposes();
  access.alice['DEMO-1'] = 403;
  const l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'RESTRICTED');
  assert.deepEqual(leaks(l), []);
  assert.deepEqual(leaks(await alice.getWorkspace()), []);
  access.alice['DEMO-1'] = 200; // restored
  assert.equal((await alice.loadProposal({ exhibitionId: 'EX-SYN-A' })).state, 'CURRENT');
});

test('proposal based on an item the user cannot see stays hidden even after the workspace is relinked', async () => {
  const { alice } = await aliceProposes();
  assert.equal((await alice.linkIssue({ issueKey: 'OPEN-7', expectedRevision: 1 }, caller('alice'))).ok, true);
  const bob = as('bob');
  assert.equal((await bob.getWorkspace()).linkedIssueKey, 'OPEN-7'); // the item bob CAN read is shown
  const l = await bob.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'RESTRICTED'); // but the DEMO-1-based proposal is not
  assert.deepEqual(leaks(l), []);
});

test('deleted Jira issue (404 for everyone) is indistinguishable from no permission, and hidden', async () => {
  const { alice } = await aliceProposes();
  delete issues['DEMO-1'];
  const ws = await alice.getWorkspace();
  assert.equal(ws.link.state, 'RESTRICTED');
  assert.equal(ws.linkedIssueKey, null);
  const l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'RESTRICTED');
  assert.match(l.changes[0], /not found, was deleted, or you do not have permission/);
  assert.deepEqual(leaks([ws, l]), []);
});

test('missing evidence: a request without evidence, and a stored record without evidence, are never accepted as current', async () => {
  const alice = as('alice');
  const a = await alice.analyze(); // no Jira link: synthetic change request
  const best = a.result.alternatives[0];
  const r = await alice.proposePlan({ decisions: best.plan.decisions }, caller('alice'));
  assert.equal(r.code, 'MISSING_EVIDENCE');
  const r2 = await alice.proposePlan({ decisions: best.plan.decisions, expectedEvidence: { scenarioDigest: 'x' } }, caller('alice'));
  assert.equal(r2.code, 'MISSING_EVIDENCE');
  assert.equal((await alice.proposePlan({ decisions: best.plan.decisions, expectedEvidence: a.evidence }, caller('alice'))).ok, true);
  const key = [...data.keys()].find((k) => k.startsWith('proposal:'));
  const rec = data.get(key);
  delete rec.evidence;
  data.set(key, rec);
  const l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'STALE');
  assert.deepEqual(l.changes, ['The saved evidence is missing or in an older format, so this proposal must be re-verified.']);
});

test('temporary upstream errors (503, 429, network) hide details, are retryable, and recover', async () => {
  const { alice, best } = await aliceProposes();
  for (const failure of [503, 429, 'throw']) {
    access.alice['DEMO-1'] = failure;
    const ws = await alice.getWorkspace();
    assert.equal(ws.link.state, 'UNAVAILABLE', String(failure));
    assert.equal(ws.link.retryable, true);
    assert.equal(ws.linkedIssueKey, null);
    const l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
    assert.equal(l.state, 'UNAVAILABLE');
    const p = await alice.proposePlan({ decisions: best.plan.decisions, expectedEvidence: {} }, caller('alice'));
    assert.equal(p.code, 'EVIDENCE_UNAVAILABLE');
    assert.equal(p.retryable, true);
    assert.deepEqual(leaks([ws, l, p]), [], String(failure));
  }
  access.alice['DEMO-1'] = 200;
  assert.equal((await alice.loadProposal({ exhibitionId: 'EX-SYN-A' })).state, 'CURRENT');
});

test('401 (user has not granted access) is reported as AUTH_REQUIRED and hides details', async () => {
  const { alice } = await aliceProposes();
  access.alice['DEMO-1'] = 401;
  const ws = await alice.getWorkspace();
  assert.equal(ws.link.state, 'AUTH_REQUIRED');
  assert.deepEqual(leaks(ws), []);
  assert.equal((await alice.loadProposal({ exhibitionId: 'EX-SYN-A' })).state, 'RESTRICTED');
});

// ---------------------------------------------------------------- Priority 2: evidence semantics

test('irrelevant changes keep the proposal CURRENT: Jira "updated", summary/status edits, relabels, relinking the same item', async () => {
  const { alice } = await aliceProposes();
  issues['DEMO-1'] = { ...issues['DEMO-1'], updated: '2027-01-20T08:00:00.000+0000', summary: 'SECRET-SUMMARY edited', status: 'In Progress' };
  assert.equal((await alice.loadProposal({ exhibitionId: 'EX-SYN-A' })).state, 'CURRENT');
  const sc = structuredClone((await alice.getWorkspace()).scenario);
  sc.objects[0].title = 'Synthetic watercolour 1 (retitled)';
  sc.exhibitions[0].name = 'Renamed synthetic exhibition';
  assert.equal((await alice.updateScenario({ scenario: sc, expectedRevision: 1 }, caller('alice'))).ok, true);
  assert.equal((await alice.linkIssue({ issueKey: 'DEMO-1', expectedRevision: 2 }, caller('alice'))).ok, true); // revision 3, same item
  const l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'CURRENT');
  assert.deepEqual(l.changes, []);
});

test('decision-relevant changes make it STALE: policy, reservation, due date', async () => {
  const { alice } = await aliceProposes();
  let sc = structuredClone((await alice.getWorkspace()).scenario);
  sc.policies[0].allowanceLuxHours = 100000;
  await alice.updateScenario({ scenario: sc, expectedRevision: 1 }, caller('alice'));
  let l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'STALE');
  assert.ok(l.changes.includes('Exposure policies: POL-SYN-PAPER changed.'));

  await alice.resetScenario({ expectedRevision: 2 }, caller('alice')); // identical content again
  assert.equal((await alice.loadProposal({ exhibitionId: 'EX-SYN-A' })).state, 'CURRENT');

  sc = structuredClone((await alice.getWorkspace()).scenario);
  sc.reservations.find((r) => r.id === 'RES-SYN-B-r1').hoursPerDay = 10;
  await alice.updateScenario({ scenario: sc, expectedRevision: 3 }, caller('alice'));
  l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.state, 'STALE');
  assert.ok(l.changes.includes('Reservations: RES-SYN-B-r1 changed.'));
});

// ---------------------------------------------------------------- Priority 3: concurrent saves

test('two concurrent proposals: exactly one claims the next entry, the other gets PROPOSAL_CONFLICT', async () => {
  const alice = as('alice');
  const a = await alice.analyze();
  const [p1, p2] = [a.result.alternatives[0], a.result.alternatives[1]];
  delay = 1; // interleave every storage call
  const [r1, r2] = await Promise.all([
    alice.proposePlan({ decisions: p1.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 0 }, caller('alice')),
    as('carol').proposePlan({ decisions: p2.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 0 }, caller('carol')),
  ]);
  const oks = [r1, r2].filter((r) => r.ok);
  const conflicts = [r1, r2].filter((r) => r.code === 'PROPOSAL_CONFLICT');
  assert.equal(oks.length, 1);
  assert.equal(conflicts.length, 1);
  delay = 0;
  const l = await alice.loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.seq, 1);
  assert.equal(l.record.planId, oks[0].record.planId); // the winner is what everyone sees
  assert.equal([...data.keys()].filter((k) => k.startsWith('proposal-seq:')).length, 1);
});

test('a proposal made from an outdated view is refused; duplicates do not grow history; re-proposing an earlier plan is ordered', async () => {
  const alice = as('alice');
  const a = await alice.analyze();
  const [p1, p2] = [a.result.alternatives[0], a.result.alternatives[1]];
  const r1 = await alice.proposePlan({ decisions: p1.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 0 }, caller('alice'));
  assert.equal(r1.seq, 1);
  const stale = await alice.proposePlan({ decisions: p2.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 0 }, caller('alice'));
  assert.equal(stale.code, 'PROPOSAL_CONFLICT');
  const dup = await alice.proposePlan({ decisions: p1.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 1 }, caller('alice'));
  assert.equal(dup.duplicate, true);
  assert.equal(dup.seq, 1);
  const r2 = await alice.proposePlan({ decisions: p2.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 1 }, caller('alice'));
  assert.equal(r2.seq, 2);
  const back = await alice.proposePlan({ decisions: p1.plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 2 }, caller('alice'));
  assert.equal(back.seq, 3);
  assert.equal(back.duplicate, true); // record reused, not duplicated
  assert.equal([...data.keys()].filter((k) => k.startsWith('proposal:')).length, 2);
  data.delete('proposal-head:EX-SYN-A'); // head hint lost or lagging
  assert.equal((await alice.loadProposal({ exhibitionId: 'EX-SYN-A' })).seq, 3);
});

test('Stage 2A records (single pointer, old evidence format) load as STALE, never CURRENT', async () => {
  data.set('proposal-latest:EX-SYN-A', { key: 'proposal:EX-SYN-A:legacy' });
  data.set('proposal:EX-SYN-A:legacy', { key: 'proposal:EX-SYN-A:legacy', exhibitionId: 'EX-SYN-A', planId: 'P', decisions: [], evidence: { workspaceRevision: 0, scenarioDigest: 'x', change: { kind: 'none' } }, issue: null, proposedAt: '2026-12-21T00:00:00.000Z' });
  const l = await as('alice').loadProposal({ exhibitionId: 'EX-SYN-A' });
  assert.equal(l.found, true);
  assert.equal(l.seq, 0);
  assert.equal(l.state, 'STALE');
});

test('regression: an unreadable linked item never yields an analysis that could pass for live (restricted, deleted, 401, 503, network)', async () => {
  await aliceProposes();
  for (const [code, retryable] of [[403, false], [404, false], [401, false], [503, true], ['throw', true]]) {
    access.alice['DEMO-1'] = code;
    const a = await as('alice').analyze();
    assert.equal(a.ok, false, String(code));
    assert.equal(a.code, 'EVIDENCE_UNAVAILABLE', String(code));
    assert.equal(a.retryable, retryable, String(code));
    assert.equal(a.result, undefined, String(code));
    assert.equal(a.evidence, null, String(code));
    assert.equal(a.scenario.changeRequest, null, String(code));
  }
  // Readable again: the live analysis returns.
  access.alice['DEMO-1'] = 200;
  const ok = await as('alice').analyze();
  assert.equal(ok.ok, true);
  assert.equal(ok.issue.ok, true);
});

test('regression: no link at all still runs the synthetic demonstration (fresh install needs no Jira item)', async () => {
  const a = await as('bob').analyze();
  assert.equal(a.ok, true);
  assert.equal(a.issue, null);
  assert.equal(a.link.state, 'NONE');
  assert.equal(a.scenario.changeRequest.id, 'CHG-SYN-1');
  assert.equal(a.result.asRequested.resolution, 'REJECTED');
  assert.ok(a.evidence, 'the synthetic demonstration can be proposed');
});

test('regression: missing history is never zero in the analysis (headroom and total stay unknown)', async () => {
  const alice = as('alice');
  const s = structuredClone((await alice.getWorkspace()).scenario);
  s.objects.find((o) => o.id === 'OBJ-SYN-04').exposureHistoryComplete = false;
  assert.equal((await alice.updateScenario({ scenario: s, expectedRevision: 0 }, caller('alice'))).ok, true);
  const a = await alice.analyze();
  assert.equal(a.ok, true);
  const row = a.result.asRequested.exposure.find((x) => x.objectId === 'OBJ-SYN-04');
  assert.equal(row.historicalLuxHours.upper, null);
  assert.equal(row.headroomLuxHours, null);
  // No plan that displays OBJ-SYN-04 is ranked as feasible.
  for (const alt of a.result.alternatives) assert.ok(!alt.exposure.some((x) => x.objectId === 'OBJ-SYN-04' && x.proposedLuxHours > 0), alt.plan.id);
});

// ------------------------------------------------------------------ Stage 5: shared-workspace authorization

test('authorization: a non-administrator cannot link, unlink, edit or reset the shared workspace (server-enforced)', async () => {
  access.alice = { 'OPEN-7': 200 };
  access.mallory = { 'OPEN-7': 200 };
  perms.mallory = 'member';
  const admin = as('alice');
  assert.equal((await admin.linkIssue({ issueKey: 'OPEN-7', expectedRevision: 0 }, caller('alice'))).ok, true);
  const before = structuredClone([...data.entries()]);
  const m = as('mallory');
  const s = structuredClone((await m.getWorkspace()).scenario);
  s.objects[0].allowanceLuxHours = 999_999_999;
  for (const r of [
    await m.linkIssue({ issueKey: null, expectedRevision: 1 }, caller('mallory')),
    await m.linkIssue({ issueKey: 'OPEN-7', expectedRevision: 1 }, caller('mallory')),
    await m.updateScenario({ scenario: s, expectedRevision: 1 }, caller('mallory')),
    await m.resetScenario({ expectedRevision: 1 }, caller('mallory')),
  ]) {
    assert.equal(r.ok, false);
    assert.equal(r.code, 'FORBIDDEN');
    assert.match(r.message, /Jira administrators/);
  }
  assert.deepEqual([...data.entries()], before, 'storage untouched by denied calls');
  assert.ok(permCalls.every((p) => p === 'ADMINISTER'));
});

test('authorization: non-administrators keep analysis and proposals; the UI is told they cannot manage', async () => {
  access.alice = { 'OPEN-7': 200 };
  access.mallory = { 'OPEN-7': 200 };
  perms.mallory = 'member';
  await as('alice').linkIssue({ issueKey: 'OPEN-7', expectedRevision: 0 }, caller('alice'));
  const m = as('mallory');
  const ws = await m.getWorkspace();
  assert.equal(ws.canManage, false);
  assert.match(ws.manageRule, /Jira administrators/);
  assert.equal((await as('alice').getWorkspace()).canManage, true);
  const a = await m.analyze();
  assert.equal(a.ok, true);
  const p = await m.proposePlan({ decisions: a.result.alternatives[0].plan.decisions, expectedEvidence: a.evidence, expectedProposalSeq: 0 }, caller('mallory'));
  assert.equal(p.ok, true, 'proposing for review is not a workspace change');
});

test('authorization fails closed: 401, 5xx, network error and malformed answers all deny without writing', async () => {
  for (const mode of [401, 503, 'throw', 'garbled']) {
    data = new Map();
    perms.eve = mode;
    const r = await as('eve').resetScenario({ expectedRevision: 0 }, caller('eve'));
    assert.equal(r.ok, false, String(mode));
    assert.equal(r.code, mode === 401 ? 'AUTH_REQUIRED' : mode === 'garbled' ? 'FORBIDDEN' : 'UNAVAILABLE', String(mode));
    assert.equal(r.retryable, mode === 503 || mode === 'throw', String(mode));
    assert.equal(data.size, 0, `no write for ${mode}`);
    assert.equal((await as('eve').getWorkspace()).canManage, false);
  }
});

test('authorization: a fresh installation shows the demonstration to everyone, administrator or not', async () => {
  perms.mallory = 'member';
  const a = await as('mallory').analyze();
  assert.equal(a.ok, true);
  assert.equal(a.scenario.changeRequest.id, 'CHG-SYN-1');
  assert.equal(a.result.asRequested.resolution, 'REJECTED');
});
