import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createBackend, isServerError, StartupError, type AnalysisOk, type Backend, type LoadResult, type solver, type Workspace } from './backend';
import { addDays, longDate, lxh, RANKING_RULE, time, whyFirst } from './format';
import { ExposureLedger, type Track } from './Ledger';
import { Artwork } from './Artwork';
import { useWhatIf, whatIfRow, WhatIfPanel } from './WhatIf';
import { buildStandaloneRecord, externalReferences } from './recordExport';
import { artImage, exhibitionName, objectInfo, objectTitle } from './catalogue';
import {
  curatedStrategies, focusObject, independentlyConfirmed, objectsOf, planTerms, roleSwap, rowFor, STRATEGY_LABEL, strategyHeadline, strategyOf, totals,
  tightestWork, optionFacts, type Eval, type Strategy,
} from './model';

type View = 'workspace' | 'compare' | 'evidence' | 'record';
type Notice = { tone: 'ok' | 'warn' | 'info'; text: string; details?: readonly string[] };
type Loaded = Extract<LoadResult, { found: true }>;

export function App() {
  const [be, setBe] = useState<Backend | null>(null);
  const [ws, setWs] = useState<Workspace | null>(null);
  const [an, setAn] = useState<AnalysisOk | null>(null);
  const [anError, setAnError] = useState<{ message: string; issues?: readonly solver.ScenarioIssue[]; blocked?: boolean } | null>(null);
  const [proposal, setProposal] = useState<Loaded | null>(null);
  const [proposalSeq, setProposalSeq] = useState<number | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>('workspace');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [fatal, setFatal] = useState<{ message: string; hint: string } | null>(null);
  const [phase, setPhase] = useState('Connecting to Jira');

  const step = useCallback(async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(label);
    try {
      return await fn();
    } catch (e) {
      setNotice({ tone: 'warn', text: `${label} failed: ${e instanceof Error ? e.message : String(e)}` });
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);

  const refresh = useCallback(
    async (b: Backend, opts: { keepSelection?: boolean } = {}) => {
      setPhase('Loading the workspace');
      const w = await b.getWorkspace();
      if (isServerError(w)) throw new StartupError(w.message, 'The workspace could not be loaded from the AFTERLIGHT resolver.');
      setWs(w);
      setPhase('Running the analysis');
      const a = await b.analyze();
      if (isServerError(a)) {
        setAn(null);
        setAnError({ message: a.message });
      } else if (!a.ok) {
        setAn(null);
        setProposal(null);
        setAnError(a.code === 'EVIDENCE_UNAVAILABLE' ? { message: a.message, blocked: true } : { message: a.message, issues: a.issues });
      } else {
        setAn(a);
        setAnError(null);
        setSelectedId((cur) => (opts.keepSelection && cur && a.result.alternatives.some((x) => x.plan.id === cur) ? cur : a.result.alternatives[0]?.plan.id ?? null));
        const ex = a.scenario.exhibitions.find((e) => e.editable);
        if (ex) {
          const p = await b.loadProposal(ex.id);
          setProposal(!isServerError(p) && p.found ? p : null);
          setProposalSeq(isServerError(p) ? undefined : p.seq);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void (async () => {
      try {
        const b = await createBackend();
        setBe(b);
        await refresh(b);
      } catch (e) {
        setFatal({
          message: e instanceof Error ? e.message : String(e),
          hint: e instanceof StartupError ? e.hint : 'Open the browser console for details (see STAGE_2A_REPORT.md).',
        });
      }
    })();
  }, [refresh]);

  if (fatal)
    return (
      <main className="folio">
        <div className="msg msg-warn" role="alert">
          <p><strong>AFTERLIGHT could not start.</strong> {fatal.message}</p>
          <p className="fineprint">{fatal.hint}</p>
          <button className="btn" onClick={() => location.reload()}>Reload</button>
        </div>
      </main>
    );
  if (!be || !ws) return <main className="folio"><p className="muted" role="status">{phase}…</p></main>;

  const isPanel = be.moduleType === 'jira:issuePanel';
  const reanalyse = () => step('Refreshing from Jira', () => refresh(be, { keepSelection: true }));
  const onLink = (key: string | null) =>
    step('Linking work item', async () => {
      const r = await be.linkIssue(key, ws.revision);
      if (isServerError(r) || !r.ok) return setNotice({ tone: 'warn', text: r.message });
      setNotice({ tone: 'info', text: key ? `Linked ${key.toUpperCase()}. Its due date now sets the exhibition's last display day.` : 'Jira link removed.' });
      await refresh(be);
    });
  const onRecheck = () =>
    step('Re-checking proposal', async () => {
      const ex = an?.scenario.exhibitions.find((e) => e.editable);
      if (!ex) return;
      const p = await be.loadProposal(ex.id);
      setProposal(!isServerError(p) && p.found ? p : null);
      setProposalSeq(isServerError(p) ? undefined : p.seq);
    });

  const ctx: Ctx | null = an ? { be, ws, an, busy, proposal, selectedId, setSelectedId, setView, onRefresh: reanalyse, onLink, onRecheck, onPropose: propose } : null;

  return (
    <main className={`folio ${isPanel ? 'is-panel' : ''}`}>
      <TopBar be={be} view={view} setView={setView} busy={busy} />
      {notice && <Message notice={notice} onClose={() => setNotice(null)} />}
      {anError?.blocked && (
        <section className="paused" aria-labelledby="paused-title">
          <p className="crumb">Conservation planning</p>
          <h1 id="paused-title" className="headline">Analysis paused: the linked Jira work item cannot be read</h1>
          <p className="subhead">{anError.message}</p>
          <p className="subhead">Proposals are disabled until the item can be read.</p>
          <div className="row-actions">
            <button className="btn" disabled={!!busy} onClick={reanalyse}>Try again</button>
            {be.mode === 'forge' && ws.canManage && be.contextIssueKey && <button className="btn" disabled={!!busy} onClick={() => onLink(be.contextIssueKey)}>Use {be.contextIssueKey}’s due date</button>}
            {be.mode === 'forge' && ws.canManage && <button className="btn btn-quiet" disabled={!!busy} onClick={() => onLink(null)}>Unlink</button>}
          </div>
          {!ws.canManage && <p className="fineprint">{ws.manageRule}</p>}
        </section>
      )}
      {anError && !anError.blocked && (
        <div className="msg msg-warn">
          <strong>{anError.message}</strong>
          {anError.issues && <ul>{anError.issues.slice(0, 8).map((i, k) => <li key={k}><code>{i.code}</code> {i.message}</li>)}</ul>}
        </div>
      )}
      {ctx && view === 'workspace' && <WorkspaceView c={ctx} />}
      {ctx && view === 'compare' && <CompareView c={ctx} />}
      {ctx && view === 'record' && <DecisionRecordView c={ctx} />}
      {ctx && view === 'evidence' && <EvidenceView key={ws.revision} c={ctx} step={step} setNotice={setNotice} refreshAll={() => refresh(be)} />}
      <footer className={`colophon${view === 'record' ? ' no-print' : ''}`}>
        Decision support only. AFTERLIGHT checks plans against configured allowances and rules. It does not predict physical damage or certify conservation safety; review and approval remain with a conservator.
      </footer>
    </main>
  );

  async function propose(alt: Eval) {
    if (!an || !be) return;
    await step('Proposing for review', async () => {
      const r = await be.proposePlan(alt.plan.decisions, an.evidence, proposalSeq);
      if (isServerError(r)) return setNotice({ tone: 'warn', text: r.message });
      if (!r.ok) {
        const details = 'changes' in r ? r.changes : 'reasons' in r ? [...(r.reasons ?? []), ...((r.issues ?? []) as readonly solver.DecisionIssue[]).map((i) => i.message)] : [];
        return setNotice({ tone: 'warn', text: r.message, details });
      }
      setNotice({
        tone: 'ok',
        text: r.duplicate
          ? 'This plan was already proposed on the same evidence; the existing proposal was kept.'
          : 'Proposed for review. The server re-verified the plan and recorded the evidence it depends on. No Jira ticket was created, and this is not a conservation approval.',
      });
      const p = await be.loadProposal(r.record.exhibitionId);
      setProposal(!isServerError(p) && p.found ? p : null);
      setProposalSeq(isServerError(p) ? undefined : p.seq);
    });
  }
}

export interface Ctx {
  be: Backend; ws: Workspace; an: AnalysisOk; busy: string | null; proposal: Loaded | null;
  selectedId: string | null; setSelectedId: (id: string) => void; setView: (v: View) => void;
  onRefresh: () => void; onLink: (key: string | null) => void; onRecheck: () => void; onPropose: (a: Eval) => void;
}

// ---------------------------------------------------------------- chrome

function TopBar({ be, view, setView, busy }: { be: Backend; view: View; setView: (v: View) => void; busy: string | null }) {
  return (
    <header className="topbar">
      <nav className="tabs" aria-label="Views">
        {(['workspace', 'compare', 'evidence'] as const).map((v) => (
          <button key={v} className={`tab ${view === v ? 'is-active' : ''}`} aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>
            {v === 'workspace' ? 'Recovery workspace' : v === 'compare' ? 'Compare plans' : 'Evidence'}
          </button>
        ))}
      </nav>
      <span className="topbar-status" aria-live="polite">{busy ? `${busy}…` : ''}</span>
      <span className="disclosure">{be.mode === 'local-preview' ? 'Local preview · ' : ''}Synthetic demonstration dataset · Illustrative artwork</span>
    </header>
  );
}

function Message({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return (
    <div className={`msg msg-${notice.tone}`} role="status">
      <div>
        <p>{notice.text}</p>
        {notice.details && notice.details.length > 0 && <ul>{notice.details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
      </div>
      <button className="link" onClick={onClose}>Dismiss</button>
    </div>
  );
}

// ---------------------------------------------------------------- the story, derived from engine output

function useStory(c: Ctx) {
  const { an, ws } = c;
  return useMemo(() => {
    const r = an.result;
    const sc = an.scenario;
    const ex = sc.exhibitions.find((e) => e.editable) ?? null;
    const fid = focusObject(an);
    const focus = fid ? objectInfo(fid, sc) : null;
    const asReq = r.asRequested;
    const alts = r.alternatives;
    const selected = alts.find((a) => a.plan.id === c.selectedId) ?? alts[0] ?? null;
    const rank = selected ? alts.indexOf(selected) + 1 : 0;
    const baseDays = ws.scenario.exhibitions.find((e) => e.id === ex?.id)?.requestedDays ?? null;
    const reqDays = sc.changeRequest?.requestedDays ?? ex?.requestedDays ?? null;
    const reqRow = rowFor(asReq, fid);
    const reqT = reqRow ? totals(reqRow) : null;
    const locked = (asReq?.preservedCommitments ?? []).filter((x) => x.objectId === fid);
    const lockedMain = locked.find((x) => x.status === 'locked') ?? locked[0] ?? null;
    const lockedRes = lockedMain ? sc.reservations.find((x) => x.id === lockedMain.reservationId) ?? null : null;
    const lockedName = lockedMain ? exhibitionName(lockedMain.exhibitionId, sc) : null;
    const exName = ex ? exhibitionName(ex.id, sc) : 'the exhibition';
    const issue = an.issue?.ok ? an.issue.issue : null;
    const resolution = asReq?.resolution ?? null;
    const otherViolation = asReq?.violations.find((v) => !v.preExisting && v.severity === 'blocking') ?? null;

    let headline: string;
    if (!asReq) headline = 'No change to analyse';
    else if (resolution === 'REJECTED' && reqT && reqT.excess > 0 && focus) headline = `${focus.title} exceeds its allowance by ${lxh(reqT.excess)} lx·h`;
    else if (resolution === 'REJECTED') headline = `The requested plan for ${exName} breaks a configured rule`;
    else if (resolution === 'INDETERMINATE') headline = `${focus?.title ?? 'An object'} cannot be checked: its exposure evidence is incomplete`;
    else headline = `${exName} stays within every configured allowance`;

    const verb = baseDays !== null && reqDays !== null ? (reqDays > baseDays ? 'Extending' : reqDays < baseDays ? 'Shortening' : 'Keeping') : null;
    const source = issue ? `Jira ${issue.key}, due ${longDate(issue.dueDate)}` : sc.changeRequest ? 'synthetic change request' : null;
    const change = verb && reqDays !== null ? `${verb} ${exName} ${verb === 'Keeping' ? `at ${reqDays}` : `from ${baseDays} to ${reqDays}`} days${source ? ` (${source})` : ''}` : `${exName}`;
    let sentence: string;
    if (resolution === 'REJECTED' && reqT && reqT.excess > 0 && lockedName)
      sentence = `${change} conflicts with the ${lockedMain?.status} ${lockedName}${lockedRes ? ` from ${longDate(lockedRes.start)}` : ''}.`;
    else if (resolution === 'REJECTED') sentence = `${change}: ${otherViolation?.message ?? 'a hard constraint is violated.'}`;
    else if (resolution === 'INDETERMINATE') sentence = `${change} depends on exposure records that are missing or uncertain; they are not assumed to be zero.`;
    else sentence = `${change} leaves ${reqT?.headroom !== null && reqT ? `${lxh(reqT.headroom)} lx·h` : 'headroom'} of ${focus?.title ?? 'the object'}’s allowance.`;

    return { r, sc, ex, fid, focus, asReq, alts, selected, rank, baseDays, reqDays, reqRow, reqT, locked, lockedMain, lockedName, exName, issue, headline, sentence, resolution };
  }, [an, ws, c.selectedId]);
}
type Story = ReturnType<typeof useStory>;

function Header({ story, crumb, title, sub, children }: { story: Story; crumb: string; title: string; sub: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <p className="crumb">{story.exName} <span aria-hidden="true">/</span> {crumb}</p>
      <h1 className="headline">{title}</h1>
      <p className="subhead">{sub}</p>
      {children}
    </header>
  );
}

/** Connection state of the Jira evidence, with the existing link / refresh / unlink actions. */
function JiraStrip({ c }: { c: Ctx }) {
  const { be, ws, an, busy } = c;
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState(be.contextIssueKey ?? '');
  const issue = an.issue?.ok ? an.issue.issue : null;
  const linked = ws.linkedIssueKey;
  const ctxKey = be.contextIssueKey;
  const hidden = ws.link.state !== 'NONE' && ws.link.state !== 'VISIBLE';
  const state = be.mode === 'local-preview' ? 'preview' : hidden ? 'warn' : issue ? 'live' : 'none';

  return (
    <div className={`jira-strip jira-${state}`}>
      <span className="conn-dot" aria-hidden="true" />
      <div className="jira-text">
        {state === 'preview' && <span>Local preview · not connected to Jira. The synthetic change request is used.</span>}
        {state === 'live' && issue && (
          <span>
            <button className="jira-key" onClick={() => be.openIssue(issue.key)}>{issue.key}</button>
            <span className="muted"> {issue.summary ? `· ${issue.summary}` : ''}</span>
            {' · '}Due <span className="num">{issue.dueDate ? longDate(issue.dueDate) : 'not set'}</span>
            <span className="muted"> · read live as you at {time(issue.retrievedAt)}</span>
          </span>
        )}
        {state === 'warn' && ws.link.state !== 'NONE' && ws.link.state !== 'VISIBLE' && <span>{ws.link.message}</span>}
        {state === 'none' && <span>No Jira work item linked · using the synthetic change request.</span>}
      </div>
      {be.mode === 'forge' && (
        <div className="jira-actions">
          {linked && <button className="btn btn-quiet" disabled={!!busy} onClick={c.onRefresh}>Refresh</button>}
          {ws.canManage && ctxKey && linked !== ctxKey && <button className="btn btn-quiet" disabled={!!busy} onClick={() => c.onLink(ctxKey)}>Use {ctxKey}’s due date</button>}
          {ws.canManage && !ctxKey && !editing && <button className="btn btn-quiet" onClick={() => setEditing(true)}>{linked ? 'Change link' : 'Link work item'}</button>}
          {ws.canManage && linked && <button className="btn btn-quiet" disabled={!!busy} onClick={() => c.onLink(null)}>Unlink</button>}
          {!ws.canManage && <span className="view-only" title={ws.manageRule}>View only · a Jira administrator changes the link</span>}
        </div>
      )}
      {be.mode === 'forge' && ws.canManage && editing && !ctxKey && (
        <form className="link-form" onSubmit={(e) => { e.preventDefault(); if (key.trim()) { c.onLink(key.trim()); setEditing(false); } }}>
          <label htmlFor="issue-key" className="sr-only">Jira work item key</label>
          <input id="issue-key" value={key} placeholder="Work item key, e.g. KAN-1" onChange={(e) => setKey(e.target.value)} autoFocus />
          <button className="btn" disabled={!!busy || !key.trim()} type="submit">{linked ? 'Relink' : 'Link'}</button>
          <button className="btn btn-quiet" type="button" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Screen A — recovery workspace

function WorkspaceView({ c }: { c: Ctx }) {
  const s = useStory(c);
  const sel = s.selected;
  const selRow = rowFor(sel, s.fid);
  const selStrategy = sel ? strategyOf(sel, s.sc) : null;
  const terms = s.asReq ? planTerms(s.asReq, s.ex?.id) : null;

  const tracks: Track[] = [];
  if (s.reqRow)
    tracks.push({ label: 'Requested', detail: `${s.reqDays ?? '?'} days${terms ? ` · ${terms.lux.join('/')} lx × ${terms.hoursPerDay} h/day` : ''}`, row: s.reqRow, mode: 'requested', committedLabel: s.lockedName ?? undefined });
  if (sel && selRow && s.resolution !== 'ALL_RESOLVED')
    tracks.push({ label: 'After recovery', detail: `${STRATEGY_LABEL[selStrategy!]}${s.rank > 1 ? ` (rank ${s.rank})` : ''}`, row: selRow, mode: 'revised', committedLabel: s.lockedName ?? undefined });
  const w = useWhatIf(c.an);
  const wr = w.open && w.result?.ok ? w.result : null;
  const wRow = wr && s.fid ? whatIfRow(wr, s.fid, s.reqRow) : null;
  if (wr && wRow)
    tracks.push({
      label: 'What-if',
      detail: `${wr.input.days} days · ${wr.input.lux} lx × ${wr.input.hoursPerDay} h/day${wr.input.keepsOriginal ? '' : ` · ${objectTitle(wr.input.artworkId, s.sc)} instead`}`,
      row: wRow,
      mode: 'hypothetical',
      committedLabel: s.lockedName ?? undefined,
    });

  return (
    <>
      <Header story={s} crumb="Conservation planning" title={s.headline} sub={s.sentence}>
        <JiraStrip c={c} />
      </Header>

      {tracks.length > 0 && s.focus && (
        <section className="sheet ledger-sheet" aria-labelledby="ledger-title">
          <div className="sheet-head">
            <h2 id="ledger-title" className="label">Light budget · exposure allocation ledger</h2>
            <p className="scope">{s.focus.title} only · cumulative light exposure for accounting period <span className="num">{c.an.accountingPeriod?.start.slice(0, 4)}–{c.an.accountingPeriod?.endInclusive.slice(0, 4)}</span> · lux-hours (lx·h)</p>
          </div>
          {s.reqT && s.reqT.allowance !== null && (
            <div className="budget-line">
              <Artwork art={s.focus.art} title={s.focus.title} image={artImage(s.focus.id)} size="xs" />
              <p>
                <strong>{s.focus.title}</strong> may receive at most <strong className="num">{lxh(s.reqT.allowance)}</strong> lx·h of light in this period.
                {s.reqT.total !== null && <> The requested run brings it to <strong className="num">{lxh(s.reqT.total)}</strong> lx·h{s.reqT.excess > 0 ? <>, <span className="text-excess"><span className="num">{lxh(s.reqT.excess)}</span> over</span></> : s.reqT.headroom !== null ? <>, <span className="num">{lxh(s.reqT.headroom)}</span> left</> : ''}.</>}
                <span className="muted"> The museum sets each artwork's light budget; here it is a demonstration value, not a conservation standard.</span>
              </p>
            </div>
          )}
          <ExposureLedger tracks={tracks} />
          <details className="wi-disclosure" open={w.open} onToggle={(e) => w.setOpen(e.currentTarget.open)}>
            <summary>Explore a what-if <span className="muted">· run length, lighting, hours, artwork</span></summary>
            {w.open && (
              <WhatIfPanel
                w={w}
                evidenceLabel={s.issue ? 'Jira evidence' : 'the evidence'}
                busy={!!c.busy}
                onPropose={(decisions) => c.onPropose({ plan: { id: 'what-if', decisions } } as unknown as Eval)}
              />
            )}
          </details>
        </section>
      )}

      <div className="split">
        <section className="sheet recovery" aria-labelledby="rec-title">
          {sel ? <Recovery s={s} sel={sel} /> : <NoRecovery c={c} s={s} />}
        </section>
        <aside className="sheet review" aria-labelledby="review-title">
          <Review c={c} s={s} sel={sel} />
        </aside>
      </div>
    </>
  );
}

function NoRecovery({ c, s }: { c: Ctx; s: Story }) {
  return (
    <>
      <h2 id="rec-title" className="label">Recovery</h2>
      {s.resolution === 'ALL_RESOLVED' ? (
        <p className="body">The requested plan needs no recovery.</p>
      ) : (
        <p className="body">No verified plan resolves every affected exhibition. <span className="muted">{s.r.statement}</span></p>
      )}
      <button className="btn btn-quiet" onClick={() => c.setView('evidence')}>Inspect evidence</button>
    </>
  );
}

function ObjectCard({ id, s, e, note }: { id: string; s: Story; e: Eval; note?: string }) {
  const info = objectInfo(id, s.sc);
  const row = rowFor(e, id);
  const t = row ? totals(row) : null;
  return (
    <div className="object-card">
      <Artwork art={info.art} title={info.title} image={artImage(info.id)} size="lg" />
      <div className="object-meta">
        {note && <p className="object-note">{note}</p>}
        <h3 className="object-title">{info.title}</h3>
        <p className="object-sub">{info.medium} · fictional work · <span className="num">{info.id}</span></p>
        {t && t.allowance !== null && (
          <>
            {t.total !== null && (
              <div className="meter" aria-hidden="true">
                <span className="m-hist" style={{ width: `${(Math.min(t.histUpper ?? t.histLower, t.allowance) / t.allowance) * 100}%` }} />
                <span className="m-com" style={{ width: `${(Math.min(t.committed, Math.max(0, t.allowance - (t.histUpper ?? 0))) / t.allowance) * 100}%` }} />
                <span className="m-rev" style={{ width: `${(Math.min(t.proposed, Math.max(0, t.allowance - (t.histUpper ?? 0) - t.committed)) / t.allowance) * 100}%` }} />
              </div>
            )}
            <p className="object-figure">
              {t.total === null ? <>History incomplete · total cannot be determined</> : <><span className="num">{lxh(t.total)} / {lxh(t.allowance)}</span> lx·h</>}
              {t.headroom !== null && <><br /><span className="num">{lxh(t.headroom)}</span> lx·h remaining</>}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function Recovery({ s, sel }: { s: Story; sel: Eval }) {
  const strat = strategyOf(sel, s.sc);
  const swap = roleSwap(sel, s.asReq, s.fid);
  const t = planTerms(sel, s.ex?.id);
  const reqT = planTerms(s.asReq ?? sel, s.ex?.id);
  const keptAll = sel.durationChanges.length === 0;
  const lockedKept = sel.preservedCommitments.filter((x) => x.status === 'locked');
  const next = s.rank === 1 ? s.alts[1] : undefined;
  const after = swap?.after ?? [];
  const before = swap?.before ?? [];
  const arrowLabel =
    strat === 'substitution' ? `Substitute for the ${t.days}-day run`
    : strat === 'illumination' ? `${swap?.beforeLux ?? '?'} → ${swap?.afterLux ?? '?'} lx`
    : strat === 'duration' ? `${s.reqDays} → ${t.days} days`
    : strat === 'rotation' ? 'Rotate within the run'
    : 'Revised';
  const sameObject = after.length === 1 && before.length === 1 && after[0] === before[0];

  return (
    <>
      <div className="sheet-head">
        <h2 id="rec-title" className="label">{s.rank === 1 ? 'Recommended recovery' : `Selected recovery · rank ${s.rank} of ${s.alts.length}`} · {STRATEGY_LABEL[strat]}</h2>
      </div>
      <div className={`swap ${sameObject ? 'swap-single' : ''}`}>
        {before.map((id) => (
          <ObjectCard key={`b-${id}`} id={id} s={s} e={sel} note={sameObject ? undefined : after.includes(id) ? 'Shares the run' : 'Rests'} />
        ))}
        {!sameObject && (
          <div className="swap-arrow" aria-hidden="true">
            <svg viewBox="0 0 48 12" width="48" height="12"><path d="M0 6 H44 M38 1 L44 6 L38 11" stroke="currentColor" fill="none" strokeWidth="1.2" /></svg>
            <span>{arrowLabel}</span>
          </div>
        )}
        {sameObject && <p className="swap-change"><span className="num">{arrowLabel}</span></p>}
        {!sameObject && after.filter((id) => !before.includes(id) || after.length > 1).map((id) => <ObjectCard key={`a-${id}`} id={id} s={s} e={sel} note={after.length > 1 ? 'Rotation' : 'Takes its place'} />)}
      </div>
      <dl className="facts-inline">
        <div><dt>Duration</dt><dd>{keptAll ? `All ${t.days} requested days kept` : `${t.days} of ${s.reqDays} requested days`}</dd></div>
        <div><dt>Lighting</dt><dd><span className="num">{t.lux.join('/')}</span> lx × <span className="num">{t.hoursPerDay}</span> h/day{reqT.lux.join() !== t.lux.join() ? ` (requested ${reqT.lux.join('/')} lx)` : ''}</dd></div>
        <div><dt>Existing loan</dt><dd>{lockedKept.length ? lockedKept.map((x) => `${exhibitionName(x.exhibitionId, s.sc)} preserved`).join(', ') : 'None affected'}</dd></div>
      </dl>
      <p className="explain">{strategyHeadline(sel, s.sc)}.</p>
      {s.alts.length > 1 && (
        <details className="why">
          <summary>Why this plan ranks {s.rank === 1 ? 'first' : `${s.rank} of ${s.alts.length}`}</summary>
          <p>{rankReason(sel, next, s)}</p>
          <p className="fineprint">{RANKING_RULE}</p>
        </details>
      )}
    </>
  );
}

/**
 * Why the selected plan sits where it does, in plain words. The first plan is compared with the
 * next one; any other plan with the first. Criteria and figures are the engine's own rank key.
 */
function rankReason(sel: Eval, _next: Eval | undefined, s: Story): string {
  const rank = s.alts.indexOf(sel) + 1;
  const first = rank === 1;
  const other = first ? s.alts[1] : s.alts[0];
  if (!other || !sel.rank || !other.rank) return first ? 'It is the only plan that resolves every affected exhibition.' : '';
  const [hi, lo] = first ? [sel, other] : [other, sel];
  const hiR = hi.rank!;
  const loR = lo.rank!;
  const nm = (e: Eval) => STRATEGY_LABEL[strategyOf(e, s.sc)].toLowerCase();
  const lead = first ? `It ranks above the next plan (${nm(other)})` : `It ranks below the first plan (${nm(other)})`;
  if (hiR.durationShortfallDays !== loR.durationShortfallDays)
    return `${lead} because the solver first prefers keeping the requested run: ${hiR.durationShortfallDays} versus ${loR.durationShortfallDays} days given up.`;
  if (hiR.changes !== loR.changes)
    return `${lead} because, with the same run kept, the solver prefers fewer changed decisions: ${hiR.changes} versus ${loR.changes}.`;
  if (hiR.minHeadroomLuxHours !== loR.minHeadroomLuxHours) {
    const name = (e: Eval) => { const t = tightestWork(e); return t ? objectTitle(t.id, s.sc) : 'its tightest work'; };
    const same = `${hiR.durationShortfallDays === 0 ? 'keep the full run' : `give up ${hiR.durationShortfallDays} days`} with ${hiR.changes} change${hiR.changes === 1 ? '' : 's'}`;
    const resting = s.fid && !objectsOf(sel).includes(s.fid) && rowFor(sel, s.fid) ? ` ${objectTitle(s.fid, s.sc)} is not on display in this plan, so it does not set this figure; it ends at ${lxh(totals(rowFor(sel, s.fid)!).total ?? 0)} lx·h.` : '';
    return `${lead}. Both ${same}, so the tie is broken by the allowance left on the tightest work each plan puts on display: ${name(sel)} keeps ${lxh(sel.rank.minHeadroomLuxHours)} lx·h here, against ${name(other)} with ${lxh(other.rank.minHeadroomLuxHours)} lx·h under the ${first ? 'next' : 'first'} plan.${resting}`;
  }
  if (hiR.totalProposedLuxHours !== loR.totalProposedLuxHours)
    return `${lead} because it ${first ? 'adds less' : 'adds more'} new exposure: ${lxh(sel.rank.totalProposedLuxHours)} versus ${lxh(other.rank.totalProposedLuxHours)} lx·h.`;
  return first ? whyFirst(sel, other) : `${lead}; the two tie on every criterion and are ordered by plan identifier.`;
}

const PROPOSAL_LABEL: Record<Loaded['state'], string> = {
  CURRENT: 'Proposed for review · evidence unchanged',
  STALE: 'Stale · evidence changed since it was proposed',
  FAILED: 'Fails re-verification',
  UNVERIFIABLE: 'Cannot be re-verified',
  RESTRICTED: 'Hidden · you cannot view its Jira work item',
  UNAVAILABLE: 'Cannot be checked · Jira unavailable, try again',
};

function Review({ c, s, sel, actions = 'full' }: { c: Ctx; s: Story; sel: Eval | null; actions?: 'full' | 'compare' }) {
  const p = c.proposal;
  const selRow = rowFor(sel, s.fid);
  const selT = selRow ? totals(selRow) : null;
  const swap = sel ? roleSwap(sel, s.asReq, s.fid) : null;
  const subs = (swap?.after ?? []).filter((id) => id !== s.fid);
  const t = sel ? planTerms(sel, s.ex?.id) : null;
  const confirmed = sel ? independentlyConfirmed(c.an, sel.plan.id) : false;
  const isThisProposed = p && sel && p.record.planId === sel.plan.id && p.state === 'CURRENT';
  const canPropose = !!sel && !!c.an.evidence;

  const fT = (x: ReturnType<typeof totals> | null) => (x?.total === null || !x ? 'unknown' : lxh(x.total));

  return (
    <>
      <h2 id="review-title" className="label">Conservation review</h2>
      <ul className="status">
        {s.resolution === 'REJECTED' && <li className="st-excess">Requested plan exceeds allowance</li>}
        {s.resolution === 'INDETERMINATE' && <li className="st-unknown">Insufficient evidence</li>}
        {sel && <li className="st-ok">Selected recovery within configured allowance</li>}
        {isThisProposed && <li className="st-proposed">Proposed for review</li>}
        <li className="st-neutral">Human approval required</li>
      </ul>
      <div className="review-actions">
        <button className="btn btn-primary btn-block" disabled={!!c.busy || !canPropose} onClick={() => sel && c.onPropose(sel)}>Propose for review</button>
        <div className="secondary-actions">
          {actions === 'full' && <button className="btn-link" onClick={() => c.setView('compare')}>Compare plans</button>}
          <button className="btn-link" onClick={() => c.setView('evidence')}>Inspect evidence</button>
          {sel && <button className="btn-link" onClick={() => c.setView('record')}>Decision record</button>}
          {p && <button className="btn-link" disabled={!!c.busy} onClick={c.onRecheck}>Re-check proposal</button>}
        </div>
      </div>
      {sel && t && (
        <dl className="ledger-list">
          <div><dt>Recovery</dt><dd>{STRATEGY_LABEL[strategyOf(sel, s.sc)]} · rank <span className="num">{s.rank}</span> of <span className="num">{s.alts.length}</span></dd></div>
          <div><dt>Run</dt><dd><span className="num">{t.days}</span> days{sel.durationChanges.length ? <> of <span className="num">{s.reqDays}</span></> : ''} · <span className="num">{t.lux.join('/')}</span> lx × <span className="num">{t.hoursPerDay}</span> h</dd></div>
          {s.focus && s.reqT && selT && (
            <div><dt>{s.focus.title}</dt><dd><span className="num">{fT(s.reqT)} → {fT(selT)}</span> lx·h</dd></div>
          )}
          {subs.map((id) => {
            const r = rowFor(sel, id);
            const x = r ? totals(r) : null;
            return x && <div key={id}><dt>{objectTitle(id, s.sc)}</dt><dd><span className="num">{fT(x)} / {lxh(x.allowance)}</span> lx·h</dd></div>;
          })}
          <div><dt>Preserved</dt><dd>{sel.preservedCommitments.map((x) => `${exhibitionName(x.exhibitionId, s.sc)} (${x.status})`).join(', ') || 'No other commitments'}</dd></div>
          <div><dt>Evidence</dt><dd>{s.issue ? `${s.issue.key} · due ${longDate(s.issue.dueDate)}` : 'Synthetic request'} · {confirmed ? 'independently confirmed' : 'independent check disagrees'}</dd></div>
          <div><dt>Proposal</dt><dd>{p ? PROPOSAL_LABEL[p.state] : 'Not yet proposed'}</dd></div>
        </dl>
      )}
      {p && p.state !== 'CURRENT' && (
        <div className="proposal-note">
          {p.changes.length > 0 && <ul>{p.changes.map((x, i) => <li key={i}>{x}</li>)}</ul>}
          {p.state === 'STALE' && <p className="fineprint">The saved proposal must be re-verified: refresh the analysis and propose again on current evidence.</p>}
        </div>
      )}
      <p className="fineprint">Proposing records a server-verified plan in AFTERLIGHT. It creates no Jira ticket and is not an approval.</p>
    </>
  );
}

/** How the search numbers relate, derived from the solver result (never hardcoded). */
function SearchCounts({ s }: { s: Story }) {
  const r = s.r;
  const resolving = r.counts.allResolved + r.counts.changeOnly;
  const shown = s.alts.length;
  const ic = r.independentCheck;
  const checkedIsShownPlusRequested = ic.checked === shown + (s.asReq ? 1 : 0);
  return (
    <dl className="ledger-list counts">
      <div><dt><span className="num">{lxh(r.searchSpaceSize)}</span> candidates searched</dt><dd>Every combination of run length, lighting and object assignment the scenario allows for {s.exName}. {r.complete ? 'All were examined (groups that already break a rule are counted without being expanded).' : <span className="text-excess">The search stopped early ({r.stoppedBy}); better plans may exist.</span>}</dd></div>
      <div><dt><span className="num">{lxh(resolving)}</span> feasible</dt><dd>Satisfy every configured allowance and rule. The rest: <span className="num">{lxh(r.counts.indeterminate)}</span> cannot be judged because evidence is incomplete, <span className="num">{lxh(r.counts.rejected)}</span> break an allowance or rule.</dd></div>
      <div><dt><span className="num">{shown}</span> returned</dt><dd>{shown === resolving ? 'All feasible plans, in ranking order.' : <>The {shown} best-ranked feasible plans (the solver returns at most {shown}); the other <span className="num">{lxh(resolving - shown)}</span> are feasible but rank lower.</>}</dd></div>
      <div><dt><span className="num">{ic.agreed}</span> of <span className="num">{ic.checked}</span> independently verified</dt><dd>{checkedIsShownPlusRequested ? `The ${shown} returned plans plus the requested plan, recomputed by a separate reference verifier: ` : 'Recomputed by a separate reference verifier: '}<span className="num">{ic.agreed}</span> agree{ic.disagreements.length ? `, ${ic.disagreements.length} disagree` : ''}.</dd></div>
    </dl>
  );
}

// ---------------------------------------------------------------- conservation decision record (print-friendly)

/**
 * A printable record of the selected recovery. Every figure is read from the engine result the
 * server returned. Jira details come ONLY from this session's live read as the viewer (never from
 * cached proposal metadata), so a viewer who cannot read the work item sees no key, title or date.
 * What-if results are never included: they are hypothetical.
 */
/** Embeds each loaded <img> of the record as a JPEG data: URI (at most 640 px wide), keyed by its src attribute. */
async function embeddedImages(node: HTMLElement): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const img of Array.from(node.querySelectorAll('img'))) {
    const src = img.getAttribute('src');
    if (!src || out.has(src)) continue;
    try {
      await img.decode();
      const w = Math.min(640, img.naturalWidth);
      const h = Math.round((img.naturalHeight * w) / img.naturalWidth);
      if (!w || !h) continue;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      if (!g) continue;
      g.drawImage(img, 0, 0, w, h);
      out.set(src, canvas.toDataURL('image/jpeg', 0.88));
    } catch {
      /* not embeddable: the export keeps the alt text instead */
    }
  }
  return out;
}

/**
 * Saves exactly what the record shows (its rendered markup only, so the same redaction applies)
 * as one self-contained HTML file: artwork embedded as a data: URI, no web-font or other file
 * references. Uses the iframe's download permission; nothing leaves the browser.
 */
async function downloadRecord(node: HTMLElement | null, generated: Date): Promise<string> {
  if (!node) return 'The record is not ready yet.';
  let css = '';
  for (const sheet of Array.from(document.styleSheets)) {
    try { css += Array.from(sheet.cssRules).map((r) => r.cssText).join('\n'); } catch { /* cross-origin sheet: skip */ }
  }
  const title = node.querySelector('#record-title')?.textContent?.trim() || 'AFTERLIGHT decision record';
  const rec = buildStandaloneRecord({ title, markup: node.outerHTML, css, images: await embeddedImages(node) });
  const leftover = externalReferences(rec.html);
  if (leftover.length > 0) return `The record could not be made self-contained (${leftover.length} external reference${leftover.length === 1 ? '' : 's'}), so it was not saved.`;
  const stamp = generated.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const url = URL.createObjectURL(new Blob([rec.html], { type: 'text/html' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `afterlight-decision-record-${stamp}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return `Saved ${a.download}: a self-contained copy of this record${rec.missingImages ? ' (the artwork image could not be embedded; its description is included)' : ''}.`;
}

export function DecisionRecordView({ c }: { c: Ctx }) {
  const s = useStory(c);
  const sel = s.selected;
  const p = c.proposal;
  const [generated] = useState(() => new Date());
  const recordRef = useRef<HTMLElement>(null);
  const [saved, setSaved] = useState<string | null>(null);
  if (!sel || !s.focus) {
    return (
      <section className="sheet record">
        <p className="body">There is no selected recovery to record.</p>
        <button className="btn" onClick={() => c.setView('workspace')}>Back to the workspace</button>
      </section>
    );
  }
  const strategy = STRATEGY_LABEL[strategyOf(sel, s.sc)];
  const facts = optionFacts(sel, strategyOf(sel, s.sc), s.asReq, s.sc, s.fid);
  const terms = s.asReq ? planTerms(s.asReq, s.ex?.id) : null;
  const selTerms = planTerms(sel, s.ex?.id);
  const reqRow = s.reqRow;
  const selRow = rowFor(sel, s.fid);
  const swap = roleSwap(sel, s.asReq, s.fid);
  const others = curatedStrategies(s.alts, s.sc).filter((x) => x.alt !== sel);
  const confirmed = independentlyConfirmed(c.an, sel.plan.id);
  const ic = s.r.independentCheck;
  const isSaved = !!p && p.state === 'CURRENT' && p.record.planId === sel.plan.id;
  const redacted = !!p && (p.state === 'RESTRICTED' || p.state === 'UNAVAILABLE');
  const savedEvidence = p && !redacted ? (p.record.evidence as { decisionDigest?: string } | null)?.decisionDigest ?? null : null;
  const kind = isSaved
    ? 'Saved proposal · re-verified against current evidence'
    : p
      ? 'Analysis record · not the saved proposal (see proposal status)'
      : 'Analysis record · not proposed for review';
  const row = (label: string, r: solver.ObjectExposure | null) => {
    if (!r) return null;
    const t = totals(r);
    return (
      <tr>
        <th scope="row">{label}</th>
        <td className="num">{t.histUpper === null ? `≥ ${lxh(t.histLower)} (incomplete)` : lxh(t.histUpper)}</td>
        <td className="num">{lxh(t.committed)}</td>
        <td className="num">{lxh(t.proposed)}</td>
        <td className="num">{t.total === null ? 'unknown' : lxh(t.total)}</td>
        <td className="num">{lxh(t.allowance)}</td>
        <td className={`num ${t.headroom !== null && t.headroom < 0 ? 'text-excess' : ''}`}>{t.headroom === null ? 'cannot be determined' : t.headroom < 0 ? `${lxh(-t.headroom)} over` : `${lxh(t.headroom)} left`}</td>
      </tr>
    );
  };

  return (
    <>
    <div className="record-actions no-print">
      <button className="btn btn-quiet" onClick={() => c.setView('workspace')}>Back to the workspace</button>
      <span className="record-actions-end">
        <button className="btn btn-quiet" onClick={() => { void downloadRecord(recordRef.current, generated).then(setSaved); }}>Download record (HTML)</button>
        <button className="btn btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
      </span>
      <p className="fineprint record-status" role="status">{saved ?? ''}</p>
    </div>
    <article ref={recordRef} className="sheet record" aria-labelledby="record-title">

      <header className="record-head">
        <p className="crumb">AFTERLIGHT · Conservation decision record</p>
        <h1 id="record-title" className="headline">{s.exName}: {strategy.toLowerCase()} for {s.focus.title}</h1>
        <p className="record-kind">{kind}</p>
        <p className="fineprint">Generated <span className="num">{generated.toISOString().replace('T', ' ').slice(0, 19)} UTC</span> · AFTERLIGHT synthetic demonstration records</p>
      </header>

      <section className="record-sec record-artwork">
        <Artwork art={s.focus.art} title={s.focus.title} image={artImage(s.focus.id)} size="sm" />
        <dl className="record-dl">
          <div><dt>Artwork</dt><dd>{s.focus.title} · {s.focus.medium} · fictional work · <span className="num">{s.focus.id}</span></dd></div>
          <div><dt>Exhibition</dt><dd>{s.exName} · <span className="num">{s.ex?.id}</span> · opens {longDate(s.ex?.start ?? null)}</dd></div>
          <div><dt>Evidence source</dt><dd>{s.issue ? <>Jira <span className="num">{s.issue.key}</span>, due {longDate(s.issue.dueDate)}, read live as the viewer</> : s.sc.changeRequest ? 'Synthetic demonstration change request (no Jira work item)' : 'No change request'}</dd></div>
          <div><dt>Original request</dt><dd><span className="num">{s.reqDays}</span> days{terms ? <> · <span className="num">{terms.lux.join('/')}</span> lx × <span className="num">{terms.hoursPerDay}</span> h/day</> : ''} · {s.resolution === 'REJECTED' ? 'exceeds a configured allowance or rule' : s.resolution === 'INDETERMINATE' ? 'cannot be decided (incomplete evidence)' : 'within configured allowances'}</dd></div>
        </dl>
      </section>

      <section className="record-sec">
        <h2 className="label">Exposure calculation · {s.focus.title} · lux-hours</h2>
        <table className="record-table">
          <thead><tr><th scope="col">Plan</th><th scope="col">Historical</th><th scope="col">Kept commitments</th><th scope="col">This plan</th><th scope="col">Total</th><th scope="col">Allowance</th><th scope="col">Remaining</th></tr></thead>
          <tbody>
            {row('As requested', reqRow)}
            {row(`Selected: ${strategy}`, selRow)}
          </tbody>
        </table>
      </section>

      <section className="record-sec">
        <h2 className="label">Selected recovery · rank {s.rank} of {s.alts.length}</h2>
        <p className="body">{strategyHeadline(sel, s.sc)}.</p>
        <dl className="record-dl">
          <div><dt>Run</dt><dd><span className="num">{selTerms.days}</span> days · <span className="num">{selTerms.lux.join('/')}</span> lx × <span className="num">{selTerms.hoursPerDay}</span> h/day</dd></div>
          <div><dt>Keeps</dt><dd>{facts.keeps}</dd></div>
          <div><dt>Costs</dt><dd>{facts.costs}</dd></div>
          {(swap?.after ?? []).filter((id) => id !== s.fid).map((id) => {
            const r = rowFor(sel, id);
            const t = r ? totals(r) : null;
            return t && <div key={id}><dt>{objectTitle(id, s.sc)}</dt><dd><span className="num">{t.total === null ? 'unknown' : lxh(t.total)} / {lxh(t.allowance)}</span> lx·h</dd></div>;
          })}
        </dl>
      </section>

      {others.length > 0 && (
        <section className="record-sec">
          <h2 className="label">Alternatives considered</h2>
          <table className="record-table">
            <thead><tr><th scope="col">Rank</th><th scope="col">Strategy</th><th scope="col">Keeps</th><th scope="col">Costs</th></tr></thead>
            <tbody>
              {others.map((o) => {
                const f = optionFacts(o.alt, o.strategy, s.asReq, s.sc, s.fid);
                return <tr key={o.alt.plan.id}><td className="num">{o.rank}</td><td>{STRATEGY_LABEL[o.strategy]}</td><td>{f.keeps}</td><td>{f.costs}</td></tr>;
              })}
            </tbody>
          </table>
        </section>
      )}

      <section className="record-sec">
        <h2 className="label">Preserved commitments</h2>
        <ul className="record-list">
          {sel.preservedCommitments.length === 0 ? <li>None</li> : sel.preservedCommitments.map((x) => (
            <li key={x.reservationId}>{exhibitionName(x.exhibitionId, s.sc)} · {objectTitle(x.objectId, s.sc)} · {x.status}</li>
          ))}
        </ul>
      </section>

      <section className="record-sec">
        <h2 className="label">Verification and evidence</h2>
        <dl className="record-dl">
          <div><dt>Independent check</dt><dd>{confirmed ? 'This plan agrees with the independent reference verifier' : 'The independent reference verifier disagrees'} · <span className="num">{ic.agreed}</span> of <span className="num">{ic.checked}</span> plans agreed</dd></div>
          <div><dt>Search</dt><dd><span className="num">{lxh(s.r.searchSpaceSize)}</span> candidates · {s.r.complete ? 'complete' : 'stopped early; better plans may exist'}</dd></div>
          <div><dt>Evidence fingerprint</dt><dd><span className="num">{c.an.evidence ? c.an.evidence.decisionDigest : 'none'}</span> · workspace revision <span className="num">{c.ws.revision}</span></dd></div>
          <div><dt>Proposal status</dt><dd>{!p ? 'Not proposed' : redacted ? 'A saved proposal exists; its details are withheld because its Jira work item cannot be read by the viewer.' : <>{PROPOSAL_LABEL[p.state]}{p.record.proposedAt ? <> · proposed <span className="num">{String(p.record.proposedAt).slice(0, 10)}</span></> : ''}{savedEvidence ? <> · saved fingerprint <span className="num">{savedEvidence}</span></> : ''}</>}</dd></div>
          {p && !redacted && p.changes.length > 0 && <div><dt>Changes since proposal</dt><dd>{p.changes.join(' ')}</dd></div>}
        </dl>
      </section>

      <section className="record-sec record-review">
        <h2 className="label">Human review required</h2>
        <p className="body">AFTERLIGHT checks plans against configured lux-hour allowances and rules. It does not predict physical damage, certify conservation safety, or approve anything. A conservator must review and decide outside AFTERLIGHT.</p>
        <div className="record-sign">
          <div><span>Reviewed by</span></div>
          <div><span>Decision</span></div>
          <div><span>Date</span></div>
        </div>
      </section>
    </article>
    </>
  );
}

// ---------------------------------------------------------------- Screen B — compare recovery plans

const factsFor = (alt: Eval, strat: Strategy, s: Story) => optionFacts(alt, strat, s.asReq, s.sc, s.fid);

function Margin({ alt, s }: { alt: Eval; s: Story }) {
  const tw = tightestWork(alt);
  const thin = alt.rank && alt.rank.minHeadroomLuxHours < 0.05 * (s.reqT?.allowance ?? Infinity);
  if (!alt.rank) return null;
  return (
    <>
      {tw ? objectTitle(tw.id, s.sc) : 'Tightest work'}: <span className="num">{lxh(alt.rank.minHeadroomLuxHours)}</span> lx·h left{thin ? <span className="thin"> · thin</span> : null}
    </>
  );
}

function CompareView({ c }: { c: Ctx }) {
  const s = useStory(c);
  const picks = useMemo(() => curatedStrategies(s.alts, s.sc), [s.alts, s.sc]);
  const sel = s.selected;
  const allPreserveLocked = picks.length > 0 && s.lockedMain !== null && picks.every((p) => p.alt.preservedCommitments.some((x) => x.reservationId === s.lockedMain!.reservationId));
  const peak = Math.max(...picks.flatMap((p) => p.alt.exposure.filter((x) => objectsOf(p.alt).includes(x.objectId) || x.objectId === s.fid).map((x) => totals(x).total ?? 0)), s.reqT?.allowance ?? 0);

  return (
    <>
      <Header
        story={s}
        crumb="Compare recovery plans"
        title={`Compare recovery plans${s.focus ? ` for ${s.focus.title}` : ''}`}
        sub={
          picks.length === 0
            ? `No verified plan resolves every affected exhibition. ${s.r.statement}`
            : `${picks.length} distinct ${picks.length === 1 ? 'strategy' : 'strategies'} from ${s.alts.length} returned plans${s.reqT && s.reqT.excess > 0 ? ` resolve the ${lxh(s.reqT.excess)} lx·h excess` : ''}${allPreserveLocked && s.lockedName ? ` and keep the ${s.lockedMain!.status} ${s.lockedName}` : ''}.${s.r.complete ? '' : ' The search was incomplete, so better plans may exist.'}`
        }
      />
      <div className="split split-compare">
        <section className="sheet plan-list" aria-label="Recovery strategies">
          <div className="sheet-head">
            <h2 className="label">Recovery strategies</h2>
            <p className="scope">Best-ranked plan of each kind · bars share one scale · dashed line = allowance</p>
          </div>
          <div role="radiogroup" aria-label="Select a recovery plan">
            {picks.map(({ alt, rank, strategy }) => {
              const swap = roleSwap(alt, s.asReq, s.fid);
              const isSel = sel?.plan.id === alt.plan.id;
              const focusRow = rowFor(alt, s.fid);
              const subRows = (swap?.after ?? []).filter((id) => id !== s.fid).map((id) => rowFor(alt, id)).filter((x): x is solver.ObjectExposure => !!x);
              const tracks: Track[] = [
                ...(focusRow ? [{ label: s.focus?.title ?? s.fid!, row: focusRow, mode: 'revised' as const, committedLabel: s.lockedName ?? undefined }] : []),
                ...subRows.map((r) => ({ label: objectTitle(r.objectId, s.sc), row: r, mode: 'revised' as const })),
              ];
              const f = factsFor(alt, strategy, s);
              return (
                <div key={alt.plan.id} role="radio" tabIndex={0} aria-checked={isSel} className={`plan-option ${isSel ? 'is-selected' : ''}`}
                  onClick={() => c.setSelectedId(alt.plan.id)}
                  onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); c.setSelectedId(alt.plan.id); } }}>
                  <span className="plan-top">
                    <span className="radio" aria-hidden="true" />
                    <span className="plan-name">{STRATEGY_LABEL[strategy]}</span>
                    <span className="plan-rank">{isSel ? <strong>Selected · </strong> : null}{rank === 1 ? 'Recommended · ' : ''}rank <span className="num">{rank}</span> of <span className="num">{s.alts.length}</span></span>
                  </span>
                  <span className="plan-headline">{strategyHeadline(alt, s.sc)}</span>
                  <span className="plan-facts">
                    <span><em>Keeps</em>{f.keeps}</span>
                    <span><em>Costs</em>{f.costs}</span>
                    <span><em>Tightest margin</em><Margin alt={alt} s={s} /></span>
                  </span>
                  <ExposureLedger tracks={tracks} compact scaleMax={peak} />
                </div>
              );
            })}
          </div>
          <details className="disclosure-block">
            <summary>All {s.alts.length} returned plans in solver order</summary>
            <p className="fineprint">{RANKING_RULE}</p>
            <table className="data">
              <thead><tr><th>Rank</th><th>Plan</th><th>Days given up</th><th>Changes</th><th>Tightest work · lx·h left</th></tr></thead>
              <tbody>
                {s.alts.map((a, i) => (
                  <tr key={a.plan.id} className={a.plan.id === sel?.plan.id ? 'is-selected' : ''}>
                    <td className="num">{i + 1}</td>
                    <td><button className="btn-link" onClick={() => c.setSelectedId(a.plan.id)}>{strategyHeadline(a, s.sc)}</button></td>
                    <td className="num">{a.rank!.durationShortfallDays}</td><td className="num">{a.rank!.changes}</td><td>{(() => { const tw = tightestWork(a); return tw ? <>{objectTitle(tw.id, s.sc)} · </> : null; })()}<span className="num">{lxh(a.rank!.minHeadroomLuxHours)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <details className="disclosure-block">
            <summary>How these plans were found</summary>
            <SearchCounts s={s} />
          </details>
          {s.r.rejectedSamples.length > 0 && (
            <details className="disclosure-block">
              <summary>Why other options were rejected ({lxh(s.r.counts.rejected)} candidates)</summary>
              <ul className="rejections">
                {s.r.rejectedSamples.slice(0, 6).map((x) => (
                  <li key={x.partialPlanId}>{x.explanation.join(' ')} <span className="muted">({x.candidatesCovered} candidate{x.candidatesCovered === 1 ? '' : 's'})</span></li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <aside className="sheet review" id="compare-review" aria-labelledby="review-title">
          <Review c={c} s={s} sel={sel} actions="compare" />
        </aside>
      </div>
      {sel && (
        <div className="selection-bar">
          <span>Selected: <strong>{STRATEGY_LABEL[strategyOf(sel, s.sc)]}</strong> · rank <span className="num">{s.rank}</span></span>
          <a className="btn-link" href="#compare-review">Review and propose</a>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Screen C — evidence

function recordLxh(h: solver.ScenarioFile['historicalExposure'][number]): number | null {
  const x = h as { luxHours?: number; lux?: number; hoursPerDay?: number; days?: number };
  if (typeof x.luxHours === 'number') return x.luxHours;
  if (typeof x.lux === 'number' && typeof x.hoursPerDay === 'number' && typeof x.days === 'number') return x.lux * x.hoursPerDay * x.days;
  return null;
}

function EvidenceView({ c, step, setNotice, refreshAll }: {
  c: Ctx; step: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>; setNotice: (n: Notice) => void; refreshAll: () => Promise<void>;
}) {
  const s = useStory(c);
  const { an, ws, be, busy } = c;
  const r = s.r;
  const sc = s.sc;
  const [text, setText] = useState(() => JSON.stringify(ws.scenario, null, 2));
  const policy = sc.policies.find((p) => p.id === sc.objects.find((o) => o.id === s.fid)?.policyId) ?? null;
  const hist = sc.historicalExposure.filter((h) => h.objectId === s.fid);
  const keptRes = s.locked.map((x) => sc.reservations.find((y) => y.id === x.reservationId)).filter((x): x is NonNullable<typeof x> => !!x);
  const terms = s.asReq ? planTerms(s.asReq, s.ex?.id) : null;
  const period = an.accountingPeriod;

  return (
    <>
      <Header story={s} crumb="Evidence" title={`Evidence${s.focus ? ` for ${s.focus.title}` : ''}`} sub="Every figure in AFTERLIGHT is computed from these records by the deterministic engine and re-checked by an independent verifier.">
        <JiraStrip c={c} />
      </Header>

      <details className="disclosure-block method">
        <summary>How exposure is calculated</summary>
        <p>
          Exposure is calculated from illumination and recorded display hours. AFTERLIGHT compares cumulative exposure against
          configured collection allowances and applicable loan conditions. Lux-hours support planning but cannot capture every
          factor affecting material deterioration. The demonstration uses synthetic records and policy values. Conservation
          decisions require qualified human review.
        </p>
        <dl className="ledger-list">
          <div><dt>One display period</dt><dd>illumination (lux) × hours per day × days = lux-hours (lx·h)</dd></div>
          <div><dt>Total for an artwork</dt><dd>recorded history + kept commitments (approved reservations, locked loans) + the planned run</dd></div>
          <div><dt>Within the allowance</dt><dd>when the total is at most the allowance; exactly equal counts as within</dd></div>
          <div><dt>Incomplete history</dt><dd>never treated as zero: the result is reported as undecided</dd></div>
          <div><dt>Arithmetic</dt><dd>exact, in whole micro-lux-hours; limits are rounded down, never up</dd></div>
        </dl>
      </details>

      <div className="evidence-grid">
        <section className="sheet">
          <h2 className="label">Change request</h2>
          <dl className="ledger-list">
            <div><dt>Source</dt><dd>{s.issue ? <>Jira <button className="jira-key" onClick={() => be.openIssue(s.issue!.key)}>{s.issue.key}</button> · {s.issue.issueType} · {s.issue.status}</> : sc.changeRequest ? 'Synthetic change request' : 'None'}</dd></div>
            <div><dt>Due date</dt><dd className="num">{s.issue ? (s.issue.dueDate ?? 'not set') : '—'}</dd></div>
            <div><dt>Mapping</dt><dd>{an.mapping}</dd></div>
            {s.ex && <div><dt>Exhibition</dt><dd>{s.exName} <span className="num muted">({s.ex.id}, revision {s.ex.revision})</span> · from {longDate(s.ex.start)}{s.reqDays ? ` to ${longDate(addDays(s.ex.start, s.reqDays - 1))}` : ''}</dd></div>}
          </dl>
        </section>

        <section className="sheet">
          <h2 className="label">Allowance</h2>
          <dl className="ledger-list">
            <div><dt>Accounting period</dt><dd>{period ? <><span className="num">{period.start} – {period.endInclusive}</span> <span className="muted num">({period.id})</span></> : '—'}</dd></div>
            <div><dt>Policy</dt><dd>{policy?.label ?? '—'}</dd></div>
            <div><dt>Allowance</dt><dd><span className="num">{lxh(policy?.allowanceLuxHours)}</span> lx·h per object for the period</dd></div>
            {policy?.minLux !== undefined && <div><dt>Permitted lighting</dt><dd><span className="num">{policy.minLux}–{policy.maxLux}</span> lx</dd></div>}
          </dl>
        </section>

        {s.focus && s.reqRow && s.reqT && (
          <section className="sheet span-2">
            <h2 className="label">Calculation for {s.focus.title} <span className="num muted">({s.focus.id})</span>, as requested</h2>
            <table className="calc">
              <tbody>
                {hist.map((h) => (
                  <tr key={h.id}><th scope="row">Historical · {h.quality}</th><td className="muted"><span className="num">{h.id}</span> from {longDate(h.start)}</td><td className="num">{recordLxh(h) === null ? 'unknown' : lxh(recordLxh(h))}</td></tr>
                ))}
                {keptRes.map((x) => (
                  <tr key={x.id}><th scope="row">Kept commitment · {x.status}</th><td className="muted">{exhibitionName(x.exhibitionId, sc)} · <span className="num">{x.lux} lx × {x.hoursPerDay} h × {x.days} d</span></td><td className="num">{lxh(x.lux * x.hoursPerDay * x.days)}</td></tr>
                ))}
                {terms && (
                  <tr><th scope="row">Requested</th><td className="muted">{s.exName} · <span className="num">{terms.lux.join('/')} lx × {terms.hoursPerDay} h × {terms.days} d</span></td><td className="num">{lxh(s.reqT.proposed)}</td></tr>
                )}
                <tr className="calc-total"><th scope="row">Total</th><td className="muted">against an allowance of <span className="num">{lxh(s.reqT.allowance)}</span></td><td className="num">{s.reqT.total === null ? 'unknown' : lxh(s.reqT.total)}</td></tr>
                <tr className={s.reqT.excess > 0 ? 'calc-excess' : 'calc-ok'}>
                  <th scope="row">{s.reqT.excess > 0 ? 'Excess' : s.reqT.headroom === null ? 'Remaining' : 'Remaining'}</th>
                  <td className="muted">{s.reqT.headroom === null ? 'cannot be determined: history incomplete, not assumed zero' : 'conservative (upper history bound)'}</td>
                  <td className="num">{s.reqT.headroom === null ? '—' : s.reqT.excess > 0 ? lxh(s.reqT.excess) : lxh(s.reqT.headroom)}</td>
                </tr>
              </tbody>
            </table>
            <p className="fineprint">Figures are for this object only, over the whole accounting period. The exhibition’s other objects have their own allowances.</p>
          </section>
        )}

        <section className="sheet">
          <h2 className="label">Verification</h2>
          <SearchCounts s={s} />
          <dl className="ledger-list">
            <div><dt>Effort</dt><dd><span className="num">{lxh(r.nodesVisited)}</span> nodes · <span className="num">{r.elapsedMs.toFixed(1)}</span> ms on the server</dd></div>
          </dl>
        </section>

        <section className="sheet">
          <h2 className="label">Source</h2>
          <dl className="ledger-list">
            <div><dt>Workspace</dt><dd>Revision <span className="num">{an.workspace.revision}</span> · {an.workspace.source}</dd></div>
            <div><dt>Evidence digest</dt><dd className="num digest">{an.evidence?.decisionDigest ?? 'none (evidence unavailable)'}</dd></div>
            <div><dt>Analysed</dt><dd>{time(an.analyzedAt)}</dd></div>
          </dl>
        </section>

        <section className="sheet span-2">
          <h2 className="label">Limitations</h2>
          <ul className="limits">
            <li>Allowances are configured budgets, not damage predictions; AFTERLIGHT certifies nothing.</li>
            <li>Missing or uncertain history is never treated as zero; affected plans are marked as insufficient evidence.</li>
            <li>AFTERLIGHT does not monitor Jira. After changing a due date, choose Refresh.</li>
            <li>A proposal records the evidence it relied on; any decision-relevant change makes it stale.</li>
            <li>All collection records, names and illustrations are synthetic demonstration material.</li>
          </ul>
        </section>
      </div>

      <details className="disclosure-block sheet">
        <summary>Objects and commitments ({sc.objects.length} objects, {sc.reservations.length} reservations)</summary>
        <table className="data">
          <thead><tr><th>Object</th><th>Record</th><th>History</th></tr></thead>
          <tbody>
            {sc.objects.map((o) => {
              const recs = sc.historicalExposure.filter((h) => h.objectId === o.id);
              return <tr key={o.id}><td>{objectTitle(o.id, sc)}</td><td className="num">{o.id}</td><td>{o.exposureHistoryComplete ? 'Complete' : 'Incomplete'} · {recs.length} record{recs.length === 1 ? '' : 's'}</td></tr>;
            })}
          </tbody>
        </table>
        <table className="data">
          <thead><tr><th>Reservation</th><th>Status</th><th>Object</th><th>Exhibition</th><th>Window</th><th>Light</th></tr></thead>
          <tbody>
            {sc.reservations.map((x) => (
              <tr key={x.id} className={r.asRequested?.replacedReservationIds.includes(x.id) ? 'muted' : ''}>
                <td className="num">{x.id}</td><td>{x.status}</td><td>{objectTitle(x.objectId, sc)}</td><td>{exhibitionName(x.exhibitionId, sc)}</td>
                <td className="num">{x.start} · {x.days} d</td><td className="num">{x.lux} lx · {x.hoursPerDay} h</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="fineprint">Greyed reservations belong to the editable exhibition and are replaced by each plan (never double counted).</p>
      </details>

      <details className="disclosure-block sheet">
        <summary>{ws.canManage ? 'Edit' : 'View'} the synthetic scenario (JSON)</summary>
        <p className="fineprint">{ws.canManage ? 'The server validates changes and stores a new workspace revision; saved proposals become stale. Data must stay marked synthetic.' : ws.manageRule}</p>
        <textarea className="json" spellCheck={false} value={text} readOnly={!ws.canManage} onChange={(e) => setText(e.target.value)} aria-label="Scenario JSON" />
        {ws.canManage && <div className="row-actions">
          <button className="btn btn-primary" disabled={!!busy} onClick={() => step('Applying scenario', async () => {
            let parsed: unknown;
            try { parsed = JSON.parse(text); } catch { return setNotice({ tone: 'warn', text: 'The text is not valid JSON.' }); }
            const res = await be.updateScenario(parsed, ws.revision);
            if (isServerError(res)) return setNotice({ tone: 'warn', text: res.message });
            if (!res.ok) return setNotice({ tone: 'warn', text: res.message, details: 'issues' in res ? res.issues?.map((i) => `${i.code} ${i.path}: ${i.message}`) : [] });
            setNotice({ tone: 'info', text: `Scenario stored as workspace revision ${res.revision}.` });
            await refreshAll();
          })}>Apply changes</button>
          <button className="btn btn-quiet" disabled={!!busy} onClick={() => step('Resetting scenario', async () => {
            const res = await be.resetScenario(ws.revision);
            if (isServerError(res) || !res.ok) return setNotice({ tone: 'warn', text: res.message });
            setNotice({ tone: 'info', text: `Synthetic fixture restored as workspace revision ${res.revision}.` });
            await refreshAll();
          })}>Reset to synthetic fixture</button>
        </div>}
      </details>
    </>
  );
}
