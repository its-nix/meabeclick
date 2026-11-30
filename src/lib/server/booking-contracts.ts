/**
 * Shared contracts for the platform-completion work packages. Implementations
 * live in the modules named below; this file holds only types so that parallel
 * packages (intake, scheduling, delivery, preparation) agree on shapes.
 *
 * Migration numbers reserved (register each in migrations/list.ts):
 *   054  payment ledger hardening        (payments.ts / payments/confirmation.ts)
 *   055  booking intake                  (booking-intake.ts)
 *   056  booking schedule                (booking-schedule.ts) — also adds
 *        bookings_v2.series_id and bookings_v2.calendar_event_id
 *   057  lesson delivery after a report  (native-learning/delivery.ts)
 */

/** Bagrut mathematics level; null when not applicable (below grade 10) or unknown. */
export type BagrutUnits = 3 | 4 | 5;

/**
 * Family-reported learning context, captured by the booking questionnaire and
 * reused for every later booking of the same student. Every field is optional:
 * unknown stays null, never guessed. Implemented in booking-intake.ts.
 */
export interface LearnerIntake {
  studentId: number;
  /** Same grade vocabulary the booking form already uses. */
  grade: string | null;
  bagrutUnits: BagrutUnits | null;
  schoolTopics: string | null;
  difficulties: string | null;
  goals: string | null;
  upcomingExamDate: string | null; // YYYY-MM-DD
  upcomingExamNote: string | null;
  /** Google Drive links the family chose to share; never fetched automatically. */
  materialLinks: string[];
  updatedAt: string | null; // ISO
}

/**
 * Weekly series contract: every occurrence is its own bookings_v2 row (own
 * charge, own preparation job, own report), linked by bookings_v2.series_id.
 * Each occurrence becomes eligible for preparation within the configured window
 * (72 hours by default). The worker refreshes its evidence when claiming the job.
 */
export interface SeriesRequest {
  /** Number of weekly occurrences including the first, 1..12. */
  weeks: number;
}

export interface UpcomingBooking {
  bookingId: number;
  seriesId: number | null;
  studentId: number;
  studentName: string;
  teacherId: number | null;
  teacherName: string | null;
  start: string; // ISO
  durationMin: number;
  mode: 'online' | 'in-person' | null;
  status: 'confirmed' | 'cancelled';
  canCancel: boolean;
  canMove: boolean;
}

/** Tutor that would be assigned for a slot, shown before checkout. */
export interface AssignmentPreview {
  teacherId: number;
  teacherName: string;
  /** True when this is the student's existing tutor (continuity). */
  continuity: boolean;
}

/**
 * Cancellation/refund policy is NOT decided. Cancelling voids only unpaid
 * charges; a paid charge is flagged for manual owner review and never refunded
 * automatically.
 */
export type CancelOutcome =
  /** paidChargeIdsNeedingReview: paid charges, and unpaid ones the family claimed to have paid. */
  | { ok: true; voidedChargeIds: number[]; paidChargeIdsNeedingReview: number[] }
  | { ok: false; reason: 'not-found' | 'not-allowed' | 'already-cancelled' | 'started' };

export type MoveOutcome =
  | { ok: true; bookingId: number; start: string; teacherId: number | null }
  | { ok: false; reason: 'not-found' | 'not-allowed' | 'slot-taken' | 'started' | 'cancelled' };
