import type { solver } from './backend';
export { parseLabel, describePlan, type PlanTag } from '../../forge-app/src/presentation';

/** Never prints "-0": a zero of either sign is "0". */
export const lxh = (n: number | null | undefined): string => (n === null || n === undefined ? 'unknown' : (n === 0 ? 0 : n).toLocaleString('en-US', { maximumFractionDigits: 3 }));
export const longDate = (iso: string | null | undefined): string =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
export const time = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const CRITERIA: [keyof solver.RankKey, string, 'lower' | 'higher'][] = [
  ['durationShortfallDays', 'days of duration given up', 'lower'],
  ['changes', 'changed decisions', 'lower'],
  ['minHeadroomLuxHours', 'lowest remaining headroom (lux-hours)', 'higher'],
  ['totalProposedLuxHours', 'total new exposure (lux-hours)', 'lower'],
];

/** Why plan `a` ranks above plan `b`: the first ranking criterion on which they differ. */
export function whyFirst(a: solver.PlanEvaluation, b: solver.PlanEvaluation | undefined): string {
  if (!a.rank) return '';
  if (!b || !b.rank) return 'It is the only plan that resolves every affected exhibition.';
  if (a.resolution !== b.resolution) return 'It resolves every affected exhibition; the next plan leaves problems elsewhere.';
  for (const [k, label, dir] of CRITERIA) {
    if (a.rank[k] !== b.rank[k]) {
      return `Both resolve every affected exhibition; it ranks first on ${label}: ${lxh(a.rank[k])} versus ${lxh(b.rank[k])} for the next plan (${dir} is preferred).`;
    }
  }
  return 'It ties with the next plan on every criterion and is first by plan identifier.';
}

export const RANKING_RULE =
  'Ranking: resolve every exhibition → keep the requested duration → fewest changed decisions → most allowance left on the tightest work on display → least new exposure → plan identifier.';
