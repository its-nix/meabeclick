import { israelDay, israelTime } from '../dates.ts';
import type { LessonMode } from '../lesson-mode.ts';
import { planFor } from '../plans.ts';
import { SUBJECT } from '../subjects.ts';
import { minutesOf } from '../teaching-hours.ts';
import type { AssignmentPreview, CancelOutcome, MoveOutcome, SeriesRequest, UpcomingBooking } from './booking-contracts.ts';
import type { BusyInterval } from './calendar.ts';
import { bookingInstant, bookingInterval, bookingIso, handle, inTransaction } from './db.ts';
import {
  accountForStudent, cancelBooking as markCancelled, getTeacher, learnerSlotTaken, lessonTeacher, readBookingsFor, reserveBooking, slotTakenFor,
} from './entities.ts';
import type { FamilyIdentity } from './family-auth.ts';
import { assignTutor, calendarBusyAround, calendarWindowFits, tutorsToAsk } from './tutor-assign.ts';
import { bookingCandidatesFor, heldCandidates, type Candidates } from './tutor-candidates.ts';
import { buildBookingWindow, clashes, ilMinutesToUTC, pickTutor, tutorSlots, unionSlots, withinHours, type Slot } from './tutor-slots.ts';
import { teachingHours } from './tutor-settings.ts';

type SeriesReservation = Omit<Parameters<typeof reserveBooking>[0], 'end' | 'durationMin' | 'teacherId'>
  & SeriesRequest & { durationMin: number; teacherId: number };
type SeriesOutcome =
  | { ok: true; seriesId: number; bookingIds: number[] }
  | { ok: false; conflictDate: string };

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
  weeks?: number;
};

export function seriesWindowFits(startMs: number, durationMin: number, weeks: number): boolean {
  const lastEndMs = startMs + (weeks - 1) * 7 * DAY_MS + durationMin * MINUTE_MS;
  return calendarWindowFits(startMs, lastEndMs);
}

export async function previewAssignment(input: AssignmentRequest): Promise<AssignmentPreview | null> {
  const { studentId, durationMin } = input;
  let { accountId } = input;
  const startMs = exactStartMs(input.start);
  if (!planFor(durationMin) || !seriesWindowFits(startMs, durationMin, input.weeks ?? 1)) return null;
  if (studentId !== null) {
    const owner = accountForStudent(studentId);
    if (!owner || (accountId !== null && owner.id !== accountId)) return null;
    accountId = owner.id;
  }

  const start = new Date(startMs).toISOString();
  const slots = weeklyOccurrences(start, durationMin, input.weeks ?? 1);
  const candidates = bookingCandidatesFor(studentId, accountId, SUBJECT);
  const calendar = await seriesCalendar(candidates, slots);
  const { tutor } = assignSeries(bookingCandidatesFor(studentId, accountId, SUBJECT), slots, calendar, studentId);
  return tutor && { teacherId: tutor.id, teacherName: tutor.name, continuity: candidates.studentTutorId === tutor.id };
}

function weeklyStart(first: Date, day: Date, date: string): string | null {
  const clock = israelTime(first.toISOString());
  const remainder = first.getUTCSeconds() * 1000 + first.getUTCMilliseconds();
  // On a transition day either adjacent day's offset can apply. Prefer the
  // earlier instant if the clock repeats and reject a skipped wall time.
  const options = [-DAY_MS, 0, DAY_MS].map(shift =>
    ilMinutesToUTC(new Date(day.getTime() + shift), minutesOf(clock)) - shift + remainder,
  ).sort((a, b) => a - b);
  return options.map(ms => new Date(ms).toISOString())
    .find(iso => israelDay(iso) === date && israelTime(iso) === clock) ?? null;
}

export function weeklyOccurrences(start: string, durationMin: number, weeks: number) {
  const first = new Date(start);
  const firstDay = Date.parse(`${israelDay(first.toISOString())}T00:00:00.000Z`);
  return Array.from({ length: weeks }, (_, index) => {
    const day = new Date(firstDay + index * 7 * DAY_MS);
    const date = israelDay(day.toISOString());
    const start = index === 0 ? first.toISOString() : weeklyStart(first, day, date);
    return {
      date,
      start,
      end: start ? new Date(Date.parse(start) + durationMin * MINUTE_MS).toISOString() : null,
    };
  });
}

type Occurrences = ReturnType<typeof weeklyOccurrences>;

export function seriesCalendar(candidates: Candidates, slots: Occurrences) {
  return calendarBusyAround(tutorsToAsk(candidates), slots[0].start!, slots.findLast(slot => slot.end)!.end!);
}

export function assignSeries(candidates: Candidates, slots: Occurrences, calendar: Map<number, BusyInterval[]>, studentId: number | null) {
  let eligible = candidates.tutors.filter(t => calendar.has(t.id));
  for (const { start, end, date } of slots) {
    if (!start || !end || (studentId !== null && learnerSlotTaken(studentId, start, end))) {
      return { tutor: null, tutorBusy: false, conflictDate: date };
    }
    // Keep the existing out-of-hours exception only when no candidate teaches then.
    const inside = candidates.tutors.filter(t => withinHours({ hours: teachingHours(t) }, start, end));
    eligible = eligible.filter(t => (!inside.length || inside.some(other => other.id === t.id))
      && !clashes({ calendar: calendar.get(t.id)!, bookings: readBookingsFor(t.id, start, end) }, start, end));
    if (!eligible.length) {
      const busy = slots.length === 1 && assignTutor(candidates, start, end, calendar).tutorBusy;
      return { tutor: null, tutorBusy: busy, conflictDate: date };
    }
  }
  return { ...assignTutor({ ...candidates, tutors: eligible }, slots[0].start!, slots[0].end!, calendar), conflictDate: slots[0].date };
}

type SeriesPreflight = Omit<SeriesReservation, 'studentId'> & { studentId: number | null };
type CompleteEnrollment = () => Pick<SeriesReservation, 'studentId' | 'enrollmentId'>;

/** Pass an already-read calendar when converting a pending hold in a synchronous transaction.
 *  A public checkout can defer enrollment (including its portal-file writes)
 *  until the entire series has passed conflict checks. */
export function reserveSeries(input: SeriesReservation, calendar: BusyInterval[]): SeriesOutcome;
export function reserveSeries(input: SeriesReservation): Promise<SeriesOutcome>;
export function reserveSeries(input: SeriesPreflight, calendar: BusyInterval[], enroll: CompleteEnrollment): SeriesOutcome;
export function reserveSeries(input: SeriesPreflight, calendar?: BusyInterval[], enroll?: CompleteEnrollment): SeriesOutcome | Promise<SeriesOutcome> {
  const { weeks, durationMin, teacherId } = input;
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 12) throw new RangeError('weeks must be 1..12');
  const first = new Date(exactStartMs(input.start));
  if (!seriesWindowFits(+first, durationMin, weeks) || !planFor(durationMin)) {
    throw new RangeError('invalid lesson interval');
  }
  const tutor = getTeacher(teacherId);
  if (!tutor) throw new RangeError('unknown tutor');

  const occurrences = weeklyOccurrences(input.start, durationMin, weeks);
  const reserve = (busy: BusyInterval[]): SeriesOutcome =>
    inTransaction(() => {
      const slots: BusyInterval[] = [];
      for (const { date, start, end } of occurrences) {
        if (!start || !end || clashes({ calendar: busy, bookings: [] }, start, end)
          || slotTakenFor(teacherId, start, end)
          || (input.studentId !== null && learnerSlotTaken(input.studentId, start, end))) {
          return { ok: false, conflictDate: date };
        }
        slots.push({ start, end });
      }

      const confirmed = { ...input, ...enroll?.() };
      if (confirmed.studentId === null) throw new Error('series reservation requires a student');
      const studentId = confirmed.studentId;
      const bookingIds = slots.map(({ start, end }) => {
        const id = reserveBooking({ ...confirmed, studentId, start, end });
        // All slots were checked in this transaction and weeks cannot overlap.
        if (id === null) throw new Error('series reservation changed after preflight');
        return id;
      });
      const seriesId = bookingIds[0];
      const link = handle().prepare(`UPDATE bookings_v2 SET series_id = ? WHERE id = ?`);
      for (const id of bookingIds) link.run(seriesId, id);
      return { ok: true, seriesId, bookingIds };
    });
  if (calendar) return reserve(calendar);
  const calendarEnd = occurrences.findLast(slot => slot.end !== null)!.end!;
  return calendarBusyAround([tutor], first.toISOString(), calendarEnd)
    .then(byTutor => reserve(byTutor.get(teacherId) ?? []));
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

type UpcomingRow = Omit<UpcomingBooking, 'mode' | 'durationMin' | 'canCancel' | 'canMove'> & {
  mode: LessonMode | null;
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
    SELECT b.id AS bookingId, b.series_id AS seriesId, b.start, b."end", b.duration AS durationMin,
      b.mode, b.status, s.id AS studentId, s.name AS studentName, t.id AS teacherId, t.name AS teacherName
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
function moveSchedule(candidates: ReturnType<typeof moveCandidates>, calendar: Map<number, BusyInterval[]>,
  studentId: number, bookingId: number, from: string, to: string) {
  const days = new Map(candidates.all.map(t => [t.id, {
    hours: teachingHours(t), calendar: calendar.get(t.id) ?? [],
    bookings: readBookingsFor(t.id, from, to, bookingId),
  }]));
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
          updated_at = ?
      WHERE booking_id = ? AND state != 'cancelled'
    `).run(start, tutor.id, start, new Date().toISOString(), bookingId);
    return { ok: true, bookingId, start, teacherId: tutor.id };
  });
}
