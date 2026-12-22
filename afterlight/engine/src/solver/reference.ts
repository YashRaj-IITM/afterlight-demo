/**
 * Independent brute-force reference solver — for verification on tiny instances only.
 *
 * Deliberately shares NO code with the production solver (no imports from
 * quantity, dates, constraints, plan or solve). It re-derives everything from
 * the raw scenario file with BigInt arithmetic and a plain cartesian product
 * (no pruning), so agreement with `solve()` is meaningful evidence.
 * The input must already have passed `parseScenario` (validation is not repeated).
 */
import type { ScenarioFile } from './model.js';

type Res = 'ALL_RESOLVED' | 'CHANGE_ONLY' | 'REJECTED' | 'INDETERMINATE';

export interface ReferenceLeaf {
  readonly id: string;
  readonly resolution: Res;
  readonly shortfall: number;
  readonly changes: number;
  readonly minHead: bigint;
  readonly proposed: bigint;
}

export interface ReferenceResult {
  readonly total: number;
  readonly leaves: readonly ReferenceLeaf[];
  /** Feasible (ALL_RESOLVED / CHANGE_ONLY) ids in rank order. */
  readonly ranked: readonly string[];
}

const day = (s: string): number => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86_400_000;
const milli = (x: number): bigint => BigInt(Math.round(x * 1000));
const lh = (lux: number, hours: number, days: number): bigint => milli(lux) * milli(hours) * BigInt(days); // µlxh
const lhRaw = (luxHours: number): bigint => milli(luxHours) * 1000n;

interface Use {
  obj: string;
  ex: string;
  role: string;
  venue: string;
  s: number;
  d: number;
  lux: number;
  q: bigint;
  plan: boolean;
}
type Assign = { role: string; objs: string[]; lux: number | null; kind: string };

/** Independent verdict on one supplied plan. `valid: false` lists why the decisions are not a legal plan. */
export interface ReferenceVerdict {
  readonly valid: boolean;
  readonly problems: readonly string[];
  readonly resolution: Res;
  readonly id: string | null;
  readonly changes: number | null;
}

export function referenceSolve(f: ScenarioFile): ReferenceResult {
  const m = prepare(f);
  type Choice = { days: number; hours: number; roles: Assign[] };
  let combos: Choice[][] = [[]];
  for (const eo of m.exOptions) {
    const per: Choice[] = [];
    let roleCombos: Assign[][] = [[]];
    for (const opts of eo.roles) roleCombos = roleCombos.flatMap((c) => opts.map((o) => [...c, o]));
    for (const d of eo.days) for (const h of eo.hours) for (const rc of roleCombos) per.push({ days: d, hours: h, roles: rc });
    combos = combos.flatMap((c) => per.map((p) => [...c, p]));
  }
  const leaves = combos.map((c) => m.evaluate(c));
  const big = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
  const ranked = leaves
    .filter((l) => l.resolution === 'ALL_RESOLVED' || l.resolution === 'CHANGE_ONLY')
    .sort(
      (a, b) =>
        (a.resolution === 'ALL_RESOLVED' ? 0 : 1) - (b.resolution === 'ALL_RESOLVED' ? 0 : 1) ||
        a.shortfall - b.shortfall ||
        a.changes - b.changes ||
        big(b.minHead, a.minHead) ||
        big(a.proposed, b.proposed) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map((l) => l.id);
  return { total: combos.length, leaves, ranked };
}

/**
 * Independently checks a supplied plan: every editable exhibition decided exactly once,
 * days within [minDays, requested], permitted hours, every role assigned exactly once
 * with one of the role's own options (eligible objects, permitted lux, rotation rules),
 * then evaluates it with the reference constraint checker. Accepts untrusted input.
 */
export function referenceVerifyPlan(f: ScenarioFile, decisions: unknown): ReferenceVerdict {
  const m = prepare(f);
  const problems: string[] = [];
  const bad = (msg: string): ReferenceVerdict => ({ valid: false, problems: [...problems, msg], resolution: 'REJECTED', id: null, changes: null });
  if (!Array.isArray(decisions)) return bad('decisions is not an array');
  const byEx = new Map<string, Record<string, unknown>>();
  for (const d of decisions) {
    if (typeof d !== 'object' || d === null) return bad('decision is not an object');
    const id = (d as Record<string, unknown>).exhibitionId;
    if (typeof id !== 'string') return bad('decision without exhibitionId');
    if (byEx.has(id)) problems.push(`duplicate decision for ${id}`);
    byEx.set(id, d as Record<string, unknown>);
  }
  for (const id of byEx.keys()) if (!m.exOptions.some((eo) => eo.ex.id === id)) problems.push(`${id} is not an editable exhibition`);
  const combo: { days: number; hours: number; roles: Assign[] }[] = [];
  for (const eo of m.exOptions) {
    const d = byEx.get(eo.ex.id);
    if (!d) {
      problems.push(`no decision for ${eo.ex.id}`);
      continue;
    }
    const days = d.days;
    const hours = d.hoursPerDay;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < eo.min || days > eo.req) problems.push(`${eo.ex.id}: days ${String(days)} outside ${eo.min}..${eo.req}`);
    else if (day(eo.ex.start) + days - 1 > day(f.accountingPeriod.endInclusive)) problems.push(`${eo.ex.id}: window leaves the accounting period`);
    if (typeof hours !== 'number' || !eo.hours.includes(hours)) problems.push(`${eo.ex.id}: hours ${String(hours)} not permitted`);
    const as = Array.isArray(d.assignments) ? (d.assignments as Record<string, unknown>[]) : null;
    if (!as) {
      problems.push(`${eo.ex.id}: assignments missing`);
      continue;
    }
    const picked: Assign[] = [];
    eo.ex.roles.forEach((role, i) => {
      const mine = as.filter((a) => a !== null && typeof a === 'object' && a.roleId === role.id);
      if (mine.length !== 1) return void problems.push(`${eo.ex.id}/${role.id}: ${mine.length} assignments`);
      const a = mine[0]!;
      const objs = a.kind === 'single' ? [a.objectId] : a.kind === 'rotation' ? [a.firstObjectId, a.secondObjectId] : [];
      const want = a.kind === 'vacant' ? 'vacant' : `${objs.join('>')}@${String(a.lux)}`;
      const opt = eo.roles[i]!.find((o) => label(o) === want && o.kind === a.kind);
      if (!opt) return void problems.push(`${eo.ex.id}/${role.id}: "${want}" is not a permitted option`);
      picked.push(opt);
    });
    if (as.length !== eo.ex.roles.length) problems.push(`${eo.ex.id}: ${as.length} assignments for ${eo.ex.roles.length} roles`);
    combo.push({ days: days as number, hours: hours as number, roles: picked });
  }
  if (problems.length > 0) return { valid: false, problems, resolution: 'REJECTED', id: null, changes: null };
  const leaf = m.evaluate(combo);
  return { valid: true, problems: [], resolution: leaf.resolution, id: leaf.id, changes: leaf.changes };
}

const label = (a: Assign): string => (a.kind === 'vacant' ? 'vacant' : `${a.objs.join('>')}@${a.lux}`);

function prepare(f: ScenarioFile) {
  const asOf = day(f.asOf);
  // latest revision per lineage
  const latest = new Map<string, ScenarioFile['reservations'][number]>();
  for (const r of f.reservations) {
    const cur = latest.get(r.lineageId);
    if (!cur || r.revision > cur.revision) latest.set(r.lineageId, r);
  }
  const eff = [...latest.values()].filter((r) => r.status !== 'cancelled');
  const venue = (ex: string): string => f.exhibitions.find((e) => e.id === ex)!.venueId;
  const editable = f.exhibitions.filter((e) => e.editable).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const editIds = new Set(editable.map((e) => e.id));
  const fixed: Use[] = eff
    .filter((r) => !editIds.has(r.exhibitionId))
    .map((r) => {
      const s = day(r.start);
      const left = Math.max(0, r.days - Math.max(0, asOf - s));
      return { obj: r.objectId, ex: r.exhibitionId, role: r.roleId, venue: venue(r.exhibitionId), s, d: r.days, lux: r.lux, q: lh(r.lux, r.hoursPerDay, left), plan: false };
    });

  // per-object facts
  const facts = new Map<string, { allowance: bigint | null; lo: bigint; hi: bigint | null; minLux: number; maxLux: number; maxDays: number; venues: string[]; un: [number, number][] }>();
  for (const o of f.objects) {
    const p = f.policies.find((x) => x.id === o.policyId);
    let lo = 0n;
    let hi: bigint | null = 0n;
    for (const h of f.historicalExposure.filter((x) => x.objectId === o.id)) {
      let v: bigint | null = null;
      if (h.luxHours !== undefined) v = lhRaw(h.luxHours);
      else if (h.lux !== undefined && h.hoursPerDay !== undefined && h.days !== undefined) v = lh(h.lux, h.hoursPerDay, h.days);
      if (v === null) {
        hi = null;
        continue;
      }
      const u = h.quality === 'estimated' ? lhRaw(h.uncertaintyLuxHours ?? 0) : 0n;
      lo += v - u > 0n ? v - u : 0n;
      if (hi !== null) hi += v + u;
    }
    if (!o.exposureHistoryComplete) hi = null;
    const rs = f.loanRestrictions.filter((r) => r.objectId === o.id);
    let maxLux = p?.maxLux ?? Infinity;
    let maxDays = p?.maxContinuousDays ?? Infinity;
    for (const r of rs) {
      if (r.kind === 'MAX_LUX') maxLux = Math.min(maxLux, r.lux);
      if (r.kind === 'MAX_DISPLAY_DAYS') maxDays = Math.min(maxDays, r.days);
    }
    facts.set(o.id, {
      allowance: p ? lhRaw(p.allowanceLuxHours) : null,
      lo,
      hi,
      minLux: p?.minLux ?? 0,
      maxLux,
      maxDays,
      venues: rs.flatMap((r) => (r.kind === 'EXCLUDED_VENUE' ? [r.venueId] : [])),
      un: f.availability.filter((a) => a.objectId === o.id).map((a) => [day(a.start), day(a.endInclusive)] as [number, number]),
    });
  }

  const overlap = (a: { s: number; d: number }, b: { s: number; d: number }): boolean => a.s < b.s + b.d && b.s < a.s + a.d;

  // problems: list of [involvesPlan, severity]
  function check(uses: Use[], touched: Set<string>): { planBlock: boolean; planIndet: boolean; pre: boolean } {
    let planBlock = false;
    let planIndet = false;
    let pre = false;
    const mark = (involvesPlan: boolean, blocking: boolean): void => {
      if (involvesPlan) {
        if (blocking) planBlock = true;
        else planIndet = true;
      } else pre = true;
    };
    for (const u of uses) {
      const fx = facts.get(u.obj)!;
      if (fx.venues.includes(u.venue)) mark(u.plan, true);
      if (u.lux < fx.minLux || u.lux > fx.maxLux) mark(u.plan, true);
      if (u.d > fx.maxDays) mark(u.plan, true);
      for (const [a, b] of fx.un) if (overlap(u, { s: a, d: b - a + 1 })) mark(u.plan, true);
    }
    for (let i = 0; i < uses.length; i++)
      for (let j = i + 1; j < uses.length; j++) {
        const a = uses[i]!;
        const b = uses[j]!;
        if (a.obj === b.obj && overlap(a, b)) mark(a.plan || b.plan, true);
      }
    const objs = [...new Set(uses.map((u) => u.obj))];
    for (const id of objs) {
      const fx = facts.get(id)!;
      const need = uses.filter((u) => u.obj === id).reduce((t, u) => t + u.q, 0n);
      const inv = touched.has(id);
      if (fx.allowance === null) mark(inv, false);
      else if (fx.lo + need > fx.allowance) mark(inv, true);
      else if (fx.hi === null || fx.hi + need > fx.allowance) mark(inv, false);
    }
    for (const ex of f.exhibitions)
      if (!editIds.has(ex.id))
        for (const role of ex.roles) if (role.required && !fixed.some((u) => u.ex === ex.id && u.role === role.id)) pre = true;
    return { planBlock, planIndet, pre };
  }

  // decision options per editable exhibition
  const changeReq = f.changeRequest ?? null;
  const exOptions = editable.map((ex) => {
    const req = changeReq && changeReq.exhibitionId === ex.id && changeReq.requestedDays !== undefined ? changeReq.requestedDays : ex.requestedDays;
    const min = Math.min(ex.minDays ?? req, req);
    const days: number[] = [];
    for (let d = req; d >= min; d -= ex.dayStep ?? 1) days.push(d);
    const hours = [...new Set(ex.hoursPerDayOptions ?? [ex.hoursPerDay])];
    const roles = ex.roles.map((role) => {
      const out: Assign[] = [];
      for (const l of new Set(role.luxOptions)) {
        for (const o of role.eligibleObjectIds) out.push({ role: role.id, objs: [o], lux: l, kind: 'single' });
        if (role.allowRotation)
          for (const a of role.eligibleObjectIds) for (const b of role.eligibleObjectIds) if (a !== b) out.push({ role: role.id, objs: [a, b], lux: l, kind: 'rotation' });
      }
      if (!role.required) out.push({ role: role.id, objs: [], lux: null, kind: 'vacant' });
      return out;
    });
    const own = eff.filter((r) => r.exhibitionId === ex.id);
    const orig = new Map<string, Assign>();
    for (const role of ex.roles) {
      const rs = own.filter((r) => r.roleId === role.id).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.id < b.id ? -1 : 1));
      orig.set(role.id, rs.length === 0 ? { role: role.id, objs: [], lux: null, kind: 'vacant' } : { role: role.id, objs: rs.map((r) => r.objectId), lux: rs[0]!.lux, kind: rs.length === 1 ? 'single' : 'rotation' });
    }
    return { ex, req, min, days, hours, roles, orig };
  });

  const evaluate = (combo: readonly { days: number; hours: number; roles: Assign[] }[]): ReferenceLeaf => {
    const planUses: Use[] = [];
    let shortfall = 0;
    let changes = 0;
    let tooShort = false;
    const idParts: string[] = [];
    combo.forEach((ch, i) => {
      const eo = exOptions[i]!;
      shortfall += eo.req - ch.days;
      if (ch.hours !== eo.ex.hoursPerDay) changes++;
      ch.roles.forEach((a) => {
        const o = eo.orig.get(a.role)!;
        const added = a.objs.filter((x) => !o.objs.includes(x)).length;
        const removed = o.objs.filter((x) => !a.objs.includes(x)).length;
        changes += Math.max(added, removed) + (o.kind !== a.kind ? 1 : 0);
        if (o.kind === 'rotation' && a.kind === 'rotation' && added === 0 && removed === 0 && o.objs[0] !== a.objs[0]) changes++;
        if (a.kind === 'rotation' && ch.days < 2) tooShort = true;
        if (a.lux !== null && o.lux !== null && a.lux !== o.lux) changes++;
        const s0 = day(eo.ex.start);
        const first = Math.ceil(ch.days / 2);
        const segs: [string, number, number][] = a.objs.length === 1 ? [[a.objs[0]!, s0, ch.days]] : a.objs.length === 2 ? [[a.objs[0]!, s0, first], [a.objs[1]!, s0 + first, ch.days - first]] : [];
        for (const [obj, s, d] of segs) if (d > 0) planUses.push({ obj, ex: eo.ex.id, role: a.role, venue: eo.ex.venueId, s, d, lux: a.lux!, q: lh(a.lux!, ch.hours, d), plan: true });
      });
      idParts.push(`${eo.ex.id}:d${ch.days}h${ch.hours}[${ch.roles.map((a) => `${a.role}=${label(a)}`).join(',')}]`);
    });
    const touched = new Set(planUses.map((u) => u.obj));
    const r = check([...fixed, ...planUses], touched);
    const resolution: Res = r.planBlock || tooShort ? 'REJECTED' : r.planIndet ? 'INDETERMINATE' : r.pre ? 'CHANGE_ONLY' : 'ALL_RESOLVED';
    let minHead: bigint | null = null;
    for (const id of touched) {
      const fx = facts.get(id)!;
      if (fx.allowance === null || fx.hi === null) continue;
      const need = [...fixed, ...planUses].filter((u) => u.obj === id).reduce((t, u) => t + u.q, 0n);
      const h = fx.allowance - fx.hi - need;
      minHead = minHead === null || h < minHead ? h : minHead;
    }
    const proposed = planUses.reduce((t, u) => t + u.q, 0n);
    return { id: idParts.join(';'), resolution, shortfall, changes, minHead: minHead ?? 0n, proposed };
  };
  return { exOptions, evaluate };
}
