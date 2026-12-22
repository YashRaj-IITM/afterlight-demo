/**
 * Shared, pure presentation helpers used by BOTH the Custom UI and the Rovo action, so the two
 * describe plans identically. Nothing here computes exposure: every figure is read from the
 * engine's PlanEvaluation / ObjectExposure output or from the scenario.
 *
 * Display catalogue: illustrative names for the SYNTHETIC fixture. Presentation only; the engine,
 * stored scenario, evidence digests and plan ids keep the internal ids (OBJ-SYN-01 …). The names
 * carry no attribution, date or provenance. Unknown ids fall back to the scenario's own title.
 */
import type { solver } from './vendor/engine/index.js';


export interface CatalogueEntry {
  readonly title: string;
  readonly medium: string;
  /** Key of the original illustration in Artwork.tsx. */
  readonly art: ArtKey;
}
export type ArtKey = 'clouds' | 'fog' | 'harbour' | 'willows' | 'mill' | 'figures' | 'generic';

const OBJECTS: Readonly<Record<string, CatalogueEntry>> = {
  'OBJ-SYN-01': { title: 'Evening Clouds', medium: 'Watercolour', art: 'clouds' },
  'OBJ-SYN-02': { title: 'Coastal Fog', medium: 'Watercolour', art: 'fog' },
  'OBJ-SYN-03': { title: 'Harbour at Dusk', medium: 'Watercolour', art: 'harbour' },
  'OBJ-SYN-04': { title: 'Willow Study', medium: 'Graphite drawing', art: 'willows' },
  'OBJ-SYN-05': { title: 'Mill Interior', medium: 'Ink drawing', art: 'mill' },
  'OBJ-SYN-06': { title: 'Figure Studies', medium: 'Chalk drawing', art: 'figures' },
};

const EXHIBITIONS: Readonly<Record<string, string>> = {
  'EX-SYN-A': 'Light and Weather',
  'EX-SYN-B': 'Partner Loan',
  'EX-SYN-C': 'Watercolour Survey',
};

export function objectInfo(id: string, sc?: solver.ScenarioFile): CatalogueEntry & { id: string } {
  const c = OBJECTS[id];
  if (c) return { id, ...c };
  const t = sc?.objects.find((o) => o.id === id)?.title;
  return { id, title: t ?? id, medium: 'Object', art: 'generic' };
}
export const objectTitle = (id: string, sc?: solver.ScenarioFile): string => objectInfo(id, sc).title;

export function exhibitionName(id: string, sc?: solver.ScenarioFile): string {
  return EXHIBITIONS[id] ?? sc?.exhibitions.find((e) => e.id === id)?.name ?? id;
}

type Parsed = { kind: 'single' | 'rotation' | 'vacant'; objects: string[]; lux: number | null };
/** Parses an engine assignment label: "OBJ@50", "A>B@50" or "vacant". */
export function parseLabel(label: string): Parsed {
  if (label === 'vacant') return { kind: 'vacant', objects: [], lux: null };
  const [objs, lux] = label.split('@');
  const objects = (objs ?? '').split('>');
  return { kind: objects.length > 1 ? 'rotation' : 'single', objects, lux: lux === undefined ? null : Number(lux) };
}

export type PlanTag = 'Substitution' | 'Lower illumination' | 'Higher illumination' | 'Shorter duration' | 'Rotation' | 'No change';

/** Plain-language description of what a plan changes, derived only from the engine's evaluation. */
export function describePlan(e: solver.PlanEvaluation, roleLabel: (roleId: string) => string): { tags: PlanTag[]; lines: string[] } {
  const tags = new Set<PlanTag>();
  const lines: string[] = [];
  for (const c of e.changedAssignments) {
    const from = parseLabel(c.from);
    const to = parseLabel(c.to);
    const role = roleLabel(c.roleId).toLowerCase();
    if (to.kind === 'rotation') {
      tags.add('Rotation');
      lines.push(`Rotate the ${role}: ${to.objects[0]} first, then ${to.objects[1]}${to.lux !== null ? ` at ${to.lux} lux` : ''}.`);
      continue;
    }
    if (to.kind === 'single' && from.kind !== 'vacant' && from.objects.join() !== to.objects.join()) {
      tags.add('Substitution');
      lines.push(`Substitute ${to.objects[0]} for ${from.objects.join(' / ')} as the ${role}${to.lux !== from.lux ? ` at ${to.lux} lux` : ''}.`);
    } else if (to.lux !== null && from.lux !== null && to.lux !== from.lux) {
      tags.add(to.lux < from.lux ? 'Lower illumination' : 'Higher illumination');
      lines.push(`Light the ${role} (${to.objects.join(' / ')}) at ${to.lux} lux instead of ${from.lux}.`);
    } else lines.push(`${roleLabel(c.roleId)}: ${c.from} → ${c.to}.`);
    if (to.lux !== null && from.lux !== null && to.lux < from.lux && from.objects.join() !== to.objects.join()) tags.add('Lower illumination');
  }
  for (const d of e.durationChanges) {
    tags.add('Shorter duration');
    lines.push(`Shorten ${d.exhibitionId} to ${d.plannedDays} days (requested ${d.requestedDays}).`);
  }
  if (lines.length === 0) {
    tags.add('No change');
    lines.push('Keep the requested plan unchanged.');
  }
  return { tags: [...tags], lines };
}


export type Eval = solver.PlanEvaluation;

/** Per-object totals over the accounting period (lux-hours). */
export interface ObjTotals {
  readonly id: string;
  readonly allowance: number | null;
  /** Historical actual exposure (upper bound when uncertain); null upper = unknown. */
  readonly histLower: number;
  readonly histUpper: number | null;
  readonly committed: number;
  readonly proposed: number;
  /** history + committed + proposed, using the upper history bound; null when history is unknown. */
  readonly total: number | null;
  /** Conservative remaining allowance after this plan; null = cannot be determined. */
  readonly headroom: number | null;
  readonly excess: number;
}

export function totals(r: solver.ObjectExposure): ObjTotals {
  const total = r.historicalLuxHours.upper === null ? null : r.historicalLuxHours.upper + r.combinedLuxHours;
  return {
    id: r.objectId,
    allowance: r.allowanceLuxHours,
    histLower: r.historicalLuxHours.lower,
    histUpper: r.historicalLuxHours.upper,
    committed: r.committedLuxHours,
    proposed: r.proposedLuxHours,
    total,
    headroom: r.headroomLuxHours,
    excess: r.headroomLuxHours !== null && r.headroomLuxHours < 0 ? -r.headroomLuxHours : 0,
  };
}
export const rowFor = (e: Eval | null | undefined, id: string | null) => (e && id ? e.exposure.find((x) => x.objectId === id) ?? null : null);

export function objectsOf(e: Eval): string[] {
  return e.plan.decisions.flatMap((d) => d.assignments.flatMap((a) => (a.kind === 'single' ? [a.objectId] : a.kind === 'rotation' ? [a.firstObjectId, a.secondObjectId] : [])));
}

export type Strategy = 'substitution' | 'illumination' | 'duration' | 'rotation' | 'combined' | 'unchanged';
export const STRATEGY_LABEL: Record<Strategy, string> = {
  substitution: 'Object substitution',
  illumination: 'Reduced illumination',
  duration: 'Shorter exhibition',
  rotation: 'Rotation',
  combined: 'Combined changes',
  unchanged: 'No change',
};

export function strategyOf(e: Eval, sc: solver.ScenarioFile): Strategy {
  const tags = describePlan(e, roleLabeler(sc)).tags;
  if (tags.includes('No change')) return 'unchanged';
  if (tags.includes('Rotation')) return 'rotation';
  if (tags.length === 1) {
    if (tags[0] === 'Substitution') return 'substitution';
    if (tags[0] === 'Lower illumination') return 'illumination';
    if (tags[0] === 'Shorter duration') return 'duration';
  }
  return 'combined';
}

export const roleLabeler = (sc: solver.ScenarioFile) => (roleId: string) => sc.exhibitions.flatMap((e) => e.roles).find((r) => r.id === roleId)?.label ?? roleId;

/** Plain-language one-line description using display names (engine data only). */
export function strategyHeadline(e: Eval, sc: solver.ScenarioFile): string {
  const parts: string[] = [];
  for (const c of e.changedAssignments) {
    const from = parseLabel(c.from);
    const to = parseLabel(c.to);
    const role = roleLabeler(sc)(c.roleId).toLowerCase();
    if (to.kind === 'rotation') parts.push(`Rotate ${to.objects.map((o) => objectTitle(o, sc)).join(' then ')} as the ${role}`);
    else if (from.objects.join() !== to.objects.join()) parts.push(`Substitute ${objectTitle(to.objects[0]!, sc)} for ${from.objects.map((o) => objectTitle(o, sc)).join(' / ')}`);
    else if (to.lux !== null && from.lux !== null && to.lux !== from.lux) parts.push(`Light ${objectTitle(to.objects[0]!, sc)} at ${to.lux} lx instead of ${from.lux}`);
  }
  for (const d of e.durationChanges) parts.push(`Shorten ${exhibitionName(d.exhibitionId, sc)} to ${d.plannedDays} days`);
  return parts.length ? parts.join(' · ') : 'Keep the requested plan';
}

/** Days and lighting the plan uses for the editable exhibition. */
export function planTerms(e: Eval, exId: string | undefined) {
  const d = e.plan.decisions.find((x) => x.exhibitionId === exId) ?? e.plan.decisions[0];
  const lux = d ? [...new Set(d.assignments.flatMap((a) => (a.kind === 'vacant' ? [] : [a.lux])))] : [];
  return { days: d?.days ?? null, hoursPerDay: d?.hoursPerDay ?? null, lux };
}

/** For the role that held `focusId` as requested: which object(s) fill it before and after. */
export function roleSwap(e: Eval, asReq: Eval | null, focusId: string | null) {
  if (!asReq || !focusId) return null;
  for (const d of asReq.plan.decisions) {
    const a = d.assignments.find((x) => (x.kind === 'single' ? x.objectId === focusId : x.kind === 'rotation' ? x.firstObjectId === focusId || x.secondObjectId === focusId : false));
    if (!a) continue;
    const after = e.plan.decisions.find((x) => x.exhibitionId === d.exhibitionId)?.assignments.find((x) => x.roleId === a.roleId);
    const ids = (x: typeof a | undefined) => (!x ? [] : x.kind === 'single' ? [x.objectId] : x.kind === 'rotation' ? [x.firstObjectId, x.secondObjectId] : []);
    const luxOf = (x: typeof a | undefined) => (!x || x.kind === 'vacant' ? null : x.lux);
    return { roleId: a.roleId, before: ids(a), after: ids(after), beforeLux: luxOf(a), afterLux: luxOf(after) };
  }
  return null;
}

/**
 * Representative strategies: the best-ranked plan of each distinct kind, in solver rank order.
 * The recommended (rank 1) plan is always included. Rank numbers are the solver's.
 */
export function curatedStrategies(alts: readonly Eval[], sc: solver.ScenarioFile, max = 4) {
  const out: { alt: Eval; rank: number; strategy: Strategy }[] = [];
  const seen = new Set<Strategy>();
  alts.forEach((alt, i) => {
    const s = strategyOf(alt, sc);
    if (i === 0 || (!seen.has(s) && (['substitution', 'illumination', 'duration', 'rotation'] as Strategy[]).includes(s))) {
      if (out.length < max && !seen.has(s)) out.push({ alt, rank: i + 1, strategy: s });
      seen.add(s);
    }
  });
  return out;
}


/**
 * The work that sets the solver's third ranking criterion: among the works the plan puts on
 * display (proposed exposure > 0), the one with the least conservative headroom. Returned only
 * when it reproduces the engine's own rank key exactly, so the UI never names a different number.
 */
export function tightestWork(e: Eval): { id: string; headroom: number } | null {
  if (!e.rank) return null;
  const used = e.exposure.filter((x) => x.proposedLuxHours > 0 && x.headroomLuxHours !== null);
  used.sort((a, b) => a.headroomLuxHours! - b.headroomLuxHours! || (a.objectId < b.objectId ? -1 : 1));
  const t = used[0];
  return t && t.headroomLuxHours === e.rank.minHeadroomLuxHours ? { id: t.objectId, headroom: t.headroomLuxHours } : null;
}

/** The artwork the story is about: the one the requested change pushes over (or nearest to) its allowance. */
export function focusObjectOf(asReq: Eval | null): string | null {
  if (!asReq) return null;
  const v = asReq.violations.find((x) => !x.preExisting && x.objectId && (x.code === 'ALLOWANCE_EXCEEDED' || x.severity === 'indeterminate'));
  if (v?.objectId) return v.objectId;
  const used = objectsOf(asReq);
  const rows = asReq.exposure.filter((x) => used.includes(x.objectId));
  rows.sort((a, b) => (a.headroomLuxHours ?? -Infinity) - (b.headroomLuxHours ?? -Infinity));
  return rows[0]?.objectId ?? null;
}

/** What a strategy keeps and what it costs, in a few words (from the plan's own terms). */
export function optionFacts(alt: Eval, strat: Strategy, asReq: Eval | null, sc: solver.ScenarioFile, focusId: string | null): { keeps: string; costs: string } {
  const exId = sc.exhibitions.find((e) => e.editable)?.id;
  const t = planTerms(alt, exId);
  const req = asReq ? planTerms(asReq, exId) : t;
  const swap = roleSwap(alt, asReq, focusId);
  const focus = focusId ? objectTitle(focusId, sc) : 'the artwork';
  const others = (swap?.after ?? []).map((id) => objectTitle(id, sc)).join(' and ');
  const short = alt.rank?.durationShortfallDays ?? 0;
  switch (strat) {
    case 'substitution': return { keeps: `All ${t.days} days at ${t.lux.join('/')} lx`, costs: `${focus} rests; another work fills the role` };
    case 'illumination': return { keeps: `${focus} on view all ${t.days} days`, costs: `Dimmer: ${swap?.beforeLux ?? req.lux.join('/')} → ${swap?.afterLux ?? t.lux.join('/')} lx` };
    case 'duration': return { keeps: `${focus} on view at ${t.lux.join('/')} lx`, costs: `Closes ${short} days early` };
    case 'rotation': return { keeps: `${others} share the ${t.days}-day run`, costs: 'A mid-run change of works' };
    case 'combined': return { keeps: 'Resolves with several changes', costs: short ? `Closes ${short} days early` : 'Several changes to coordinate' };
    default: return { keeps: 'No change needed', costs: '—' };
  }
}

/** Replaces internal record ids in engine text with "Name (ID)" for readers. */
export function humanize(text: string, sc: solver.ScenarioFile): string {
  return text.replace(/\b(OBJ|EX)-[A-Z0-9-]*[A-Z0-9]\b/g, (id) => {
    if (id.startsWith('OBJ') && sc.objects.some((o) => o.id === id)) return `${objectTitle(id, sc)} (${id})`;
    if (id.startsWith('EX') && sc.exhibitions.some((e) => e.id === id)) return `${exhibitionName(id, sc)} (${id})`;
    return id;
  });
}

// ------------------------------------------------------------------ ranking explanation (UI and Rovo)

/** The solver's ranking order (solver/plan.ts compareRanked), in plain words. */
export const RANKING_RULES = [
  '1. Fewest days lost from the requested run.',
  '2. Fewest changes to the planned assignments.',
  '3. Largest smallest remaining allowance among the artworks the plan puts on display (resting works are not counted).',
  '4. Least light exposure added by the plan.',
  '5. A fixed tie-break on the plan identifier, so the order is reproducible.',
] as const;

/**
 * Why `other` ranks below `best`: the first ranking criterion on which they differ, with both
 * values read from the engine's own rank keys (nothing is recomputed).
 */
export function rankingComparison(best: Eval, other: Eval, sc: solver.ScenarioFile): { criterion: string; recommended: number | null; other: number | null; explanation: string } {
  const a = best.rank;
  const b = other.rank;
  const bn = STRATEGY_LABEL[strategyOf(best, sc)];
  const on = STRATEGY_LABEL[strategyOf(other, sc)].toLowerCase();
  const f = (x: number) => x.toLocaleString('en-US');
  if (!a || !b) return { criterion: 'not ranked', recommended: null, other: null, explanation: `The ${on} plan is not a ranked feasible plan.` };
  if (a.durationShortfallDays !== b.durationShortfallDays)
    return { criterion: 'days lost from the requested run', recommended: a.durationShortfallDays, other: b.durationShortfallDays, explanation: `${bn} loses ${f(a.durationShortfallDays)} day(s) of the requested run; the ${on} plan loses ${f(b.durationShortfallDays)}. Keeping the requested run comes first.` };
  if (a.changes !== b.changes)
    return { criterion: 'number of changes', recommended: a.changes, other: b.changes, explanation: `Both keep the same run length. ${bn} makes ${f(a.changes)} change(s) to the planned assignments; the ${on} plan makes ${f(b.changes)}. Fewer changes come second.` };
  if (a.minHeadroomLuxHours !== b.minHeadroomLuxHours) {
    const ta = tightestWork(best);
    const tb = tightestWork(other);
    return {
      criterion: 'smallest remaining allowance among displayed artworks',
      recommended: a.minHeadroomLuxHours,
      other: b.minHeadroomLuxHours,
      explanation: `Same run length and number of changes. With ${bn.toLowerCase()}, the displayed artwork closest to its allowance${ta ? ` (${objectTitle(ta.id, sc)})` : ''} keeps ${f(a.minHeadroomLuxHours)} lx·h; with the ${on} plan${tb ? ` (${objectTitle(tb.id, sc)})` : ''} it keeps ${f(b.minHeadroomLuxHours)} lx·h. More headroom ranks higher.`,
    };
  }
  if (a.totalProposedLuxHours !== b.totalProposedLuxHours)
    return { criterion: 'light exposure added', recommended: a.totalProposedLuxHours, other: b.totalProposedLuxHours, explanation: `Equal on the first three criteria. ${bn} adds ${f(a.totalProposedLuxHours)} lx·h of exposure; the ${on} plan adds ${f(b.totalProposedLuxHours)} lx·h. Less added exposure ranks higher.` };
  return { criterion: 'tie-break', recommended: null, other: null, explanation: 'The plans are equal on every criterion; a fixed tie-break on the plan identifier orders them.' };
}
