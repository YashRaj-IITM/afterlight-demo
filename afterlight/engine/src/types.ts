/**
 * AFTERLIGHT domain types.
 *
 * Decision-support only: these values describe configured institutional
 * allowances and planned exposure. They do not model or predict physical
 * damage and never certify conservation safety.
 *
 * Dates are calendar dates in ISO 8601 form (YYYY-MM-DD), interpreted as UTC
 * days. A window is [start, start + days): `start` inclusive, end exclusive.
 * All lux, hours and lux-hour inputs accept at most 3 decimal places.
 */

export type ISODate = string;

export interface ObjectRestrictions {
  /** Venues where this object may not be shown (e.g. loan conditions). */
  readonly excludedVenueIds?: readonly string[];
  /** First date the object may be on display. */
  readonly availableFrom?: ISODate;
  /** Last date (inclusive) the object may be on display. */
  readonly availableUntil?: ISODate;
  /** Object-specific maximum illuminance in lux. */
  readonly maxLux?: number;
}

export interface CollectionObject {
  readonly id: string;
  readonly title: string;
  /** Exposure policy that applies. Missing means the object cannot be assessed. */
  readonly policyId?: string;
  /**
   * Whether the institution asserts that the exposure records for this object
   * are complete. When false, historical exposure is unknown (the records are
   * only a lower bound). An object with no records is zero ONLY when this is true.
   */
  readonly exposureHistoryComplete: boolean;
  readonly restrictions?: ObjectRestrictions;
}

export interface ExposurePolicy {
  readonly id: string;
  readonly label: string;
  /** Configured cumulative allowance in lux-hours for the policy period. */
  readonly allowanceLuxHours: number;
  /** Maximum illuminance in lux allowed under this policy. */
  readonly maxLux?: number;
  /** Provenance of the values. Stage 1 data must be 'synthetic'. */
  readonly provenance: 'synthetic' | 'institutional';
}

/**
 * A past exposure. Either a measured `luxHours` value, or parameters from
 * which it can be computed (lux × hoursPerDay × days). A record with neither
 * is incomplete; it is NEVER treated as zero.
 */
export interface ExposureRecord {
  readonly id: string;
  readonly objectId: string;
  readonly start: ISODate;
  readonly luxHours?: number;
  readonly lux?: number;
  readonly hoursPerDay?: number;
  readonly days?: number;
}

export interface Exhibition {
  readonly id: string;
  readonly name: string;
  readonly venueId: string;
}

export type ReservationStatus = 'confirmed' | 'tentative' | 'cancelled';

/**
 * A future commitment of an object. Revisions of the same commitment share a
 * `lineageId`; only the highest `revision` is effective. A cancelled latest
 * revision withdraws the whole lineage.
 */
export interface Reservation {
  readonly id: string;
  readonly lineageId: string;
  readonly revision: number;
  readonly objectId: string;
  readonly exhibitionId: string;
  readonly status: ReservationStatus;
  readonly start: ISODate;
  readonly days: number;
  readonly lux: number;
  readonly hoursPerDay: number;
}

export interface DayRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

/** Bounded search space for one exhibition. */
export interface ExhibitionRequirement {
  readonly exhibitionId: string;
  readonly start: ISODate;
  readonly requiredObjectIds: readonly string[];
  readonly optionalObjectIds: readonly string[];
  readonly dayOptions: DayRange;
  readonly preferredDays: number;
  readonly hoursPerDayOptions: readonly number[];
  readonly luxOptions: readonly number[];
  /** Reservation lineages this exhibition plan supersedes (e.g. its own earlier proposal). */
  readonly replacesLineageIds?: readonly string[];
}

export interface Placement {
  readonly objectId: string;
  readonly lux: number;
}

export interface CandidatePlan {
  readonly id: string;
  readonly exhibitionId: string;
  readonly start: ISODate;
  readonly days: number;
  readonly hoursPerDay: number;
  readonly placements: readonly Placement[];
  readonly replacesLineageIds: readonly string[];
}

export type ViolationCode =
  | 'UNKNOWN_OBJECT'
  | 'MISSING_POLICY'
  | 'MISSING_EXPOSURE_DATA'
  | 'ALLOWANCE_EXCEEDED'
  | 'ALLOWANCE_EXCEEDED_LOWER_BOUND'
  | 'BUDGET_EXHAUSTED'
  | 'LUX_LIMIT'
  | 'VENUE_RESTRICTED'
  | 'OUTSIDE_AVAILABILITY'
  | 'SCHEDULE_OVERLAP'
  | 'RESERVATION_CONFLICT';

/**
 * blocking: the plan is rejected.
 * indeterminate: data is missing; the plan cannot be assessed (not feasible).
 * warning: pre-existing data problem worth review; does not block.
 */
export type ViolationSeverity = 'blocking' | 'indeterminate' | 'warning';

export interface ConstraintViolation {
  readonly code: ViolationCode;
  readonly severity: ViolationSeverity;
  readonly objectId?: string;
  readonly message: string;
  /** Lux-hours beyond the remaining allowance, when applicable. */
  readonly excessLuxHours?: number;
}

export interface ObjectBudget {
  readonly objectId: string;
  readonly allowanceLuxHours: number | null;
  readonly historicalLuxHours: number | null;
  readonly remainingLuxHours: number | null;
  readonly reservedFutureLuxHours: number;
  readonly proposedLuxHours: number;
  readonly combinedLuxHours: number;
  /** remaining − combined; negative means a conflict. null if unknown. */
  readonly headroomLuxHours: number | null;
}

export type PlanStatus = 'feasible' | 'rejected' | 'indeterminate';

export interface PlanEvaluation {
  readonly planId: string;
  readonly status: PlanStatus;
  readonly violations: readonly ConstraintViolation[];
  readonly budgets: readonly ObjectBudget[];
  /** Human-readable explanation lines (one per non-warning violation, or a feasibility note). */
  readonly explanation: readonly string[];
}

export interface Dataset {
  readonly asOf: ISODate;
  readonly objects: readonly CollectionObject[];
  readonly policies: readonly ExposurePolicy[];
  readonly exposureRecords: readonly ExposureRecord[];
  readonly exhibitions: readonly Exhibition[];
  readonly reservations: readonly Reservation[];
}

export interface InputIssue {
  readonly code:
    | 'DUPLICATE_ID'
    | 'DUPLICATE_REVISION'
    | 'INVALID_DATE'
    | 'NEGATIVE_VALUE'
    | 'NON_FINITE_VALUE'
    | 'EXCESS_PRECISION'
    | 'INVALID_INTEGER'
    | 'INVALID_RANGE'
    | 'UNKNOWN_REFERENCE'
    | 'RECORD_IN_FUTURE'
    | 'EMPTY_OPTIONS';
  readonly path: string;
  readonly message: string;
}
