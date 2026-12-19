import { meetUrl, type LessonMode } from '../../../frontend/lib/shared/lesson-mode.ts';
import { planFor } from '../../../frontend/lib/shared/plans.ts';
import { SUBJECT } from '../subjects.ts';
import type { AssignmentPreview, CancelOutcome, MoveOutcome, UpcomingBooking } from './booking-contracts.ts';
import { bookingInstant, bookingInterval, bookingIso, handle, inTransaction } from './db.ts';
import {
  accountForStudent, cancelBooking as markCancelled, learnerSlotTaken, lessonTeacher, readBookingsFor,
  type TeacherRow,
} from './entities.ts';
import type { FamilyIdentity } from './family-auth.ts';
import { assignTutor, type Assignment, calendarBusyAround, calendarWindowFits, tutorsToAsk } from './tutor-assign.ts';
import { bookingCandidatesFor, heldCandidates, type Candidates } from './tutor-candidates.ts';
import { tutorDay, type TutorCalendar } from './tutor-day.ts';
import { buildBookingWindow, clashes, pickTutor, tutorSlots, unionSlots, withinHours, type Slot, type TutorDay } from './tutor-slots.ts';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

function exactStartMs(value: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return NaN;
  return bookingInstant(value) === bookingInstant(new Date(ms).toISOString()) ? ms : NaN;
}

type AssignmentRequest = {
  studentId: number | null;
  accountId: number | null;
  start: string;
  durationMin: number;
  mode: LessonMode | null;
};

/** `byTutor`: the tutor themself is booking by hand (see assignTutor). */
export function assignBooking(
  candidates: Candidates, start: string, end: string, calendar: Map<number, TutorCalendar>,
  studentId: number | null, byTutor = false,
): Assignment {
  if (studentId !== null && learnerSlotTaken(studentId, start, end)) {
    return { tutor: null, tutorBusy: false };
  }
  // One day per tutor: the filters below would otherwise each read the bookings again.
  const days = new Map<number, TutorDay>();
  const dayOf = (tutor: TeacherRow) => {
    let day = days.get(tutor.id);
    if (!day) days.set(tutor.id, day = tutorDay(tutor, calendar.get(tutor.id), readBookingsFor(tutor.id, start, end)));
    return day;
  };
  const inside = candidates.tutors.filter(tutor => withinHours(dayOf(tutor), start, end));
  const eligible = (inside.length ? inside : candidates.tutors).filter(tutor =>
    calendar.has(tutor.id) && !clashes(dayOf(tutor), start, end));
  if (!eligible.length) {
    return { tutor: null, tutorBusy: assignTutor(candidates, start, end, calendar, undefined, byTutor).tutorBusy };
  }
  return assignTutor({ ...candidates, tutors: eligible }, start, end, calendar, undefined, byTutor);
}

export async function previewAssignment(input: AssignmentRequest): Promise<AssignmentPreview | null> {
  const { studentId, durationMin } = input;
  let { accountId } = input;
  const startMs = exactStartMs(input.start);
  const endMs = startMs + durationMin * MINUTE_MS;
  if (!planFor(durationMin) || !calendarWindowFits(startMs, endMs)) return null;
  if (studentId !== null) {
    const owner = accountForStudent(studentId);
    if (!owner || (accountId !== null && owner.id !== accountId)) return null;
    accountId = owner.id;
  }

  const start = new Date(startMs).toISOString();
  const end = new Date(endMs).toISOString();
  const candidates = bookingCandidatesFor(studentId, accountId, SUBJECT);
  const calendar = await calendarBusyAround(tutorsToAsk(candidates), start, end);
  const { tutor } = assignBooking(bookingCandidatesFor(studentId, accountId, SUBJECT), start, end, calendar, studentId);
  return tutor && { teacherId: tutor.id, teacherName: tutor.name, continuity: candidates.studentTutorId === tutor.id };
}

function bookingStartsAfter(start: string, now: Date): boolean {
  const instant = bookingInstant(start);
  const boundary = bookingInstant(now.toISOString());
  return instant !== null && boundary !== null && instant > boundary;
}

export function cancellationPolicy(
  booking: Pick<UpcomingBooking, 'start' | 'status'>, now: Date,
): { allowed: boolean; feeAgorot: number } {
  // The cancellation window and fee are pending an owner decision.
  return { allowed: booking.status === 'confirmed' && bookingStartsAfter(booking.start, now), feeAgorot: 0 };
}

type UpcomingRow = Omit<UpcomingBooking, 'mode' | 'meetUrl' | 'durationMin' | 'canCancel' | 'canMove'> & {
  mode: LessonMode | null;
  meetUrl: string | null;
  durationMin: number | null;
  end: string;
};

function durationOf(booking: Pick<UpcomingRow, 'durationMin' | 'start' | 'end'>) {
  if (booking.durationMin === null) return bookingInterval(booking.start, booking.end);
  const ms = booking.durationMin * MINUTE_MS;
  return { ms, wholeMilliseconds: Number.isSafeInteger(ms) };
}

export function listUpcomingForAccount(accountId: number): UpcomingBooking[] {
  const now = new Date();
  const rows = handle().prepare(`
    SELECT b.id AS bookingId, b.start, b."end", b.duration AS durationMin,
      b.mode, b.status, s.id AS studentId, s.name AS studentName, t.id AS teacherId, t.name AS teacherName,
      t.meet_url AS meetUrl
    FROM students_v2 s JOIN bookings_v2 b ON b.student_id = s.id
    LEFT JOIN teachers t ON t.id = b.teacher_id
    WHERE s.account_id = ? AND b.status IN ('confirmed', 'cancelled')
      AND booking_instant(b.start) > booking_instant(?)
    ORDER BY booking_instant(b.start), b.id
  `).all(accountId, now.toISOString()) as UpcomingRow[];
  return rows.map(({ end, ...booking }) => {
    const duration = durationOf({ ...booking, end });
    return {
      ...booking,
      start: bookingIso(booking.start)!,
      durationMin: duration.ms / MINUTE_MS,
      mode: booking.mode === 'in_person' ? 'in-person' : booking.mode,
      meetUrl: booking.mode === 'online' ? meetUrl(booking.meetUrl) : null,
      canCancel: cancellationPolicy(booking, now).allowed,
      canMove: booking.status === 'confirmed' && duration.wholeMilliseconds && duration.ms > 0,
    };
  });
}

type BookingAction = { bookingId: number; accountId: number; actor: FamilyIdentity };
type ScopedBooking = Pick<UpcomingRow, 'studentId' | 'start' | 'end' | 'status' | 'teacherId' | 'durationMin'> & {
  calendarEventId: string | null;
  occurrenceStart: string;
  isSelf: number;
  subject: string | null;
};

function scopedBooking({ bookingId, accountId }: BookingAction): ScopedBooking | undefined {
  return handle().prepare(`
    SELECT s.id AS studentId, a.is_self AS isSelf, b.start, b."end", b.status,
      COALESCE(b.calendar_occurrence_start, b.start) AS occurrenceStart, b.calendar_event_id AS calendarEventId, b.teacher_id AS teacherId, b.duration AS durationMin, e.subject
    FROM bookings_v2 b
    JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id
    LEFT JOIN enrollments e ON e.id = b.enrollment_id AND e.student_id = s.id
    WHERE b.id = ? AND a.id = ?
  `).get(bookingId, accountId) as ScopedBooking | undefined;
}

function calendarOccurrence(booking: ScopedBooking) {
  return booking.calendarEventId
    ? { eventId: booking.calendarEventId, start: bookingIso(booking.occurrenceStart) ?? booking.occurrenceStart }
    : undefined;
}

function isPayer(booking: ScopedBooking, { actor, accountId }: BookingAction): boolean {
  return actor.kind === 'account' ? actor.id === accountId : booking.isSelf === 1 && actor.id === booking.studentId;
}

export function cancelBooking(input: BookingAction): CancelOutcome {
  return inTransaction(() => {
    const booking = scopedBooking(input);
    if (!booking) return { ok: false, reason: 'not-found' };
    if (!isPayer(booking, input)) return { ok: false, reason: 'not-allowed' };
    if (booking.status === 'cancelled') return { ok: false, reason: 'already-cancelled' };
    const now = new Date();
    if (!bookingStartsAfter(booking.start, now)) return { ok: false, reason: 'started' };
    if (!cancellationPolicy(booking, now).allowed) return { ok: false, reason: 'not-allowed' };

    markCancelled(input.bookingId);
    const db = handle();
    // Only unpaid, unclaimed charges are voided. A family's pending "I paid"
    // claim may mean money was sent, so it stays for the tutor to review.
    const voided = db.prepare(`
      UPDATE payments SET status = 'void'
      WHERE booking_id = ? AND status = 'owed' AND claimed_at IS NULL RETURNING id
    `).all(input.bookingId) as { id: number }[];
    const audit = db.prepare(`
      INSERT INTO payment_events (payment_id, from_status, to_status, source, created_at)
      VALUES (?, 'owed', 'void', 'family', ?)
    `);
    const at = now.toISOString();
    for (const row of voided) audit.run(row.id, at);
    const paid = db.prepare(`
      SELECT id FROM payments WHERE booking_id = ?
        AND (status = 'paid' OR (status = 'owed' AND claimed_at IS NOT NULL)) ORDER BY id
    `).all(input.bookingId) as { id: number }[];
    return {
      ok: true,
      voidedChargeIds: voided.map(row => row.id).sort((a, b) => a - b),
      paidChargeIdsNeedingReview: paid.map(row => row.id),
    };
  });
}

type MoveRequest = BookingAction & { newStart: string };
type MoveFailure = Extract<MoveOutcome, { ok: false }>['reason'];

function moveDenial(booking: ScopedBooking, input: BookingAction, startMs?: number): MoveFailure | null {
  if (!isPayer(booking, input)) return 'not-allowed';
  if (booking.status === 'cancelled') return 'cancelled';
  if (booking.status !== 'confirmed') return 'not-allowed';
  const now = new Date();
  if (!bookingStartsAfter(booking.start, now) || (startMs !== undefined && startMs <= +now)) return 'started';
  return null;
}

function moveCandidates(booking: ScopedBooking, accountId: number) {
  const { tutors } = bookingCandidatesFor(booking.studentId, accountId, booking.subject ?? SUBJECT);
  const original = lessonTeacher(booking.teacherId);
  const preferred = original?.active ? [original] : [];
  const all = [...new Map([...preferred, ...tutors].map(t => [t.id, t])).values()];
  return { preferred, tutors, all };
}

// Read local conflicts synchronously so the final move can recheck them inside its transaction.
function moveSchedule(candidates: ReturnType<typeof moveCandidates>, calendar: Map<number, TutorCalendar>,
  studentId: number, bookingId: number, from: string, to: string) {
  const days = new Map(candidates.all.map(t => [t.id,
    tutorDay(t, calendar.get(t.id), readBookingsFor(t.id, from, to, bookingId))]));
  const dayOf = (t: { id: number }) => days.get(t.id)!;
  const tutorFor = (start: string, end: string) => {
    if (learnerSlotTaken(studentId, start, end, bookingId)) return null;
    return pickTutor(candidates.preferred, start, end, dayOf)
      ?? pickTutor(candidates.tutors, start, end, dayOf);
  };
  return { days, tutorFor };
}

export async function moveAvailability(input: BookingAction): Promise<
  { ok: true; slots: Slot[] } | { ok: false; reason: MoveFailure }
> {
  const booking = scopedBooking(input);
  if (!booking) return { ok: false, reason: 'not-found' };
  const denied = moveDenial(booking, input);
  if (denied) return { ok: false, reason: denied };
  const duration = durationOf(booking);
  const minutes = duration.ms / MINUTE_MS;
  if (!duration.wholeMilliseconds || !planFor(minutes)) return { ok: false, reason: 'not-allowed' };

  const { days, timeMin, timeMax } = buildBookingWindow();
  if (!timeMin || !timeMax) return { ok: true, slots: [] };
  const candidates = moveCandidates(booking, input.accountId);
  const calendar = await calendarBusyAround(candidates.all, timeMin, timeMax, calendarOccurrence(booking));
  const schedule = moveSchedule(candidates, calendar, booking.studentId, input.bookingId,
    new Date(Date.parse(timeMin) - DAY_MS).toISOString(), timeMax);
  const slots = unionSlots([...schedule.days.values()].map(day => tutorSlots(days, day, minutes)));
  return { ok: true, slots: slots.filter(slot => Date.parse(slot.start) > Date.now()
    && Date.parse(slot.start) !== Date.parse(booking.start) && schedule.tutorFor(slot.start, slot.end)) };
}

export async function moveBooking(input: MoveRequest): Promise<MoveOutcome> {
  const original = scopedBooking(input);
  if (!original) return { ok: false, reason: 'not-found' };
  const startMs = exactStartMs(input.newStart);
  const duration = durationOf(original);
  const endMs = startMs + duration.ms;
  if (!duration.wholeMilliseconds || !calendarWindowFits(startMs, endMs)) return { ok: false, reason: 'not-allowed' };
  const denied = moveDenial(original, input, startMs);
  if (denied) return { ok: false, reason: denied };
  const { bookingId, accountId } = input;
  const start = new Date(startMs).toISOString();
  if (bookingInstant(original.start) === bookingInstant(start)) return { ok: true, bookingId, start, teacherId: original.teacherId };
  const end = new Date(endMs).toISOString();

  const candidates = moveCandidates(original, accountId);
  const calendar = await calendarBusyAround(candidates.all, start, end, calendarOccurrence(original));

  return inTransaction(() => {
    const booking = scopedBooking(input);
    if (!booking) return { ok: false, reason: 'not-found' };
    const denied = moveDenial(booking, input, startMs);
    if (denied) return { ok: false, reason: denied };
    // Do not overwrite a move that completed while the calendars were read.
    if (booking.start !== original.start || booking.teacherId !== original.teacherId) {
      return { ok: false, reason: 'slot-taken' };
    }

    const schedule = moveSchedule(candidates, calendar, booking.studentId, bookingId,
      new Date(startMs - DAY_MS).toISOString(), new Date(Date.parse(end) + DAY_MS).toISOString());
    const tutor = schedule.tutorFor(start, end);
    if (!tutor) return { ok: false, reason: 'slot-taken' };

    const db = handle();
    db.prepare(`UPDATE bookings_v2 SET start = ?, "end" = ?, teacher_id = ? WHERE id = ?`)
      .run(start, end, tutor.id, bookingId);
    db.prepare(`
      UPDATE native_lesson_jobs
      SET snapshot = CASE state WHEN 'queued' THEN json_set(snapshot, '$.start', ?, '$.teacherId', ?)
                                ELSE json_set(snapshot, '$.start', ?) END,
          updated_at = CASE WHEN state = 'failed' AND retry_at IS NULL THEN updated_at ELSE ? END
      WHERE booking_id = ? AND state != 'cancelled'
    `).run(start, tutor.id, start, new Date().toISOString(), bookingId);
    return { ok: true, bookingId, start, teacherId: tutor.id };
  });
}
