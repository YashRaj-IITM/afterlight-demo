/**
 * Exposure Allocation Ledger — every value comes from an engine ObjectExposure row.
 * All tracks share ONE linear scale and ONE allowance threshold.
 *   historical actual → brass        future committed (kept) → navy
 *   proposed (as requested) → outlined frame     revised by recovery → green
 *   excess beyond the allowance → vermilion diagonal hatch
 * Bars are HTML (percent widths) so they reflow at any iframe width; outcome text sits
 * beside the track heading, never inside a short segment, so labels cannot clip or overlap.
 */
import { useId, type ReactNode } from 'react';
import type { solver } from './backend';
import { lxh } from './format';
import { totals } from './model';

export interface Track {
  readonly label: string;
  readonly detail?: string;
  readonly row: solver.ObjectExposure;
  /** requested: proposed exposure drawn as an outlined frame; revised: drawn in recovery green; hypothetical: what-if, dashed graphite outline. */
  readonly mode: 'requested' | 'revised' | 'hypothetical';
  /** Name of the kept future commitment shown in navy (e.g. the locked loan). */
  readonly committedLabel?: string;
}

/** Engine-derived segment values for one row (lux-hours). */
export function segments(r: solver.ObjectExposure) {
  const t = totals(r);
  const hist = t.histUpper ?? t.histLower;
  return { histLower: t.histLower, histUpper: t.histUpper, hist, committed: t.committed, proposed: t.proposed, total: hist + r.combinedLuxHours, excess: t.excess, headroom: t.headroom };
}

/** Human-readable axis: a 1/2/2.5/5 × 10^n step giving about seven intervals. */
export function niceScale(maxValue: number): { max: number; step: number } {
  const raw = Math.max(maxValue, 1) / 7;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return { max: Math.ceil(maxValue / step) * step, step };
}
const kfmt = (n: number) => (n === 0 ? '0' : n >= 1000 ? `${lxh(n / 1000)}k` : lxh(n));

export function Outcome({ row }: { row: solver.ObjectExposure }) {
  const t = totals(row);
  if (t.total === null || t.headroom === null)
    return <span className="outcome outcome-unknown">Insufficient evidence · history incomplete, not assumed zero</span>;
  if (t.excess > 0)
    return <span className="outcome outcome-excess"><span className="num">+{lxh(t.excess)}</span> lx·h over allowance <span className="num">({lxh(t.total)} total)</span></span>;
  if (t.headroom === 0)
    return <span className="outcome outcome-ok"><span className="num">{lxh(t.total)} / {lxh(t.allowance)}</span> lx·h · exactly at the allowance (0 remaining)</span>;
  return (
    <span className="outcome outcome-ok">
      <span className="num">{lxh(t.total)} / {lxh(t.allowance)}</span> lx·h · within allowance (<span className="num">{lxh(t.headroom)}</span> remaining)
    </span>
  );
}

export function ExposureLedger({ tracks, caption, compact = false, scaleMax }: { tracks: readonly Track[]; caption?: ReactNode; compact?: boolean; scaleMax?: number }) {
  const uid = useId().replace(/:/g, '');
  const allowance = tracks[0]?.row.allowanceLuxHours ?? null;
  const peak = Math.max(scaleMax ?? 0, allowance ?? 0, ...tracks.map((t) => segments(t.row).total));
  const { max, step } = niceScale(peak * 1.04);
  const pct = (v: number) => `${(Math.max(0, Math.min(v, max)) / max) * 100}%`;
  const ticks: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) ticks.push(Math.round(v));
  const hatchId = `hatch-${uid}`;

  return (
    <div className={`ledger ${compact ? 'ledger-compact' : ''}`}>
      <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
        <defs>
          <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#FCECEB" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#B9382C" strokeWidth="2" />
          </pattern>
        </defs>
      </svg>
      {caption && <div className="ledger-caption">{caption}</div>}

      <div className="ledger-plot" aria-hidden="true">
        {!compact && (
          <div className="axis">
            {ticks.map((v, i) => (
              <span key={v} className={`tick ${i % 2 ? 'tick-odd' : ''} ${allowance !== null && Math.abs(v - allowance) < step * 0.35 ? 'tick-near' : ''}`} style={{ left: pct(v) }}>{kfmt(v)}</span>
            ))}
            {allowance !== null && (
              <span className="allowance-label" style={{ left: pct(allowance) }}>Allowance <span className="num">{lxh(allowance)}</span></span>
            )}
          </div>
        )}
        <div className="tracks">
          {!compact && ticks.map((v) => <span key={v} className="gridline" style={{ left: pct(v) }} />)}
          {tracks.map((t) => {
            const s = segments(t.row);
            const comEnd = s.hist + s.committed;
            const share = (n: number) => (n / max) * 100;
            return (
              <div className="track" key={t.label}>
                <div className="track-head">
                  <span className="track-label">{t.label}{t.detail && <span className="track-detail"> · {t.detail}</span>}</span>
                  <Outcome row={t.row} />
                </div>
                <div className="bar">
                  {allowance !== null && <span className="allowance-line" style={{ left: pct(allowance) }} />}
                  {s.histLower > 0 && (
                    <span className="seg seg-hist" style={{ left: 0, width: pct(s.histLower) }}>
                      {share(s.histLower) > 18 && <span className="seg-lbl"><span className="seg-name">Historical</span><span className="num">{lxh(s.histLower)}</span></span>}
                    </span>
                  )}
                  {s.histUpper !== null && s.histUpper > s.histLower && (
                    <span className="seg seg-hist-unc" style={{ left: pct(s.histLower), width: pct(s.histUpper - s.histLower) }} />
                  )}
                  {s.committed > 0 && (
                    <span className={`seg seg-locked ${share(s.committed) < 13 ? 'seg-narrow' : ''}`} style={{ left: pct(s.hist), width: pct(s.committed) }}>
                      {share(s.committed) > 8 && <span className="seg-lbl">{t.committedLabel && share(s.committed) > 14 && <span className="seg-name">{t.committedLabel}</span>}<span className="num">{lxh(s.committed)}</span></span>}
                    </span>
                  )}
                  {s.proposed > 0 && (
                    <span className={`seg ${t.mode === 'requested' ? 'seg-proposed' : t.mode === 'hypothetical' ? 'seg-hypo' : 'seg-revised'} ${share(s.proposed) < 13 ? 'seg-narrow' : ''}`} style={{ left: pct(comEnd), width: pct(s.proposed) }}>
                      {share(s.proposed) > 9 && <span className="seg-lbl">{share(s.proposed) > 15 && <span className="seg-name">{t.mode === 'requested' ? 'Requested' : t.mode === 'hypothetical' ? 'What-if' : 'Revised'}</span>}<span className="num">{lxh(s.proposed)}</span></span>}
                    </span>
                  )}
                  {s.excess > 0 && allowance !== null && (
                    <svg className="seg seg-excess" style={{ left: pct(allowance), width: pct(s.excess) }} preserveAspectRatio="none" aria-hidden="true">
                      <rect width="100%" height="100%" fill={`url(#${hatchId})`} />
                    </svg>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {!compact && (
        <ul className="legend" aria-hidden="true">
          <li><i className="sw sw-hist" />Historical actual</li>
          <li><i className="sw sw-locked" />Kept commitment</li>
          <li><i className="sw sw-proposed" />Requested</li>
          {tracks.some((t) => t.mode === 'revised') && <li><i className="sw sw-revised" />After recovery</li>}
          {tracks.some((t) => t.mode === 'hypothetical') && <li><i className="sw sw-hypo" />What-if (hypothetical)</li>}
          <li><svg className="sw" viewBox="0 0 12 12"><rect width="12" height="12" fill={`url(#${hatchId})`} stroke="#B9382C" /></svg>Excess</li>
          <li><i className="sw sw-allow" />Allowance</li>
        </ul>
      )}

      <div className="sr-only">
      <table>
        <caption>Exposure allocation in lux-hours over the accounting period</caption>
        <thead><tr><th>Track</th><th>Historical</th><th>Kept commitments</th><th>Proposed</th><th>Total</th><th>Allowance</th><th>Remaining</th></tr></thead>
        <tbody>
          {tracks.map((t) => {
            const x = totals(t.row);
            return (
              <tr key={t.label}>
                <th scope="row">{t.label}</th>
                <td>{x.histUpper === null ? `at least ${lxh(x.histLower)} (upper unknown)` : x.histUpper === x.histLower ? lxh(x.histLower) : `${lxh(x.histLower)} to ${lxh(x.histUpper)}`}</td>
                <td>{lxh(x.committed)}{t.committedLabel ? ` (${t.committedLabel})` : ''}</td>
                <td>{lxh(x.proposed)}</td>
                <td>{x.total === null ? 'unknown' : lxh(x.total)}</td>
                <td>{lxh(x.allowance)}</td>
                <td>{x.headroom === null ? 'cannot be determined' : x.headroom < 0 ? `exceeded by ${lxh(-x.headroom)}` : lxh(x.headroom)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
}
