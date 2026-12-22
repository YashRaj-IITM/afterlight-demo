/**
 * Runtime validation of externally supplied decisions (audit P0-1).
 *
 * The solver only ever generates decisions from the scenario's own options, but
 * `evaluatePlan` and the Forge resolvers also accept decisions from callers
 * (saved proposals, the UI, tests). Those are untrusted: this module checks
 * structure and every scenario-defined permission before any arithmetic runs.
 * A decision that fails here can never be evaluated as feasible.
 */
import { formatDay } from '../dates.js';
import type { CandidateAssignment, DecisionIssue, DecisionIssueCode, ExhibitionDecision } from './model.js';
import type { NormalizedScenario } from './scenario.js';

export type DecisionValidation =
  | { readonly ok: true; readonly decisions: readonly ExhibitionDecision[] }
  | { readonly ok: false; readonly issues: readonly DecisionIssue[] };

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;
const MAX_DECISIONS = 100;

/** Validates and returns a clean copy (unknown properties dropped) or structured issues. */
export function validateDecisions(s: NormalizedScenario, raw: unknown): DecisionValidation {
  const issues: DecisionIssue[] = [];
  const add = (code: DecisionIssueCode, path: string, message: string): void => void issues.push({ code, path, message });
  if (!Array.isArray(raw) || raw.length > MAX_DECISIONS) {
    add('MALFORMED', 'decisions', `decisions must be an array of at most ${MAX_DECISIONS} exhibition decisions.`);
    return { ok: false, issues };
  }
  const editable = new Map(s.editable.map((e) => [e.src.id, e]));
  const seenEx = new Set<string>();
  const clean: ExhibitionDecision[] = [];

  raw.forEach((d, i) => {
    const path = `decisions[${i}]`;
    if (!isRec(d) || !isId(d.exhibitionId)) return add('MALFORMED', path, `${path} must be an object with an exhibitionId.`);
    const exId = d.exhibitionId;
    if (!s.exhibitions.has(exId)) return add('UNKNOWN_EXHIBITION', `${path}.exhibitionId`, `Unknown exhibition "${exId}".`);
    const ex = editable.get(exId);
    if (!ex) {
      const st = s.exhibitions.get(exId)!.status;
      return add('NOT_EDITABLE', `${path}.exhibitionId`, `Exhibition "${exId}" is ${st} and not editable; its commitments are preserved and cannot be changed by a plan.`);
    }
    if (seenEx.has(exId)) return add('DUPLICATE_DECISION', `${path}.exhibitionId`, `More than one decision for "${exId}".`);
    seenEx.add(exId);

    const minDays = Math.min(ex.src.minDays ?? ex.requestedDays, ex.requestedDays);
    const days = d.days;
    let daysOk = false;
    if (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1) {
      add('INVALID_DURATION', `${path}.days`, `days must be a positive whole number (got ${String(days)}).`);
    } else if (days < minDays || days > ex.requestedDays) {
      add('INVALID_DURATION', `${path}.days`, `${exId} permits ${minDays}–${ex.requestedDays} display days (got ${days}).`);
    } else daysOk = true;
    if (daysOk) {
      const periodEnd = s.file.accountingPeriod.endInclusive;
      if (formatDay(ex.startDay + (days as number) - 1) > periodEnd) {
        add('OUT_OF_PERIOD', `${path}.days`, `The display window would end after the accounting period (${periodEnd}).`);
      }
    }
    const hours = d.hoursPerDay;
    if (typeof hours !== 'number' || !Number.isFinite(hours) || !ex.hoursOptions.includes(hours)) {
      add('INVALID_HOURS', `${path}.hoursPerDay`, `${exId} permits ${ex.hoursOptions.join(' or ')} hours per day (got ${String(hours)}).`);
    }

    if (!Array.isArray(d.assignments)) return add('MALFORMED', `${path}.assignments`, 'assignments must be an array.');
    const roles = new Map(ex.src.roles.map((r) => [r.id, r]));
    const seenRole = new Set<string>();
    const out: CandidateAssignment[] = [];
    (d.assignments as unknown[]).forEach((a, j) => {
      const ap = `${path}.assignments[${j}]`;
      if (!isRec(a) || !isId(a.roleId)) return add('MALFORMED', ap, `${ap} must be an object with a roleId.`);
      const role = roles.get(a.roleId);
      if (!role) return add('UNKNOWN_ROLE', `${ap}.roleId`, `${exId} has no role "${a.roleId}".`);
      if (seenRole.has(role.id)) return add('DUPLICATE_ROLE', `${ap}.roleId`, `Role "${role.id}" is assigned more than once.`);
      seenRole.add(role.id);

      if (a.kind === 'vacant') {
        if (role.required) add('REQUIRED_ROLE_VACANT', ap, `Required role "${role.label}" cannot be left vacant.`);
        out.push({ roleId: role.id, kind: 'vacant' });
        return;
      }
      if (a.kind !== 'single' && a.kind !== 'rotation') return add('MALFORMED', `${ap}.kind`, 'kind must be single, rotation or vacant.');
      const lux = a.lux;
      if (typeof lux !== 'number' || !Number.isFinite(lux) || lux <= 0) {
        add('INVALID_LUX', `${ap}.lux`, `lux must be a positive finite number (got ${String(lux)}).`);
      } else if (!role.luxOptions.includes(lux)) {
        add('LUX_NOT_PERMITTED', `${ap}.lux`, `Role "${role.label}" permits ${role.luxOptions.join(' or ')} lux (got ${lux}).`);
      }
      const objs = a.kind === 'single' ? [a.objectId] : [a.firstObjectId, a.secondObjectId];
      let objsOk = true;
      for (const [k, o] of objs.entries()) {
        const op = `${ap}.${a.kind === 'single' ? 'objectId' : k === 0 ? 'firstObjectId' : 'secondObjectId'}`;
        if (!isId(o) || !s.objects.has(o)) {
          add('UNKNOWN_OBJECT', op, `Unknown object "${String(o)}".`);
          objsOk = false;
        } else if (!role.eligibleObjectIds.includes(o)) {
          add('INELIGIBLE_OBJECT', op, `${o} is not an eligible substitute for role "${role.label}" in ${exId}.`);
          objsOk = false;
        }
      }
      if (a.kind === 'rotation') {
        if (!role.allowRotation) add('ROTATION_NOT_ALLOWED', ap, `Role "${role.label}" does not permit rotation.`);
        if (objs[0] === objs[1]) add('ROTATION_SAME_OBJECT', ap, 'A rotation needs two different objects.');
        if (daysOk && (days as number) < 2) add('ROTATION_TOO_SHORT', ap, 'A rotation needs at least 2 display days so each object has a non-empty interval.');
      }
      if (!objsOk || typeof lux !== 'number') return;
      out.push(
        a.kind === 'single'
          ? { roleId: role.id, kind: 'single', objectId: objs[0] as string, lux }
          : { roleId: role.id, kind: 'rotation', firstObjectId: objs[0] as string, secondObjectId: objs[1] as string, lux },
      );
    });
    for (const role of ex.src.roles) {
      if (!seenRole.has(role.id)) add('MISSING_ROLE', `${path}.assignments`, `Role "${role.id}" has no assignment (use kind "vacant" for an optional role left empty).`);
    }
    // canonical role order, as the solver produces it
    const order = new Map(ex.src.roles.map((r, k) => [r.id, k]));
    out.sort((x, y) => order.get(x.roleId)! - order.get(y.roleId)!);
    clean.push({ exhibitionId: exId, days: days as number, hoursPerDay: hours as number, assignments: out });
  });
  for (const id of editable.keys()) {
    if (!seenEx.has(id)) add('MISSING_DECISION', 'decisions', `No decision for editable exhibition "${id}".`);
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, decisions: clean };
}
