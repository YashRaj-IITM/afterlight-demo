// Decision-record export: standalone HTML, missing assets, and redaction.
// Renders the real DecisionRecordView (server-side) over the real handlers with TEST DOUBLES for
// Jira and storage. This is not a live Jira test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandlers, fixture, renderRecordMarkup, buildStandaloneRecord, externalReferences, standaloneCss, stripInteractive } from '../build-test/record-ssr.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ui = path.resolve(here, '..');
const appCss = fs.readFileSync(path.join(ui, 'src/styles.css'), 'utf8');
// The web-font stylesheets the app bundles: they reference font files by relative URL.
const fontCss = ['inter', 'newsreader', 'ibm-plex-mono']
  .map((f) => path.join(ui, 'node_modules/@fontsource', f, 'index.css'))
  .filter((p) => fs.existsSync(p))
  .map((p) => fs.readFileSync(p, 'utf8'))
  .join('\n');
const css = `${fontCss}\n${appCss}`;

const SECRET = ['DEMO-1', 'SECRET-SUMMARY', 'SECRETPRJ', '2027-04-27'];
const issues = {
  'DEMO-1': { summary: 'SECRET-SUMMARY loan', project: 'SECRETPRJ', due: '2027-04-27' },
  'KAN-2': { summary: 'Longer run', project: 'KAN', due: '2027-05-14' },
};
const access = { alice: { 'DEMO-1': 200, 'KAN-2': 200 }, bob: { 'KAN-2': 200 } };
const jiraFor = (user) => async (key) => {
  const a = access[user]?.[key] ?? 404;
  if (a !== 200 || !issues[key]) return { status: 404, json: async () => ({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }) };
  const i = issues[key];
  return { status: 200, json: async () => ({ key, fields: { summary: i.summary, status: { name: 'To Do' }, issuetype: { name: 'Task' }, project: { key: i.project }, duedate: i.due, updated: '2027-01-10T10:00:00.000+0000' } }) };
};
const admin = async () => ({ status: 200, json: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }) });
const now = () => new Date(Date.UTC(2027, 0, 15, 10));
const exId = fixture.exhibitions.find((e) => e.editable).id;

function newStore() {
  const data = new Map();
  return {
    data,
    get: async (k) => (data.has(k) ? structuredClone(data.get(k)) : undefined),
    set: async (k, v) => { data.set(k, structuredClone(v)); },
    create: async (k, v) => { if (data.has(k)) return false; data.set(k, structuredClone(v)); return true; },
  };
}
const handlersFor = (user, store) => createHandlers({ getIssueAsUser: jiraFor(user), getMyPermissionsAsUser: admin, store, now });

async function ctxFor(user, store) {
  const h = handlersFor(user, store);
  const ws = await h.getWorkspace();
  const an = await h.analyze();
  assert.equal(an.ok, true, `analysis for ${user}`);
  const lp = await h.loadProposal({ exhibitionId: exId });
  const noop = () => undefined;
  return {
    be: { mode: 'forge', moduleType: null, contextIssueKey: null, openIssue: noop },
    ws, an, busy: null, proposal: lp.found ? lp : null,
    selectedId: null, setSelectedId: noop, setView: noop, onRefresh: noop, onLink: noop, onRecheck: noop, onPropose: noop,
  };
}

/** Embedded copies of the record's images, as the browser export provides them. */
function imagesFor(markup) {
  const map = new Map();
  for (const m of markup.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)) {
    const src = m[1];
    const base = path.basename(src).replace(/-[A-Za-z0-9_]{6,}(?=\.\w+$)/, '');
    const file = path.join(ui, 'src/assets/art', base);
    if (fs.existsSync(file)) map.set(src, `data:image/webp;base64,${fs.readFileSync(file).toString('base64')}`);
  }
  return map;
}

async function linkedAndProposed() {
  const store = newStore();
  const alice = handlersFor('alice', store);
  const caller = { accountId: 'acct-alice' };
  assert.equal((await alice.linkIssue({ issueKey: 'DEMO-1', expectedRevision: 0 }, caller)).ok, true);
  const an = await alice.analyze();
  const best = an.result.alternatives[0];
  const p = await alice.proposePlan({ decisions: best.plan.decisions, expectedEvidence: an.evidence, expectedProposalSeq: 0 }, caller);
  assert.equal(p.ok, true);
  return { store, alice, caller };
}

test('export: standalone HTML embeds the artwork, keeps alt text, and references no file or network resource', async () => {
  const { store } = await linkedAndProposed();
  const c = await ctxFor('alice', store);
  const markup = renderRecordMarkup(c);
  const images = imagesFor(markup);
  assert.equal(images.size, 1, 'the bundled Evening Clouds image is found');
  const rec = buildStandaloneRecord({ title: 'Decision record', markup, css, images });
  assert.equal(rec.embeddedImages, 1);
  assert.equal(rec.missingImages, 0);
  assert.deepEqual(externalReferences(rec.html), [], 'no unresolved references');
  assert.match(rec.html, /<img[^>]*src="data:image\/webp;base64,/);
  assert.match(rec.html, /<img[^>]*alt="Evening Clouds[^"]*"/, 'alternative text retained');
  assert.doesNotMatch(rec.html, /@font-face/, 'web fonts are not referenced');
  assert.doesNotMatch(rec.html, /\.woff2?/);
  assert.match(rec.html, /--serif:Georgia/, 'system font fallbacks');
  assert.doesNotMatch(rec.html, /<button|<script|\son[a-z]+=/i, 'no controls or scripts');
  assert.match(rec.html, /<title>Decision record<\/title>/);
  // Evidence integrity: the export carries the record's fingerprint and the authorised Jira key.
  assert.ok(c.an.evidence.decisionDigest && rec.html.includes(c.an.evidence.decisionDigest));
  assert.ok(rec.html.includes('DEMO-1'), 'alice may read DEMO-1, so it appears');
  // The record and its export never contain what-if results.
  assert.doesNotMatch(rec.html, /What-if|Hypothetical scenario/);
});

test('export: a missing or unembeddable asset leaves its description, never a broken reference', async () => {
  const { store } = await linkedAndProposed();
  const markup = renderRecordMarkup(await ctxFor('alice', store));
  const rec = buildStandaloneRecord({ title: 'Decision record', markup, css, images: new Map() });
  assert.equal(rec.embeddedImages, 0);
  assert.equal(rec.missingImages, 1);
  assert.deepEqual(externalReferences(rec.html), []);
  assert.doesNotMatch(rec.html, /<img/);
  assert.match(rec.html, /role="img" aria-label="Evening Clouds[^"]*">Image not embedded: Evening Clouds/);
  // A non-image data URI is not accepted as an embedded image.
  const src = markup.match(/<img\b[^>]*\ssrc="([^"]+)"/)[1];
  const bad = buildStandaloneRecord({ title: 't', markup, css, images: new Map([[src, 'data:text/html,<script>x</script>']]) });
  assert.equal(bad.embeddedImages, 0);
});

test('export: restricted Jira metadata from a saved proposal never reaches the export', async () => {
  const { store, alice, caller } = await linkedAndProposed();
  // The workspace moves to KAN-2; the saved proposal still refers to DEMO-1, which bob cannot read.
  const ws = await alice.getWorkspace();
  assert.equal((await alice.linkIssue({ issueKey: 'KAN-2', expectedRevision: ws.revision }, caller)).ok, true);
  const c = await ctxFor('bob', store);
  assert.ok(c.proposal && ['RESTRICTED', 'UNAVAILABLE'].includes(c.proposal.state), `proposal state ${c.proposal?.state}`);
  const markup = renderRecordMarkup(c);
  const rec = buildStandaloneRecord({ title: 'Decision record', markup, css, images: imagesFor(markup) });
  assert.deepEqual(SECRET.filter((s) => rec.html.includes(s)), [], 'no restricted key, summary, project or date');
  assert.match(rec.html, /details are withheld/);
  assert.ok(rec.html.includes('KAN-2'), "bob's own live read is shown");
  assert.doesNotMatch(rec.html, /saved fingerprint/, 'no cached proposal evidence for a restricted proposal');
  assert.deepEqual(externalReferences(rec.html), []);
});

test('export helpers: references are detected, fonts and imports stripped, interactive content removed', () => {
  assert.deepEqual(externalReferences('<img src="a.png"><a href="#x">x</a><div style="background:url(b.svg)"></div><img srcset="c.png 1x, data:image/png;base64,AA 2x">').sort(), ['a.png', 'b.svg', 'c.png']);
  assert.deepEqual(externalReferences('<style>@import "d.css";</style>'), ['d.css']);
  const out = standaloneCss('@font-face{font-family:X;src:url(./files/x.woff2) format("woff2")}.a{background:url("p.png")}.b{background:url(data:image/png;base64,AA)}@import url(e.css);');
  assert.doesNotMatch(out, /@font-face|x\.woff2|p\.png|e\.css/);
  assert.match(out, /url\(data:image\/png;base64,AA\)/);
  assert.equal(stripInteractive('<p onclick="x()">a</p><button>b</button><script>c</script>'), '<p>a</p>');
});
