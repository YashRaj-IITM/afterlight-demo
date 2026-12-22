/**
 * Rovo actions `simulate-exhibition-plan` and `explain-recovery-choice` (read-only, actionVerb GET).
 *
 * Both pass through the same evidence gate as `analyze-exhibition-change` (readAuthoritative):
 * Jira is read AS THE INVOKING USER, and an unreadable requested or linked work item stops the
 * action with no analysis and no synthetic substitute. Every figure comes from the shared engine
 * code (simulate.ts, the solver result, presentation.ts); the language model computes nothing.
 * Nothing is written: the hypothetical scenario is a copy in memory, and proposals stay in the app.
 */
import { solver, toLuxHours, type MicroLuxHours } from './vendor/engine/index.js';
import type { createHandlers } from './handlers';
import { parseAnalyzeInput, readAuthoritative, NOTICES, type AnalyzeFailure, type EvidenceBlock } from './rovo';
import { dayDiff, evidenceInputs, isIsoDate, simulate, type SimIssue, type SimulationOk } from './simulate';
import {
  curatedStrategies, exhibitionName, focusObjectOf, humanize, objectTitle, optionFacts, rankingComparison, RANKING_RULES, STRATEGY_LABEL, strategyHeadline, strategyOf, totals,
  type Eval, type Strategy,
} from './presentation';

type Handlers = ReturnType<typeof createHandlers>;

export const HYPOTHETICAL_NOTICE =
  'HYPOTHETICAL: calculated on a temporary copy of the scenario. Nothing in Jira or AFTERLIGHT was changed, and this is not a proposal. A plan can be proposed for review only in the AFTERLIGHT app, where the server re-reads Jira and re-verifies it.';

// ------------------------------------------------------------------ current proposal (read-only, redacted by the handler)

interface ProposalSummary {
  readonly exists: boolean;
  /** CURRENT = re-verified against today's evidence; STALE = evidence changed; RESTRICTED/UNAVAILABLE = its Jira item cannot be read. */
  readonly state: string | null;
  readonly strategy: string | null;
  readonly proposedAt: string | null;
  readonly reasons: readonly string[];
}

async function currentProposal(handlers: Handlers, exhibitionId: string, sc: solver.ScenarioFile): Promise<ProposalSummary> {
  const p = await handlers.loadProposal({ exhibitionId });
  if (!p.found) return { exists: false, state: null, strategy: null, proposedAt: null, reasons: [] };
  const rec = p.record as unknown as Partial<{ decisions: solver.ExhibitionDecision[]; proposedAt: string }>;
  let strategy: string | null = null;
  if (p.state === 'CURRENT' || p.state === 'STALE') {
    const parsed = solver.parseScenario(sc);
    if (parsed.ok && Array.isArray(rec.decisions)) {
      const e = solver.evaluatePlan(parsed.scenario, rec.decisions);
      if (e.rank) strategy = STRATEGY_LABEL[strategyOf(e, sc)];
    }
  }
  return { exists: true, state: p.state, strategy, proposedAt: typeof rec.proposedAt === 'string' ? rec.proposedAt : null, reasons: p.changes.map((c) => humanize(c, sc)) };
}

// ------------------------------------------------------------------ structured request errors

/**
 * A request that cannot be calculated as asked. `code` says why: the value is malformed
 * (INVALID_INPUT), the request contradicts itself or could mean more than one thing
 * (AMBIGUOUS_INPUT), or it is well-formed but cannot exist in this scenario (IMPOSSIBLE_REQUEST).
 * Nothing is calculated, and nothing is substituted.
 */
export interface RequestError {
  readonly ok: false;
  readonly code: 'INVALID_INPUT' | 'AMBIGUOUS_INPUT' | 'IMPOSSIBLE_REQUEST' | 'INVALID_SCENARIO' | 'NO_EDITABLE_EXHIBITION';
  readonly field: string | null;
  readonly message: string;
  /** What would be accepted instead, when that can be stated. */
  readonly accepted: string | null;
  readonly retryable: false;
  readonly analysisPerformed: false;
  readonly notices: readonly string[];
}
const reqError = (code: RequestError['code'], field: string | null, message: string, accepted: string | null = null): RequestError => ({
  ok: false, code, field, message, accepted, retryable: false, analysisPerformed: false, notices: NOTICES,
});

// ------------------------------------------------------------------ simulate-exhibition-plan

export interface SimulateActionSuccess {
  readonly ok: true;
  readonly kind: 'HYPOTHETICAL';
  readonly summary: string;
  readonly hypotheticalNotice: string;
  readonly evidence: EvidenceBlock;
  readonly museumRecords: 'SYNTHETIC';
  readonly scenario: {
    readonly exhibition: SimulationOk['exhibition'];
    readonly role: { readonly label: string; readonly permittedLux: readonly number[]; readonly permittedHours: readonly number[]; readonly eligibleArtworks: readonly string[]; readonly originalArtwork: string | null };
    readonly input: SimulationOk['input'] & { readonly artwork: string; readonly defaultsFromEvidence: readonly string[] };
  };
  readonly status: SimulationOk['status'];
  readonly artworkOnlyLimit: SimulationOk['objectLimit'] & { readonly meaning: string };
  readonly fullExhibitionCheck:
    | {
        readonly performed: true;
        readonly resolution: string;
        readonly verifiedByIndependentCheck: boolean;
        readonly conflicts: readonly SimIssue[];
        readonly missingEvidence: readonly SimIssue[];
        readonly artworks: readonly ReturnType<typeof rowOut>[];
        readonly preservedCommitments: readonly { readonly exhibition: string; readonly artwork: string; readonly status: string }[];
      }
    | { readonly performed: false; readonly reasons: readonly string[] };
  readonly verifiedLimits: SimulationOk['verifiedBoundaries'];
  /** The three levels, which must never be confused: a budget ceiling is not exhibition feasibility, and neither is the recommended recovery. */
  readonly levels: {
    readonly artworkBudgetCeiling: string;
    readonly exhibitionFeasibility: string;
    readonly highestRankedVerifiedRecovery: string;
  };
  readonly highestRankedVerifiedRecovery: { readonly strategy: string; readonly summary: string; readonly rank: 1; readonly ofReturned: number; readonly searchComplete: boolean } | null;
  readonly comparedWithEvidence: SimulationOk['evidence'];
  readonly currentProposal: ProposalSummary;
  readonly notices: readonly string[];
}

/**
 * Parses and validates the language-model-extracted inputs BEFORE Jira is read or the engine runs:
 * whole positive days, positive lux and hours within range, a real calendar date, booleans.
 * Scenario-dependent checks (eligibility, permitted levels, accounting period) follow in simulate().
 */
export function parseSimulateInput(payload: unknown):
  | { ok: true; issueKey: string | undefined; days?: number; lastDisplayDate?: string; lux?: number; hoursPerDay?: number; keepOriginal?: boolean; artwork?: string; role?: string }
  | { ok: false; error: RequestError } {
  const key = parseAnalyzeInput(payload);
  if (!key.ok) return { ok: false, error: reqError('INVALID_INPUT', 'issueKey', key.message, 'A Jira work item key such as KAN-1, or no key.') };
  const p = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const opt = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : v);
  const bad = (field: string, message: string, accepted: string) => ({ ok: false as const, error: reqError('INVALID_INPUT', field, message, accepted) });
  const number = (v: unknown): number | undefined | null => {
    const x = opt(v);
    if (x === undefined) return undefined;
    const num = typeof x === 'number' ? x : typeof x === 'string' ? Number(x.trim()) : NaN;
    return Number.isFinite(num) ? num : null;
  };
  const days = number(p.days);
  if (days === null || (days !== undefined && (!Number.isInteger(days) || days < 1))) return bad('days', `days must be a whole number of days, at least 1 (got ${JSON.stringify(p.days)}).`, 'A whole number such as 45.');
  const lux = number(p.lux);
  if (lux === null || (lux !== undefined && (lux <= 0 || lux > 100_000))) return bad('lux', `lux must be a positive number of lux (got ${JSON.stringify(p.lux)}).`, 'A number such as 35.');
  const hours = number(p.hoursPerDay);
  if (hours === null || (hours !== undefined && (hours <= 0 || hours > 24))) return bad('hoursPerDay', `hoursPerDay must be more than 0 and at most 24 (got ${JSON.stringify(p.hoursPerDay)}).`, 'A number such as 8.');
  const dateRaw = opt(p.lastDisplayDate);
  if (dateRaw !== undefined && (typeof dateRaw !== 'string' || !isIsoDate(dateRaw.trim()))) return bad('lastDisplayDate', `lastDisplayDate must be a real calendar date written YYYY-MM-DD (got ${JSON.stringify(dateRaw)}).`, 'A date such as 2027-05-14.');
  const keepRaw = opt(p.keepOriginal);
  const keep = keepRaw === undefined ? undefined : keepRaw === true || keepRaw === 'true' ? true : keepRaw === false || keepRaw === 'false' ? false : null;
  if (keep === null) return bad('keepOriginal', 'keepOriginal must be true or false.', 'true or false.');
  const art = opt(p.artwork);
  if (art !== undefined && (typeof art !== 'string' || art.trim().length > 100)) return bad('artwork', 'artwork must be an artwork name or record id.', 'A name such as Coastal Fog.');
  const role = opt(p.role);
  if (role !== undefined && (typeof role !== 'string' || role.trim().length > 100)) return bad('role', 'role must be a role name or id.', 'A role such as Feature watercolour.');
  return {
    ok: true,
    issueKey: key.issueKey,
    days: days as number | undefined,
    lastDisplayDate: (dateRaw as string | undefined)?.trim(),
    lux: lux as number | undefined,
    hoursPerDay: hours as number | undefined,
    keepOriginal: keep,
    artwork: (art as string | undefined)?.trim(),
    role: (role as string | undefined)?.trim(),
  };
}

const rowOut = (x: solver.ObjectExposure, sc: solver.ScenarioFile) => {
  const t = totals(x);
  return {
    artwork: objectTitle(x.objectId, sc),
    objectId: x.objectId,
    allowanceLuxHours: x.allowanceLuxHours,
    historicalLuxHours: x.historicalLuxHours,
    committedLuxHours: x.committedLuxHours,
    proposedLuxHours: x.proposedLuxHours,
    totalLuxHours: t.total,
    remainingLuxHours: x.headroomLuxHours,
  };
};

export async function simulateExhibitionPlan(handlers: Handlers, payload: unknown): Promise<AnalyzeFailure | RequestError | SimulateActionSuccess> {
  const input = parseSimulateInput(payload);
  if (!input.ok) return input.error;
  const g = await readAuthoritative(handlers, input.issueKey);
  if (!g.ok) return g.failure;
  const { a, sc, editable, evidence } = g;

  // Role: by name or id; otherwise inferred from the artwork, otherwise the role at risk.
  let roleId: string | undefined;
  if (input.role) {
    const want = input.role.toLowerCase();
    const r = editable.roles.find((x) => x.id.toLowerCase() === want || x.label.toLowerCase() === want);
    if (!r) return reqError('IMPOSSIBLE_REQUEST', 'role', `${exhibitionName(editable.id, sc)} has no role "${input.role}".`, editable.roles.map((x) => x.label).join(', '));
    roleId = r.id;
  }
  // Artwork by name or id.
  let artworkId: string | undefined;
  if (input.artwork) {
    const want = input.artwork.toLowerCase();
    const all = [...new Set(editable.roles.flatMap((r) => r.eligibleObjectIds))];
    artworkId = all.find((id) => id.toLowerCase() === want || objectTitle(id, sc).toLowerCase() === want);
    if (!artworkId) return reqError('IMPOSSIBLE_REQUEST', 'artwork', `"${input.artwork}" is not an artwork that ${exhibitionName(editable.id, sc)} can show.`, all.map((id) => `${objectTitle(id, sc)} (${id})`).join(', '));
    if (!roleId) {
      const fits = editable.roles.filter((r) => r.eligibleObjectIds.includes(artworkId!));
      if (fits.length > 1) return reqError('AMBIGUOUS_INPUT', 'role', `${objectTitle(artworkId, sc)} could fill more than one role; say which.`, fits.map((r) => r.label).join(', '));
      roleId = fits[0]?.id;
    }
  }
  const start = evidenceInputs(sc, roleId);
  if (!start) return reqError('INVALID_SCENARIO', null, 'AFTERLIGHT could not determine the exhibition’s current plan, so nothing was simulated.');

  // Run length: days, or the last display day (inclusive). Both given and different = ambiguous.
  let days = input.days;
  if (input.lastDisplayDate) {
    const fromDate = dayDiff(editable.start, input.lastDisplayDate) + 1;
    if (fromDate < 1) return reqError('IMPOSSIBLE_REQUEST', 'lastDisplayDate', `${input.lastDisplayDate} is before ${exhibitionName(editable.id, sc)} opens (${editable.start}).`, `A date on or after ${editable.start}.`);
    if (days !== undefined && days !== fromDate) return reqError('AMBIGUOUS_INPUT', 'days', `${days} days and a last display day of ${input.lastDisplayDate} (${fromDate} days) disagree; give one.`, null);
    days = fromDate;
  }
  const isOriginal = artworkId === undefined || artworkId === start.artworkId;
  if (input.keepOriginal === true && !isOriginal) {
    return reqError('AMBIGUOUS_INPUT', 'keepOriginal', `Keeping the original (${objectTitle(start.artworkId, sc)}) and showing ${objectTitle(artworkId!, sc)} contradict each other.`, null);
  }
  const keepOriginal = input.keepOriginal ?? isOriginal;
  const defaults: string[] = [];
  if (days === undefined) defaults.push(`days (${start.days}, from the evidence)`);
  if (input.lux === undefined) defaults.push(`lux (${start.lux}, the current plan)`);
  if (input.hoursPerDay === undefined) defaults.push(`hoursPerDay (${start.hoursPerDay}, the exhibition's configured hours)`);
  const sim = simulate(sc, {
    days: days ?? start.days,
    lux: input.lux ?? start.lux,
    hoursPerDay: input.hoursPerDay ?? start.hoursPerDay,
    keepOriginal,
    artworkId: keepOriginal ? undefined : artworkId,
    roleId: start.roleId,
  });
  if (!sim.ok) return reqError(sim.code, sim.fields[0]?.field ?? null, sim.message);
  const best = a.result.alternatives[0] ?? null;

  const c = sim.exhibitionCheck;
  const used = c.performed ? new Set(c.decisions.flatMap((d) => d.assignments.flatMap((a) => (a.kind === 'single' ? [a.objectId] : a.kind === 'rotation' ? [a.firstObjectId, a.secondObjectId] : [])))) : new Set<string>();
  used.add(sim.input.artworkId);
  return {
    ok: true,
    kind: 'HYPOTHETICAL',
    summary: sim.summary,
    hypotheticalNotice: HYPOTHETICAL_NOTICE,
    evidence,
    museumRecords: 'SYNTHETIC',
    scenario: {
      exhibition: sim.exhibition,
      role: {
        label: sim.role.label,
        permittedLux: sim.role.permittedLux,
        permittedHours: sim.role.permittedHours,
        eligibleArtworks: sim.role.eligible.map((e) => `${e.name} (${e.id})`),
        originalArtwork: sim.role.originalArtworkId ? objectTitle(sim.role.originalArtworkId, sc) : null,
      },
      input: { ...sim.input, artwork: objectTitle(sim.input.artworkId, sc), defaultsFromEvidence: defaults },
    },
    status: sim.status,
    artworkOnlyLimit: {
      ...sim.objectLimit,
      meaning: `Exact arithmetic for ${sim.objectLimit.artwork} alone (its recorded history, its kept commitments and this run) against its configured allowance. It ignores every other artwork and rule, so it is a mathematical limit, not a verified exhibition plan.`,
    },
    fullExhibitionCheck: c.performed
      ? {
          performed: true,
          resolution: c.resolution,
          verifiedByIndependentCheck: c.verifiedFeasible,
          conflicts: c.conflicts,
          missingEvidence: c.missingEvidence,
          artworks: c.exposure.filter((x) => used.has(x.objectId)).map((x) => rowOut(x, sc)),
          preservedCommitments: c.preservedCommitments,
        }
      : { performed: false, reasons: c.reasons },
    verifiedLimits: sim.verifiedBoundaries,
    levels: {
      artworkBudgetCeiling: `artworkOnlyLimit: ${sim.objectLimit.artwork}'s own light budget, by exact arithmetic. Staying within it does NOT make the exhibition feasible.`,
      exhibitionFeasibility: c.performed
        ? `fullExhibitionCheck: this hypothetical plan checked against every artwork, reservation, loan condition, venue exclusion, continuous-display limit and schedule overlap: ${c.verifiedFeasible ? 'passes, and the independent verifier agrees' : c.resolution === 'INDETERMINATE' ? 'cannot be decided (missing evidence)' : 'fails'}.`
        : 'fullExhibitionCheck: not performed for these settings, so exhibition feasibility is unknown.',
      highestRankedVerifiedRecovery: best
        ? `highestRankedVerifiedRecovery: the solver's rank-1 plan for the actual evidence (not this hypothetical), independently verified. ${a.result.complete ? 'The search was complete.' : 'The search stopped early; better plans may exist.'} Independent verification confirms feasibility, not that no better plan exists.`
        : 'highestRankedVerifiedRecovery: none; no feasible plan was found for the actual evidence.',
    },
    highestRankedVerifiedRecovery: best
      ? { strategy: STRATEGY_LABEL[strategyOf(best, sc)], summary: strategyHeadline(best, sc), rank: 1, ofReturned: a.result.alternatives.length, searchComplete: a.result.complete }
      : null,
    comparedWithEvidence: sim.evidence,
    currentProposal: await currentProposal(handlers, editable.id, sc),
    notices: [HYPOTHETICAL_NOTICE, ...NOTICES],
  };
}

// ------------------------------------------------------------------ explain-recovery-choice

export type ExplainTopic = 'ranking' | 'commitments' | 'rejected' | 'limits' | 'all';

export function parseExplainInput(payload: unknown): { ok: true; issueKey: string | undefined; topic: ExplainTopic; strategy: Strategy | null } | { ok: false; message: string; field: string; accepted: string } {
  const key = parseAnalyzeInput(payload);
  if (!key.ok) return { ...key, field: 'issueKey', accepted: 'A Jira work item key such as KAN-1, or no key.' };
  const p = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const t = typeof p.topic === 'string' ? p.topic.trim().toLowerCase() : p.topic === undefined || p.topic === null || p.topic === '' ? 'all' : null;
  const topic = t === 'all' || t === 'ranking' || t === 'commitments' || t === 'rejected' || t === 'limits' ? t : null;
  if (!topic) return { ok: false, message: `topic ${JSON.stringify(p.topic)} is not recognised.`, field: 'topic', accepted: 'ranking, commitments, rejected, limits or all.' };
  let strategy: Strategy | null = null;
  if (p.strategy !== undefined && p.strategy !== null && p.strategy !== '') {
    if (typeof p.strategy !== 'string') return { ok: false, message: 'strategy must be text.', field: 'strategy', accepted: 'substitution, reduced illumination, shorter exhibition, rotation or combined changes.' };
    const s = p.strategy.trim().toLowerCase();
    const map: [RegExp, Strategy][] = [[/substitut/, 'substitution'], [/illumin|light|lux|dim/, 'illumination'], [/shorter|duration|days|length/, 'duration'], [/rotat/, 'rotation'], [/combin/, 'combined']];
    strategy = map.find(([re]) => re.test(s))?.[1] ?? null;
    if (!strategy) return { ok: false, message: `strategy ${JSON.stringify(p.strategy)} is not recognised.`, field: 'strategy', accepted: 'substitution, reduced illumination, shorter exhibition, rotation or combined changes.' };
  }
  return { ok: true, issueKey: key.issueKey, topic, strategy };
}

export async function explainRecoveryChoice(handlers: Handlers, payload: unknown) {
  const input = parseExplainInput(payload);
  if (!input.ok) return reqError('INVALID_INPUT', input.field, input.message, input.accepted);
  const g = await readAuthoritative(handlers, input.issueKey);
  if (!g.ok) return g.failure;
  const { a, sc, editable, evidence } = g;
  const r = a.result;
  const asReq = r.asRequested;
  const focus = focusObjectOf(asReq);
  const best = r.alternatives[0] ?? null;
  const want = (t: ExplainTopic) => input.topic === 'all' || input.topic === t;
  const parsed = solver.parseScenario(sc);

  const describe = (alt: Eval, rank: number) => {
    const st = strategyOf(alt, sc);
    const f = optionFacts(alt, st, asReq, sc, focus);
    return { rank, strategy: STRATEGY_LABEL[st], summary: strategyHeadline(alt, sc), keeps: f.keeps, costs: f.costs, resolution: alt.resolution };
  };

  // ---- ranking
  let ranking = null;
  if (want('ranking')) {
    const picks = curatedStrategies(r.alternatives, sc);
    const asked = input.strategy;
    const others = picks.filter((p) => p.rank !== 1 && (!asked || p.strategy === asked));
    const askedIdx = asked ? r.alternatives.findIndex((alt) => strategyOf(alt, sc) === asked) : -1;
    ranking = {
      rules: RANKING_RULES,
      recommended: best ? describe(best, 1) : null,
      comparisons: best ? others.map((p) => ({ ...describe(p.alt, p.rank), whyLower: rankingComparison(best, p.alt, sc) })) : [],
      askedStrategy: asked
        ? askedIdx === 0
          ? { strategy: STRATEGY_LABEL[asked], returned: true, rank: 1, whyLower: null }
          : askedIdx > 0
            ? { strategy: STRATEGY_LABEL[asked], returned: true, rank: askedIdx + 1, whyLower: best ? rankingComparison(best, r.alternatives[askedIdx]!, sc) : null }
            : { strategy: STRATEGY_LABEL[asked], returned: false, rank: null, whyLower: `No returned plan (the best ${r.alternatives.length} feasible plans) uses ${STRATEGY_LABEL[asked].toLowerCase()} alone; see the rejected reasons.` }
        : null,
      returnedPlans: r.alternatives.length,
    };
  }

  // ---- commitments
  let commitments = null;
  if (want('commitments') && parsed.ok) {
    const uses = new Map(parsed.scenario.fixedUses.filter((u) => u.reservationId).map((u) => [u.reservationId!, u]));
    const pres = (best ?? asReq)?.preservedCommitments ?? parsed.scenario.preserved;
    commitments = {
      statement: 'Locked and approved commitments in other exhibitions are fixed: no AFTERLIGHT plan can move, shorten or cancel them. Their future exposure counts against each artwork’s allowance.',
      protected: pres.map((p) => {
        const res = sc.reservations.find((x) => x.id === p.reservationId);
        const u = uses.get(p.reservationId);
        return {
          exhibition: exhibitionName(p.exhibitionId, sc),
          exhibitionId: p.exhibitionId,
          artwork: objectTitle(p.objectId, sc),
          objectId: p.objectId,
          status: p.status,
          start: res?.start ?? null,
          days: res?.days ?? null,
          lux: res?.lux ?? null,
          hoursPerDay: res?.hoursPerDay ?? null,
          futureLuxHours: u ? toLuxHours(u.q as MicroLuxHours) : null,
        };
      }),
      replacedByEveryPlan: parsed.scenario.replacedReservationIds.map((id) => {
        const res = sc.reservations.find((x) => x.id === id);
        return { reservationId: id, exhibition: res ? exhibitionName(res.exhibitionId, sc) : null, artwork: res ? objectTitle(res.objectId, sc) : null, status: res?.status ?? null };
      }),
      replacedMeaning: `Reservations of ${exhibitionName(editable.id, sc)} itself are proposals that each plan replaces (never counted twice).`,
    };
  }

  // ---- rejected
  let rejected = null;
  if (want('rejected')) {
    const groups = new Map<string, { reason: string; code: string; artwork: string | null; candidatesCovered: number; examples: number }>();
    for (const sample of r.rejectedSamples) {
      for (const v of sample.violations) {
        const k = `${v.code}|${v.objectId ?? ''}|${v.exhibitionIds.join(',')}`;
        const g0 = groups.get(k) ?? { reason: humanize(v.message, sc), code: v.code, artwork: v.objectId ? objectTitle(v.objectId, sc) : null, candidatesCovered: 0, examples: 0 };
        g0.candidatesCovered += sample.candidatesCovered;
        g0.examples += 1;
        groups.set(k, g0);
      }
    }
    rejected = {
      requestedPlan: asReq
        ? { resolution: asReq.resolution, reasons: asReq.violations.filter((v) => v.severity === 'blocking').map((v) => ({ code: v.code, artwork: v.objectId ? objectTitle(v.objectId, sc) : null, excessLuxHours: v.excessLuxHours ?? null, description: humanize(v.message, sc) })) }
        : null,
      counts: { candidatesSearched: r.searchSpaceSize, feasible: r.counts.allResolved + r.counts.changeOnly, rejected: r.counts.rejected, insufficientEvidence: r.counts.indeterminate },
      rejectedReasons: [...groups.values()].sort((x, y) => y.candidatesCovered - x.candidatesCovered).slice(0, 8),
      sampleNote: `Reasons come from up to ${r.rejectedSamples.length} recorded samples of rejected branches; "candidatesCovered" counts the candidate plans each sampled branch rules out.`,
      insufficientEvidence: r.indeterminateSamples.slice(0, 5).map((e) => ({
        summary: strategyHeadline(e, sc),
        reasons: e.violations.filter((v) => v.severity === 'indeterminate').map((v) => humanize(v.message, sc)),
      })),
      complete: r.complete,
    };
  }

  // ---- limits: mathematical ceiling for the artwork at risk vs verified exhibition feasibility
  let limits = null;
  if (want('limits')) {
    const st = evidenceInputs(sc);
    const sim = st ? simulate(sc, st) : null;
    if (sim && sim.ok) {
      const o = sim.objectLimit;
      limits = {
        artwork: o.artwork,
        objectId: o.objectId,
        atSettings: { days: sim.input.days, lux: sim.input.lux, hoursPerDay: sim.input.hoursPerDay },
        artworkBudgetCeiling: {
          meaning: `Exact arithmetic for ${o.artwork} alone: allowance minus recorded history minus kept commitments. It ignores every other artwork and rule.`,
          allowanceLuxHours: o.allowanceLuxHours,
          historicalLuxHours: o.historicalLuxHours.upper,
          committedLuxHours: o.committedLuxHours,
          maxDaysAtLux: o.boundaries.maxDaysAtLux,
          maxLuxByAllowance: o.boundaries.maxLuxByAllowance,
          maxLuxForDays: o.boundaries.maxLuxForDays,
          maxLuxLimitedBy: o.boundaries.maxLuxLimitedBy,
          note: o.boundaries.note,
        },
        exhibitionFeasibility: {
          meaning: 'The full engine check over every artwork, reservation, loan condition, venue exclusion, continuous-display limit and schedule overlap, confirmed by the independent verifier. Only permitted lighting levels and hours are checked.',
          longestVerifiedRunAtLux: sim.verifiedBoundaries.longestVerifiedRunAtLux,
          highestPermittedLuxForDays: sim.verifiedBoundaries.highestPermittedLuxForDays,
          scanComplete: sim.verifiedBoundaries.scanComplete,
          note: sim.verifiedBoundaries.note,
        },
        warning: 'A run within the artwork budget ceiling can still fail the exhibition check; only the exhibition check speaks for the whole exhibition.',
      };
    }
  }

  const summary =
    best && asReq
      ? `${best ? STRATEGY_LABEL[strategyOf(best, sc)] : ''} ranks first among ${r.alternatives.length} returned feasible plans for ${exhibitionName(editable.id, sc)}.${focus ? ` The requested plan fails for ${objectTitle(focus, sc)}.` : ''}`
      : best ? `${STRATEGY_LABEL[strategyOf(best, sc)]} ranks first.` : 'No feasible recovery plan was found, so there is no choice to explain.';

  return {
    ok: true as const,
    kind: 'EXPLANATION' as const,
    topic: input.topic,
    summary,
    evidence,
    museumRecords: 'SYNTHETIC' as const,
    search: {
      complete: r.complete,
      statement: r.statement,
      independentlyVerified: { checked: r.independentCheck.checked, agreed: r.independentCheck.agreed },
      meaning: 'complete = every candidate plan was examined, so the ranking covers all feasible plans. Independent verification re-checks each returned plan for feasibility; it does not prove that no better plan exists.',
    },
    ranking,
    commitments,
    rejected,
    limits,
    currentProposal: await currentProposal(handlers, editable.id, sc),
    notices: NOTICES,
  };
}
