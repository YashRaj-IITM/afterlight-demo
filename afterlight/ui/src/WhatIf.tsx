/**
 * What-if simulator. Runs the SAME shared simulate() as the Rovo action, in the browser, on a copy
 * of the scenario the server's analysis returned (already gated by the caller's Jira access).
 * No resolver calls, nothing stored: Jira, the shared workspace and proposals are untouched.
 * A hypothetical plan can reach the review record only through the normal proposePlan path,
 * where the server re-reads Jira and re-verifies the plan from scratch.
 */
import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import type { AnalysisOk, solver } from './backend';
import { evidenceInputs, simulate, type Simulation, type SimulationOk } from '../../forge-app/src/simulate';
import { lxh } from './format';
import { objectTitle } from './catalogue';

export interface WhatIfForm {
  days: string;
  lux: string;
  hours: string;
  keepOriginal: boolean;
  artworkId: string;
}

const formFrom = (sc: solver.ScenarioFile): WhatIfForm | null => {
  const s = evidenceInputs(sc);
  return s ? { days: String(s.days), lux: String(s.lux), hours: String(s.hoursPerDay), keepOriginal: true, artworkId: s.artworkId } : null;
};

/** Simulator state, lifted so the workspace ledger can show the what-if row. */
export function useWhatIf(an: AnalysisOk) {
  const sc = an.scenario;
  const start = useMemo(() => evidenceInputs(sc), [sc]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<WhatIfForm | null>(() => formFrom(sc));
  // New authoritative evidence (Refresh, relink) replaces the hypothetical inputs: no stale what-if survives.
  useEffect(() => setForm(formFrom(sc)), [sc]);
  const deferred = useDeferredValue(form);
  const result: Simulation | null = useMemo(() => {
    if (!open || !deferred || !start) return null;
    return simulate(sc, {
      days: deferred.days,
      lux: deferred.lux,
      hoursPerDay: deferred.hours,
      keepOriginal: deferred.keepOriginal,
      artworkId: deferred.keepOriginal ? undefined : deferred.artworkId,
      roleId: start.roleId,
    });
  }, [open, deferred, sc, start]);
  const pending = form !== deferred;
  return { open, setOpen, form, setForm, result, pending, start, reset: () => setForm(formFrom(sc)) };
}
export type WhatIf = ReturnType<typeof useWhatIf>;

/** Ledger row for the story's focus artwork under the hypothetical plan. */
export function whatIfRow(r: SimulationOk, focusId: string, reqRow: solver.ObjectExposure | null): solver.ObjectExposure | null {
  if (r.exhibitionCheck.performed) return r.exhibitionCheck.exposure.find((x) => x.objectId === focusId) ?? null;
  // Arithmetic only: the focus artwork's own figures (history and commitments from the engine row).
  if (!reqRow || r.objectLimit.objectId !== focusId) return null;
  const o = r.objectLimit;
  return {
    ...reqRow,
    proposedLuxHours: o.runLuxHours,
    combinedLuxHours: o.committedLuxHours + o.runLuxHours,
    headroomLuxHours: o.remainingLuxHours,
  };
}

const STATUS: Record<SimulationOk['status'], { tone: string; text: string }> = {
  FEASIBLE_VERIFIED: { tone: 'ok', text: 'Passes the full exhibition check · independently verified' },
  EXCEEDS_ALLOWANCE: { tone: 'excess', text: 'Exceeds a configured allowance' },
  BREAKS_RULE: { tone: 'excess', text: 'Breaks a configured rule' },
  INSUFFICIENT_EVIDENCE: { tone: 'unknown', text: 'Cannot be decided · evidence missing or uncertain' },
  NOT_VERIFIED: { tone: 'unknown', text: 'Artwork arithmetic only · not a permitted setting for the full check' },
};

export function WhatIfPanel({ w, evidenceLabel, onPropose, busy }: {
  w: WhatIf;
  evidenceLabel: string;
  onPropose: (decisions: readonly solver.ExhibitionDecision[]) => void;
  busy: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const { form, setForm, result, start } = w;
  if (!form || !start) return <p className="fineprint">The what-if simulator needs an editable exhibition with a planned artwork.</p>;
  const r = result && result.ok ? result : null;
  const errors = result && !result.ok ? result : null;
  const fieldError = (f: string) => errors?.fields.find((x) => x.field === f)?.message;
  const set = (patch: Partial<WhatIfForm>) => setForm({ ...form, ...patch });
  const range = r?.objectLimit.lightingRange;
  const role = r?.role;
  const eligible = role?.eligible ?? [];
  const original = role?.originalArtworkId ?? start.artworkId;

  const num = (id: string, label: string, unit: string, value: string, onChange: (v: string) => void, hint: string, opts: { min: number; max: number; step: number }, err?: string) => (
    <div className="wi-field">
      <label htmlFor={`${uid}-${id}`}>{label}</label>
      <div className="wi-input">
        <input
          id={`${uid}-${id}`}
          type="number"
          inputMode="decimal"
          min={opts.min}
          max={opts.max}
          step="any"
          value={value}
          aria-invalid={err ? true : undefined}
          aria-describedby={`${uid}-${id}-hint`}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="unit">{unit}</span>
      </div>
      <input
        className="wi-range"
        type="range"
        aria-label={`${label} slider`}
        min={opts.min}
        max={opts.max}
        step={opts.step}
        value={Number.isFinite(Number(value)) && value !== '' ? Math.min(Math.max(Number(value), opts.min), opts.max) : opts.min}
        onChange={(e) => onChange(e.target.value)}
      />
      <p id={`${uid}-${id}-hint`} className={`wi-hint ${err ? 'text-excess' : ''}`}>{err ?? hint}</p>
    </div>
  );

  const o = r?.objectLimit;
  const c = r?.exhibitionCheck;
  const vb = r?.verifiedBoundaries;
  const st = r ? STATUS[r.status] : null;
  const canPropose = !!r && r.status === 'FEASIBLE_VERIFIED' && r.exhibition.durationChangeDays === 0 && c?.performed === true;

  return (
    <div className="whatif" aria-labelledby={`${uid}-title`}>
      <div className="wi-head">
        <p id={`${uid}-title`} className="label">What-if</p>
        <p className="wi-tag">Hypothetical scenario · Unsaved</p>
        <button type="button" className="btn btn-quiet" onClick={w.reset}>Reset to {evidenceLabel}</button>
      </div>

      <div className="wi-controls">
        {num('days', 'Run length', 'days', form.days, (v) => set({ days: v }), `Evidence: ${start.days} days from ${r?.exhibition.start ?? 'the start date'}`, { min: 1, max: Math.max(120, start.days * 2), step: 1 }, fieldError('days'))}
        {num('lux', 'Illumination', 'lux', form.lux, (v) => set({ lux: v }), role ? `Permitted for ${role.label}: ${role.permittedLux.join(' or ')} lux${range ? ` · rules ${range.minLux}–${range.maxLux ?? '∞'} lux` : ''}` : 'Lux', { min: range?.minLux ?? 1, max: range?.maxLux ?? 100, step: 1 }, fieldError('lux'))}
        {num('hours', 'Daily display', 'h/day', form.hours, (v) => set({ hours: v }), role ? `Configured: ${role.permittedHours.join(' or ')} h/day` : 'Hours per day', { min: 1, max: 12, step: 0.5 }, fieldError('hoursPerDay'))}
        <div className="wi-field">
          <span className="wi-legend" id={`${uid}-art`}>Artwork</span>
          <label className="wi-check">
            <input type="checkbox" checked={form.keepOriginal} onChange={(e) => set({ keepOriginal: e.target.checked, artworkId: e.target.checked ? original : eligible.find((x) => x.id !== original)?.id ?? original })} />
            Keep {objectTitle(original)}
          </label>
          {!form.keepOriginal && (
            <select aria-labelledby={`${uid}-art`} value={form.artworkId} onChange={(e) => set({ artworkId: e.target.value })}>
              {eligible.filter((x) => x.id !== original).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
          <p className="wi-hint">Locked and approved commitments are always kept.</p>
        </div>
      </div>

      <div className="wi-result" aria-live="polite" aria-busy={w.pending || undefined}>
        {errors && <p className="wi-status wi-unknown">{errors.message}</p>}
        {r && o && st && (
          <>
            <p className={`wi-status wi-${st.tone}`}><i className="mark" aria-hidden="true" />{st.text}</p>
            {c && !c.performed && <p className="wi-hint">{c.reasons.join(' ')}</p>}

            <dl className="wi-facts">
              <div><dt>Run</dt><dd><span className="num">{r.exhibition.evidenceDays}</span> → <span className="num">{r.exhibition.hypotheticalDays}</span> days{r.exhibition.durationChangeDays !== 0 && <span className="muted"> ({r.exhibition.durationChangeDays > 0 ? '+' : ''}{r.exhibition.durationChangeDays} vs evidence)</span>}</dd></div>
              <div><dt>{o.artwork}</dt><dd>{r.evidence.artworkTotalLuxHours !== null && r.input.artworkId === start.artworkId && <><span className="num">{lxh(r.evidence.artworkTotalLuxHours)}</span> → </>}<span className="num">{o.totalLuxHours === null ? 'unknown' : lxh(o.totalLuxHours)}</span> / <span className="num">{o.allowanceLuxHours === null ? '?' : lxh(o.allowanceLuxHours)}</span> lx·h</dd></div>
              <div><dt>{o.remainingLuxHours !== null && o.remainingLuxHours < 0 ? 'Excess' : 'Remaining'}</dt><dd className={o.remainingLuxHours !== null && o.remainingLuxHours < 0 ? 'text-excess' : ''}>{o.remainingLuxHours === null ? 'Cannot be determined · history incomplete, not assumed zero' : <><span className="num">{lxh(Math.abs(o.remainingLuxHours))}</span> lx·h{o.remainingLuxHours === 0 ? ' · exactly at the allowance' : ''}</>}</dd></div>
              <div><dt>Kept commitments</dt><dd>{o.commitments.length === 0 ? 'None for this artwork' : o.commitments.map((x) => `${x.exhibition} (${x.status}) ${lxh(x.luxHours)} lx·h`).join(' · ')}</dd></div>
              {o.ruleNotes.length > 0 && <div><dt>Rules</dt><dd>{o.ruleNotes.join(' ')}</dd></div>}
              {c?.performed && c.conflicts.filter((x) => x.objectId !== o.objectId || x.code !== 'ALLOWANCE_EXCEEDED').length > 0 && (
                <div><dt>Other conflicts</dt><dd>{c.conflicts.filter((x) => x.objectId !== o.objectId || x.code !== 'ALLOWANCE_EXCEEDED').map((x) => x.description).join(' ')}</dd></div>
              )}
              {c?.performed && c.missingEvidence.length > 0 && <div><dt>Missing evidence</dt><dd>{c.missingEvidence.map((x) => x.description).join(' ')}</dd></div>}
            </dl>

            <div className="wi-limits">
              <div>
                <p className="label">Artwork only · arithmetic</p>
                {o.boundaries.maxDaysAtLux === null ? <p className="wi-hint">{o.boundaries.note}</p> : (
                  <ul>
                    <li>Longest run at <span className="num">{r.input.lux}</span> lux: <strong className="num">{o.boundaries.maxDaysAtLux}</strong> days</li>
                    <li>Highest lighting for <span className="num">{r.input.days}</span> days: <strong className="num">{o.boundaries.maxLuxForDays}</strong> lux{o.boundaries.maxLuxLimitedBy && o.boundaries.maxLuxLimitedBy !== 'allowance' ? <span className="muted"> · set by {o.boundaries.maxLuxLimitedBy} (allowance alone: {o.boundaries.maxLuxByAllowance})</span> : ''}{o.boundaries.belowMinimumLighting ? <span className="text-excess"> · below the {o.lightingRange.minLux} lux minimum</span> : ''}</li>
                  </ul>
                )}
                <p className="wi-hint">{o.artwork}’s light budget alone, rounded down. Other artworks, loans and schedules are ignored, so this is not exhibition feasibility.</p>
              </div>
              <div>
                <p className="label">Whole exhibition · verified</p>
                {vb && (vb.longestVerifiedRunAtLux !== null || vb.highestPermittedLuxForDays !== null || c?.performed) ? (
                  <ul>
                    <li>Longest run at <span className="num">{r.input.lux}</span> lux: <strong className="num">{vb.longestVerifiedRunAtLux ?? 'none'}</strong>{vb.longestVerifiedRunAtLux !== null ? ' days' : ''}</li>
                    <li>Highest permitted level for <span className="num">{r.input.days}</span> days: <strong className="num">{vb.highestPermittedLuxForDays ?? 'none'}</strong>{vb.highestPermittedLuxForDays !== null ? ' lux' : ''}</li>
                  </ul>
                ) : null}
                <p className="wi-hint">{vb?.note}</p>
              </div>
            </div>

            <p className="fineprint">
              Hypothetical: not stored, not written to Jira, and not a proposal. The recommended recovery is ranked for the Jira evidence, not for this what-if.
              {canPropose ? ' This plan matches the evidence, so it can be proposed; the server re-reads Jira and re-verifies it first.' : r.status === 'FEASIBLE_VERIFIED' ? ` To propose, the run must match the evidence (${r.exhibition.evidenceDays} days).` : ''}
            </p>
            {canPropose && c?.performed && (
              <button type="button" className="btn" disabled={busy} onClick={() => onPropose(c.decisions)}>Propose this plan for review</button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
