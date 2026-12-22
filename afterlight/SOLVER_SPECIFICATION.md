# AFTERLIGHT solver specification (Stage 2A, updated 2026-12-21 16:30 IST after audit remediation)

**Scope.** A bounded, discrete, multi-exhibition planner. It checks candidate display plans against *configured* exposure allowances and scheduling rules. It does **not** predict physical damage, certify conservation safety or replace conservator judgment. Every dataset and number in this repository is **synthetic**.

Code: `engine/src/solver/` — `model.ts` (types), `scenario.ts` (parse, validate, normalize), `constraints.ts`, `plan.ts` (evaluation, ranking), `solve.ts` (search), `reference.ts` (independent checker).

## 1. Input: scenario file v1

The file is `{"format": "afterlight.scenario", "version": 1, "synthetic": true, …}`. Untrusted JSON goes through full runtime validation, and a file with any issue is refused as a whole. A file that is not explicitly synthetic is refused (`NOT_SYNTHETIC`).

| Entity | Key fields |
|---|---|
| ExposurePolicy | allowanceLuxHours, minLux?, maxLux?, maxContinuousDays?, provenance |
| CollectionObject | policyId?, exposureHistoryComplete |
| HistoricalExposure | measured or estimated; luxHours, or lux × hoursPerDay × days; uncertaintyLuxHours (required when estimated) |
| LoanRestriction | EXCLUDED_VENUE, MAX_LUX, MAX_DISPLAY_DAYS |
| AvailabilityInterval | UNAVAILABLE, start..endInclusive |
| Exhibition | venue, start, revision, status (proposed, approved or locked), editable, requestedDays, hoursPerDay, minDays?, dayStep?, hoursPerDayOptions?, roles |
| ExhibitionRole | required, eligibleObjectIds, allowRotation, luxOptions |
| Reservation | lineageId, revision, status (locked, approved, proposed or cancelled) |
| ChangeRequest | exhibitionId, baseRevision, requestedDays? |
| solver | maxNodes, timeLimitMs, topK, maxRejectedSamples |

**Accounting period (required).** `accountingPeriod: {id, label, start, endInclusive}`.
- Every allowance is a budget for this single period.
- History records must start inside the period. A record may declare `accountingPeriodId`, which must then match.
- Every exhibition window, reservation and change request must end inside the period.
- Anything else is rejected with `ACCOUNTING_PERIOD`. Data from different periods is never combined. Multi-period accounting is out of scope.

**Numeric bounds:**

| Quantity | Bound |
|---|---|
| lux | ≤ 100,000 |
| hours per day | ≤ 24 |
| days | ≤ 36,600 |
| lux-hours | ≤ 10⁹ |
| list length | ≤ 5,000 |
| roles | ≤ 50 |
| option lists | ≤ 50 entries |

In addition, a BigInt check proves that every reachable exposure total and the search-space size stay within `Number.MAX_SAFE_INTEGER`; otherwise the scenario is rejected with `NUMERIC_RANGE`. `parseScenario` never throws.

Validation issue codes: NUMERIC_RANGE, ACCOUNTING_PERIOD, FORMAT, TYPE, DUPLICATE_ID, DUPLICATE_REVISION, INVALID_DATE, INVALID_NUMBER (negative, non-finite or more than 3 decimals), UNKNOWN_REFERENCE, RECORD_IN_FUTURE, STALE_REVISION, LOCKED_COMMITMENT_CHANGE, INVALID_EDITABLE, NOT_SYNTHETIC.

## 2. Arithmetic and dates

- Exposure is held as exact integer micro-lux-hours, `lux × hours/day × days × 10⁶`. There is no floating-point drift.
- Days are UTC calendar days. A display window is half-open: `[start, start + days)`. Two windows overlap if and only if `aStart < bEnd && bStart < aEnd`, so adjacent windows do not conflict. An unavailability interval includes its end day.
- History is an interval `[lower, upper]`:
  - A measured record adds its value to both bounds.
  - An estimated record adds `value ± uncertainty`, with the lower bound clamped at 0.
  - A record that cannot be computed, or `exposureHistoryComplete: false`, gives `upper = unknown`.
- **Missing history is never treated as zero.**

## 3. Revisions and commitments

- **Latest revision wins.** Within a lineage only the highest revision counts, whatever order the records are listed in. A cancelled latest revision removes the lineage.
- **Locked commitments are immutable.** If a later revision changes or cancels a locked commitment, the file is refused with `LOCKED_COMMITMENT_CHANGE`. A locked commitment can never silently disappear. Every plan lists the commitments it preserves.
- **Change requests** must name the exhibition's current revision. Otherwise the file is refused with `STALE_REVISION`. A request against a locked or non-editable exhibition is refused.
- **Editable exhibitions:** only *proposed* ones can be editable. Their current reservations are replaced by the plan and listed in `replacedReservationIds`, so they are never double counted. All other effective reservations are fixed uses, and only their days from `asOf` onward count.

## 3a. Externally supplied decisions

`validateDecisions(s, raw)` runs at every trust boundary: `evaluatePlan`, proposal verification and the Forge resolver.

**What it requires:**
- exactly one decision for each editable exhibition, and none for any other exhibition (`UNKNOWN_EXHIBITION`, `NOT_EDITABLE`, `DUPLICATE_DECISION`, `MISSING_DECISION`)
- whole-number days within [minDays, requestedDays], with the window ending inside the accounting period (`INVALID_DURATION`, `OUT_OF_PERIOD`)
- hours per day from the exhibition's options (`INVALID_HOURS`)
- every role assigned exactly once, using `vacant` only for an optional role (`UNKNOWN_ROLE`, `DUPLICATE_ROLE`, `MISSING_ROLE`, `REQUIRED_ROLE_VACANT`)
- known, eligible objects (`UNKNOWN_OBJECT`, `INELIGIBLE_OBJECT`)
- finite lux from the role's options (`INVALID_LUX`, `LUX_NOT_PERMITTED`)
- rotations only where the role allows them, with two different objects and at least 2 days (`ROTATION_NOT_ALLOWED`, `ROTATION_SAME_OBJECT`, `ROTATION_TOO_SHORT`)
- well-formed structure (`MALFORMED`)

**If any check fails:** the result is `REJECTED`, with violations of code `INVALID_DECISION` and `rank: null`. No arithmetic runs on invalid input.

## 4. Hard constraints

| Code | Rule | Severity |
|---|---|---|
| ALLOWANCE_EXCEEDED | historyLower + committed + proposed > allowance | blocking |
| ALLOWANCE_UNKNOWN | history upper bound unknown | indeterminate |
| ALLOWANCE_UNCERTAIN | passes on the lower bound, fails on the upper bound | indeterminate |
| MISSING_POLICY | object has no allowance | indeterminate |
| OVERLAPPING_ASSIGNMENT | same object in two overlapping windows | blocking |
| EXCLUDED_VENUE, LUX_OUT_OF_RANGE, DURATION_EXCEEDED, UNAVAILABLE | policy, loan or availability rule | blocking |
| REQUIRED_ROLE_UNFILLED, INELIGIBLE_OBJECT | role rules (defence in depth behind §3a) | blocking |
| INVALID_DECISION | decision fails §3a (see `decisionIssue`) | blocking |

A LUX_OUT_OF_RANGE message names the rule that sets the cap, e.g. `loan restriction LR-…` or `policy POL-…`.

## 5. Candidate generation

Candidates are generated from the inputs, not hard-coded. The search tree levels, for each editable exhibition, are:
1. **days** — from requestedDays down to `minDays`, in steps of `dayStep`
2. **hours per day**
3. **for each role:**
   - every eligible single object × each lux option
   - every ordered rotation pair (a ≠ b; first object ⌈d/2⌉ days, second ⌊d/2⌋) × each lux option
   - vacant, if the role is optional

These levels combine shorter duration, different lux, substitution and rotation.

## 6. Search

- **Depth-first search with sound pruning.** Every blocking constraint is monotone: adding windows never removes a violation. So a partial plan with a blocking violation prunes its entire subtree. The pruned subtree's size, a product of the remaining levels, is added to the rejected count.
- **Completeness is checked exactly:** `complete ⇔ leaves evaluated + candidates pruned = search-space size`.
- **Leaf classification:**
  - INDETERMINATE if any touched object's allowance is undecidable.
  - Otherwise CHANGE_ONLY if problems that existed before the change remain in exhibitions the plan does not touch.
  - Otherwise ALL_RESOLVED.
- **Ranking is lexicographic and deterministic:**
  1. ALL_RESOLVED before CHANGE_ONLY
  2. smaller duration shortfall
  3. fewer changes
  4. larger minimum worst-case headroom on touched objects
  5. smaller total proposed exposure
  6. plan id, as a string
- **Change count per role** = max(objects added, objects removed), plus 1 if the form changed (single, rotation or vacant), plus 1 if lux changed. A changed hours-per-day counts 1 more. **Reversing a rotation** (A>B → B>A) counts 1, because it changes which object is shown when (audit P1-3). As a result, a substitution (1) ranks before a rotation (2). A one-day rotation is rejected because the second object would have an empty interval.
- **Limits.** The search stops at `maxNodes` or `timeLimitMs`; time is checked every 64 nodes. Defaults are **1,000,000 nodes / 2,000 ms**, chosen from the measurements in TEST_RESULTS.md. The Forge resolver also caps these server-side at ≤1,000,000 nodes, ≤5,000 ms and topK ≤50.

## 7. Statuses (never overstated)

| Status | Meaning |
|---|---|
| FEASIBLE_COMPLETE | Entire space searched; the first alternative is best under the ranking |
| FEASIBLE_BOUNDED | Feasible plans found but the search was cut off; better plans may exist |
| INFEASIBLE_PROVEN | Entire space searched; nothing satisfies the hard constraints and nothing is indeterminate |
| SEARCH_INCOMPLETE | Cut off before any feasible plan was found; this is **not** proof of infeasibility |
| INDETERMINATE | Entire space searched; no resolved plan, but some plans are blocked only by missing or uncertain data |

## 8. Output per plan (PlanEvaluation)

Each plan reports:
- the decisions and its id
- changed assignments
- preserved commitments
- per-object exposure: history interval, committed, proposed, combined, remaining (worst case and best case), headroom
- violations, including whether each one existed before the change
- the outcome for each exhibition
- `resolvesAllAffectedExhibitions`
- a text explanation
- the rank key

A SolverResult adds:
- the status and status statement
- counts and search statistics
- the evaluation of the plan as requested
- the top-K alternatives
- deduplicated rejected samples, each with the number of candidates it covers
- indeterminate samples
- problems that existed before the change

## 8a. Proposals (server-side)

`buildEvidence` records what a proposal depends on:
- workspace revision
- digest of the effective scenario
- accounting period
- exhibition revision
- requested days
- Jira issue key, due date and updated time

`verifyPlanForProposal` requires three things:
1. valid decisions
2. `ALL_RESOLVED` on a from-scratch evaluation
3. agreement from the reference verifier

`evidenceChanges` lists, in readable form, everything that changed since the snapshot. Lifecycle states are kept separate: PROPOSED → VERIFIED_AT_SAVE → (review and authorization happen outside AFTERLIGHT). A saved proposal is never a conservation approval.

### 8b. Evidence semantics (format 2, Stage 2B)

**Compared** (any difference makes a saved proposal STALE, and the message names the section and the ids):
- linked Jira issue identity and due date
- requested days
- editable exhibition id and revision
- accounting period id
- these scenario sections, item by item and keyed by `id`, with descriptive text removed:
  - asOf
  - accountingPeriod
  - policies
  - objects
  - historicalExposure
  - loanRestrictions
  - availability
  - exhibitions (incl. roles)
  - reservations

**Recorded only, never compared:**
- `workspaceRevision`
- `fullScenarioDigest`
- Jira `updated`, summary and status
- solver limits (verification does not search)
- descriptive fields: `label`, `title`, `name`, `reason`, `note`, `source`

**Failure handling.** Missing, malformed or Stage 2A evidence is reported as needing re-verification. It is never treated as unchanged.

**Proposal identity.** `proposalIdentity = digest(planId, decisionDigest)`.

## 9. Independent reference

`reference.ts` imports nothing from the production solver. It uses BigInt arithmetic and its own date maths, enumerates the full cartesian product with no pruning, and applies the same ranking. The tests compare it with production on the demo fixture and on 300 generated instances.

`referenceVerifyPlan(file, decisions)` uses the same independent code to check a single supplied plan. It confirms the structure by matching each assignment against the role's own enumerated options, then classifies the plan. Every `solve()` result carries `independentCheck`: the as-requested plan and each alternative, re-checked by the reference. On the demo, 26 of 26 agree.
