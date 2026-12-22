/**
 * AFTERLIGHT multi-exhibition model (scenario format v1).
 *
 * Decision support only. Allowances are institution-configured numbers; the
 * solver checks plans against them and never predicts damage or certifies safety.
 *
 * Dates are YYYY-MM-DD calendar days (UTC). A display window is
 * [start, start + days). Lux, hours and lux-hour inputs allow ≤ 3 decimals.
 */

export type ISODate = string;

export const SCENARIO_FORMAT = 'afterlight.scenario';
export const SCENARIO_VERSION = 1;

export interface ExposurePolicy {
  readonly id: string;
  readonly label: string;
  /** Configured cumulative allowance (lux-hours) for the policy period. */
  readonly allowanceLuxHours: number;
  readonly minLux?: number;
  readonly maxLux?: number;
  /** Longest single continuous display permitted (days). */
  readonly maxContinuousDays?: number;
  readonly provenance: 'synthetic' | 'institutional';
}

export interface CollectionObject {
  readonly id: string;
  readonly title: string;
  readonly policyId?: string;
  /** Institution asserts the historical records are complete. Otherwise history is unknown. */
  readonly exposureHistoryComplete: boolean;
}

/**
 * A past exposure. `measured` records are exact; `estimated` records carry an
 * uncertainty (± lux-hours). A record without lux-hours or the parameters to
 * compute them is missing data, never zero.
 */
export interface HistoricalExposure {
  readonly id: string;
  readonly objectId: string;
  readonly start: ISODate;
  readonly quality: 'measured' | 'estimated';
  readonly luxHours?: number;
  readonly lux?: number;
  readonly hoursPerDay?: number;
  readonly days?: number;
  readonly uncertaintyLuxHours?: number;
  /** Optional; when present it must equal the scenario's accounting period id. */
  readonly accountingPeriodId?: string;
}

export type LoanRestriction =
  | { readonly id: string; readonly objectId: string; readonly kind: 'EXCLUDED_VENUE'; readonly venueId: string; readonly note?: string }
  | { readonly id: string; readonly objectId: string; readonly kind: 'MAX_LUX'; readonly lux: number; readonly note?: string }
  | { readonly id: string; readonly objectId: string; readonly kind: 'MAX_DISPLAY_DAYS'; readonly days: number; readonly note?: string };

/** A period when the object cannot be displayed (treatment, transit, external loan…). */
export interface AvailabilityInterval {
  readonly id: string;
  readonly objectId: string;
  readonly kind: 'UNAVAILABLE';
  readonly start: ISODate;
  /** Last unavailable day, inclusive. */
  readonly endInclusive: ISODate;
  readonly reason: string;
}

export interface ExhibitionRole {
  readonly id: string;
  readonly label: string;
  readonly required: boolean;
  /** Eligible objects in curatorial preference order; this list defines eligible substitutions. */
  readonly eligibleObjectIds: readonly string[];
  /** Whether two eligible objects may share the role by rotating mid-run. */
  readonly allowRotation: boolean;
  /** Permitted illumination levels for this role (lux). */
  readonly luxOptions: readonly number[];
}

export type ExhibitionStatus = 'proposed' | 'approved' | 'locked';

export interface Exhibition {
  readonly id: string;
  readonly name: string;
  readonly venueId: string;
  readonly start: ISODate;
  /** Increments on every accepted change; change requests must name it (stale-input guard). */
  readonly revision: number;
  readonly status: ExhibitionStatus;
  /** Only proposed exhibitions may be editable; their reservations are replaced by the plan. */
  readonly editable: boolean;
  readonly requestedDays: number;
  readonly hoursPerDay: number;
  readonly minDays?: number;
  readonly dayStep?: number;
  readonly hoursPerDayOptions?: readonly number[];
  readonly roles: readonly ExhibitionRole[];
}

export type ReservationStatus = 'locked' | 'approved' | 'proposed' | 'cancelled';

export interface Reservation {
  readonly id: string;
  readonly lineageId: string;
  readonly revision: number;
  readonly objectId: string;
  readonly exhibitionId: string;
  readonly roleId: string;
  readonly status: ReservationStatus;
  readonly start: ISODate;
  readonly days: number;
  readonly lux: number;
  readonly hoursPerDay: number;
}

/** The changed commitment that triggered recovery (e.g. mapped from a Jira issue). */
export interface ChangeRequest {
  readonly id: string;
  readonly exhibitionId: string;
  /** Exhibition revision the requester saw. Rejected as stale if it no longer matches. */
  readonly baseRevision: number;
  readonly requestedDays?: number;
  readonly source?: string;
}

export interface SolverLimits {
  readonly maxNodes?: number;
  readonly timeLimitMs?: number;
  readonly topK?: number;
  readonly maxRejectedSamples?: number;
}

/**
 * The single accounting period this release supports. Every allowance is a budget for
 * this period; history must fall inside it and every display window must end inside it.
 * Records from other periods are rejected, never silently combined.
 */
export interface AccountingPeriod {
  readonly id: string;
  readonly label: string;
  readonly start: ISODate;
  readonly endInclusive: ISODate;
}

export interface ScenarioFile {
  readonly format: typeof SCENARIO_FORMAT;
  readonly version: typeof SCENARIO_VERSION;
  readonly synthetic: boolean;
  readonly label: string;
  readonly asOf: ISODate;
  readonly accountingPeriod: AccountingPeriod;
  readonly policies: readonly ExposurePolicy[];
  readonly objects: readonly CollectionObject[];
  readonly historicalExposure: readonly HistoricalExposure[];
  readonly loanRestrictions: readonly LoanRestriction[];
  readonly availability: readonly AvailabilityInterval[];
  readonly exhibitions: readonly Exhibition[];
  readonly reservations: readonly Reservation[];
  readonly changeRequest?: ChangeRequest | null;
  readonly solver?: SolverLimits;
}

// ---------------------------------------------------------------- decisions

export type CandidateAssignment =
  | { readonly roleId: string; readonly kind: 'single'; readonly objectId: string; readonly lux: number }
  | { readonly roleId: string; readonly kind: 'rotation'; readonly firstObjectId: string; readonly secondObjectId: string; readonly lux: number }
  | { readonly roleId: string; readonly kind: 'vacant' };

export interface ExhibitionDecision {
  readonly exhibitionId: string;
  readonly days: number;
  readonly hoursPerDay: number;
  readonly assignments: readonly CandidateAssignment[];
}

export interface CandidatePlan {
  /** Stable, human-readable id derived from the decisions. */
  readonly id: string;
  readonly decisions: readonly ExhibitionDecision[];
}

// ---------------------------------------------------------------- results

export type ViolationCode =
  | 'ALLOWANCE_EXCEEDED'
  | 'ALLOWANCE_UNKNOWN'
  | 'ALLOWANCE_UNCERTAIN'
  | 'MISSING_POLICY'
  | 'OVERLAPPING_ASSIGNMENT'
  | 'UNAVAILABLE'
  | 'EXCLUDED_VENUE'
  | 'LUX_OUT_OF_RANGE'
  | 'DURATION_EXCEEDED'
  | 'REQUIRED_ROLE_UNFILLED'
  | 'INELIGIBLE_OBJECT'
  /** The decision itself is malformed or outside what the scenario permits (see `decisionIssue`). */
  | 'INVALID_DECISION';

/** blocking → rejected. indeterminate → data missing/uncertain, decision cannot be relied upon. */
export interface ConstraintViolation {
  readonly code: ViolationCode;
  readonly severity: 'blocking' | 'indeterminate';
  readonly objectId?: string;
  readonly exhibitionIds: readonly string[];
  /** True when every use involved is a fixed (pre-existing) commitment. */
  readonly preExisting: boolean;
  readonly message: string;
  readonly excessLuxHours?: number;
  readonly decisionIssue?: DecisionIssueCode;
}

export type DecisionIssueCode =
  | 'MALFORMED'
  | 'UNKNOWN_EXHIBITION'
  | 'NOT_EDITABLE'
  | 'DUPLICATE_DECISION'
  | 'MISSING_DECISION'
  | 'INVALID_DURATION'
  | 'INVALID_HOURS'
  | 'UNKNOWN_ROLE'
  | 'DUPLICATE_ROLE'
  | 'MISSING_ROLE'
  | 'REQUIRED_ROLE_VACANT'
  | 'UNKNOWN_OBJECT'
  | 'INELIGIBLE_OBJECT'
  | 'ROTATION_NOT_ALLOWED'
  | 'ROTATION_SAME_OBJECT'
  | 'ROTATION_TOO_SHORT'
  | 'INVALID_LUX'
  | 'LUX_NOT_PERMITTED'
  | 'OUT_OF_PERIOD';

/** Structured reason a supplied decision cannot be evaluated as a plan. */
export interface DecisionIssue {
  readonly code: DecisionIssueCode;
  readonly path: string;
  readonly message: string;
}

/**
 * Exposure for one object, in four explicitly separate categories:
 *  historical  – actual past exposure recorded before asOf (interval when uncertain)
 *  committed   – future exposure from existing commitments the plan keeps (locked/approved/fixed)
 *  proposed    – exposure added by this plan's own decisions
 *  (a "revised proposed" figure is simply the `proposed` of an alternative plan,
 *   compared against the `proposed` of the as-requested plan)
 */
export interface ObjectExposure {
  readonly objectId: string;
  readonly allowanceLuxHours: number | null;
  /** [lower, upper]; upper null = unknown (missing data). */
  readonly historicalLuxHours: { readonly lower: number; readonly upper: number | null };
  /** Allowance − history: worst case uses the upper history bound. null = unknown. */
  readonly remainingLuxHours: { readonly worstCase: number | null; readonly bestCase: number | null };
  readonly committedLuxHours: number;
  readonly proposedLuxHours: number;
  readonly combinedLuxHours: number;
  /** Conservative headroom (worst case). null if unknown. */
  readonly headroomLuxHours: number | null;
}

export interface AssignmentChange {
  readonly exhibitionId: string;
  readonly roleId: string;
  readonly from: string;
  readonly to: string;
}

export interface PreservedCommitment {
  readonly reservationId: string;
  readonly lineageId: string;
  readonly status: ReservationStatus;
  readonly exhibitionId: string;
  readonly objectId: string;
}

/**
 * ALL_RESOLVED  – every constraint across every exhibition holds.
 * CHANGE_ONLY   – the plan's own decisions are valid, but pre-existing problems
 *                 in other exhibitions remain (locally feasible, not a full resolution).
 * REJECTED      – the plan's decisions violate a hard constraint.
 * INDETERMINATE – missing or uncertain data prevents a reliable decision.
 */
export type PlanResolution = 'ALL_RESOLVED' | 'CHANGE_ONLY' | 'REJECTED' | 'INDETERMINATE';

export interface ExhibitionOutcome {
  readonly exhibitionId: string;
  readonly affected: boolean;
  readonly status: 'ok' | 'violated' | 'indeterminate';
}

export interface RankKey {
  readonly durationShortfallDays: number;
  readonly changes: number;
  /** Minimum conservative headroom across objects used by the plan (lux-hours). */
  readonly minHeadroomLuxHours: number;
  /** Total exposure the plan itself adds (lux-hours); lower preserves more headroom overall. */
  readonly totalProposedLuxHours: number;
}

export interface PlanEvaluation {
  readonly plan: CandidatePlan;
  readonly resolution: PlanResolution;
  readonly resolvesAllAffectedExhibitions: boolean;
  readonly changedAssignments: readonly AssignmentChange[];
  readonly durationChanges: readonly { exhibitionId: string; requestedDays: number; plannedDays: number }[];
  readonly preservedCommitments: readonly PreservedCommitment[];
  readonly replacedReservationIds: readonly string[];
  readonly exposure: readonly ObjectExposure[];
  readonly violations: readonly ConstraintViolation[];
  readonly exhibitions: readonly ExhibitionOutcome[];
  readonly explanation: readonly string[];
  readonly rank: RankKey | null;
}

export type SolverStatus =
  | 'FEASIBLE_COMPLETE'
  | 'FEASIBLE_BOUNDED'
  | 'INFEASIBLE_PROVEN'
  | 'SEARCH_INCOMPLETE'
  | 'INDETERMINATE';

export interface RejectedSample {
  readonly partialPlanId: string;
  readonly candidatesCovered: number;
  readonly violations: readonly ConstraintViolation[];
  readonly explanation: readonly string[];
}

export interface SolverResult {
  readonly status: SolverStatus;
  readonly statement: string;
  readonly searchSpaceSize: number;
  readonly nodesVisited: number;
  readonly leavesEvaluated: number;
  readonly candidatesPrunedAsRejected: number;
  readonly complete: boolean;
  readonly stoppedBy: 'none' | 'maxNodes' | 'timeLimit';
  readonly elapsedMs: number;
  readonly counts: { readonly allResolved: number; readonly changeOnly: number; readonly indeterminate: number; readonly rejected: number };
  readonly asRequested: PlanEvaluation | null;
  readonly alternatives: readonly PlanEvaluation[];
  readonly indeterminateSamples: readonly PlanEvaluation[];
  readonly rejectedSamples: readonly RejectedSample[];
  readonly baselineViolations: readonly ConstraintViolation[];
  /** Every returned alternative (and the as-requested plan) re-checked by the independent reference verifier. */
  readonly independentCheck: IndependentCheck;
}

export interface IndependentCheck {
  readonly checked: number;
  readonly agreed: number;
  readonly disagreements: readonly { readonly planId: string; readonly production: string; readonly reference: string }[];
}

export interface ScenarioIssue {
  readonly code:
    | 'FORMAT'
    | 'TYPE'
    | 'DUPLICATE_ID'
    | 'DUPLICATE_REVISION'
    | 'INVALID_DATE'
    | 'INVALID_NUMBER'
    | 'UNKNOWN_REFERENCE'
    | 'RECORD_IN_FUTURE'
    | 'STALE_REVISION'
    | 'LOCKED_COMMITMENT_CHANGE'
    | 'INVALID_EDITABLE'
    | 'NOT_SYNTHETIC'
    /** A value or a derived total is outside the exactly supported numeric range. */
    | 'NUMERIC_RANGE'
    /** Data falls outside, or declares a different, accounting period. */
    | 'ACCOUNTING_PERIOD';
  readonly path: string;
  readonly message: string;
}
