/**
 * Choosing the tutor for one booking
 * (docs/superpowers/specs/2026-10-17-per-tutor-booking-design.md, "Booking").
 *
 * Two halves, because of the race defense. The candidates' calendars are
 * read first — async, BEFORE /api/book's synchronous block. The choice is
 * then made synchronously, INSIDE that block, against the database as it
 * is at that instant, so the tutor chosen is the tutor reserveBooking
 * claims the hour for, with nothing awaited between.
 */
import { fetchTutorBusy, type CalendarOccurrence } from './calendar.ts';
import { readBookingsFor, type TeacherRow } from './entities.ts';
import { busyAddresses } from './tutor-settings.ts';
import { bookableTutors, type Candidates } from './tutor-candidates.ts';
import { toTutorCalendar, tutorDay, type TutorCalendar } from './tutor-day.ts';
import { pickTutor } from './tutor-slots.ts';

/** A day either side of the lesson: enough for any buffer or break. */
const MARGIN_MS = 24 * 3600 * 1000;
const FIRST_CALENDAR_MS = Date.parse('0000-01-01T00:00:00Z');
const LAST_CALENDAR_MS = Date.parse('9999-12-31T23:59:59.999Z');
export function calendarWindowFits(startMs: number, endMs: number): boolean {
  return startMs - MARGIN_MS >= FIRST_CALENDAR_MS
    && endMs + MARGIN_MS <= LAST_CALENDAR_MS && startMs < endMs;
}

const around = (start: string, end: string) => ({
  from: new Date(Date.parse(start) - MARGIN_MS).toISOString(),
  to: new Date(Date.parse(end) + MARGIN_MS).toISOString(),
});

/** Whose calendars to read: the candidates and — for a returning family —
 *  everyone else who takes bookings, because TUTOR_BUSY depends on whether
 *  another tutor is free. */
export function tutorsToAsk(c: Candidates): TeacherRow[] {
  const all = c.returning ? [...c.tutors, ...bookableTutors()] : c.tutors;
  return [...new Map(all.map(t => [t.id, t])).values()];
}

/**
 * Each tutor's calendar around [start, end) — busy times and, in calendar
 * mode, tagged windows — from the same 5-minute cache the hours page fills.
 * A feed that cannot be read counts as free in hours mode — the fail-open
 * availability already applies — and closes a calendar-mode tutor for this
 * read (toTutorCalendar). Either way it is recorded for the dashboard's
 * warning (calendar.ts).
 */
export async function calendarBusyAround(
  tutors: TeacherRow[], start: string, end: string, except?: CalendarOccurrence,
): Promise<Map<number, TutorCalendar>> {
  const { from, to } = around(start, end);
  const reads = await Promise.all(tutors.map(async t => {
    const read = await fetchTutorBusy({ id: t.id, name: t.name, addresses: busyAddresses(t) }, from, to, except);
    return [t.id, toTutorCalendar(t, read)] as const;
  }));
  return new Map(reads);
}

export interface Assignment {
  /** Who teaches it, or null when no candidate is free. */
  tutor: TeacherRow | null;
  /** No candidate is free, the family is returning, and another tutor who
   *  takes bookings is free: their own tutor is the busy one. */
  tutorBusy: boolean;
}

/** SYNCHRONOUS — call it inside /api/book's no-await block, right before
 *  enrolment and reserveBooking. `byTutor`: the tutor themself is booking
 *  for a family, who may go outside a calendar-mode tutor's windows when
 *  nothing clashes (pickTutor); a family's own booking never may. */
export function assignTutor(
  c: Candidates, start: string, end: string, calendar: Map<number, TutorCalendar>,
  exceptBookingId?: number, byTutor = false,
): Assignment {
  const { from, to } = around(start, end);
  const day = (t: TeacherRow) => tutorDay(t, calendar.get(t.id), readBookingsFor(t.id, from, to, exceptBookingId));
  const tutor = pickTutor(c.tutors, start, end, day, byTutor);
  if (tutor || !c.returning) return { tutor, tutorBusy: false };
  const others = bookableTutors().filter(t => !c.tutors.some(x => x.id === t.id));
  return { tutor: null, tutorBusy: pickTutor(others, start, end, day, byTutor) !== null };
}
