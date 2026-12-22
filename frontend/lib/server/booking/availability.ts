/**
 * Which times a family is offered, and which tutor takes one.
 *
 * Returning families keep their tutor: a student's tutor, or the tutors of an
 * email's students, when they still take bookings. Everyone else, and anyone
 * whose tutors no longer take bookings, is offered every bookable tutor.
 *
 * A tutor offers a time when it is one of their slots over the booking
 * window: their "זמין להוראה" events, minus calendar busy times and their
 * buffers, minus lessons and live holds booked here and their breaks, on the
 * 30-minute grid, in the next 7 days. tutorFor uses that same test, so a
 * submit can never take a time the page would not have shown.
 */
import type { DatabaseSync } from 'node:sqlite';
import { getStudent, studentsForEmail } from '../accounts.ts';
import { planFor } from '../../shared/plans.ts';
import { fetchTutorBusy } from './ical.ts';
import { buildBookingWindow, pickTutor, tutorSlots, unionSlots, withinHours, type BusyInterval, type Slot, type TutorDay } from './slots.ts';
import { busyFor } from './store.ts';
import { bookableTutors } from './tutor-calendar.ts';
import { toTutorCalendar, tutorDay, type TutorCalendarSettings } from './tutor-day.ts';

export type ReadCalendar = (t: { id: number; name: string; settings: TutorCalendarSettings }, timeMin: string, timeMax: string)
  => Promise<{ busy: BusyInterval[]; windows: BusyInterval[]; taggedBusy: BusyInterval[]; failed: number }>;
export interface SlotDeps { db: DatabaseSync; readCalendar: ReadCalendar; now: () => Date }
export type Who = { studentId: number } | { email: string } | null;

type Bookable = ReturnType<typeof bookableTutors>[number];

/** The tutors a family may book with, by id. */
export function candidateTutors(db: DatabaseSync, who: Who): number[] {
  const bookable = bookableTutors(db).map(t => t.id);
  let own: number[] = [];
  if (who && 'studentId' in who) {
    const s = getStudent(db, who.studentId);
    own = s ? [s.tutorId] : [];
  } else if (who && 'email' in who) {
    own = studentsForEmail(db, who.email).flatMap(s => {
      const full = getStudent(db, s.id);
      return full ? [full.tutorId] : [];
    });
  }
  const mine = bookable.filter(id => own.includes(id));
  return mine.length ? mine : bookable;
}

/** Each candidate's day over the booking window, read now. */
async function daysOver(deps: SlotDeps, tutors: Bookable[], timeMin: string, timeMax: string): Promise<Map<number, TutorDay>> {
  const now = deps.now();
  const entries = await Promise.all(tutors.map(async t => {
    const read = await deps.readCalendar({ id: t.id, name: t.name, settings: t.settings }, timeMin, timeMax);
    // Read after the calendar await, so a lesson booked meanwhile is seen.
    const bookings = busyFor(deps.db, t.id, timeMin, timeMax, now);
    return [t.id, tutorDay(toTutorCalendar(read), bookings)] as const;
  }));
  return new Map(entries);
}

const inOrder = (db: DatabaseSync, ids: number[]): Bookable[] => {
  const byId = new Map(bookableTutors(db).map(t => [t.id, t]));
  return ids.flatMap(id => byId.get(id) ?? []);
};

export async function availableSlots(deps: SlotDeps, minutes: 45 | 90 | 135, who: Who): Promise<Slot[]> {
  const { days, timeMin, timeMax } = buildBookingWindow(deps.now());
  if (!days.length || !timeMin || !timeMax) return [];
  const tutors = inOrder(deps.db, candidateTutors(deps.db, who));
  const dayOf = await daysOver(deps, tutors, timeMin, timeMax);
  return unionSlots(tutors.map(t => tutorSlots(days, dayOf.get(t.id)!, minutes)));
}

/** Whether the tutor's calendar, read now, still marks all of [start, end) as available to teach. */
export async function stillOpen(deps: SlotDeps, tutorId: number, start: string, end: string): Promise<boolean> {
  const tutor = inOrder(deps.db, [tutorId])[0];
  if (!tutor) return false;
  // Read around the held time itself: the booking window starts tomorrow (UTC), and a hold may be for today.
  const around = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
  const read = await deps.readCalendar({ id: tutor.id, name: tutor.name, settings: tutor.settings }, around(start, -86_400_000), around(end, 86_400_000));
  return withinHours(tutorDay(toTutorCalendar(read), []), start, end);
}

/**
 * One tutor's free times, for the booking form: the tutors this family may book
 * with, and the asked one, else the first who has a free time.
 */
export async function tutorTimes(deps: SlotDeps, minutes: 45 | 90 | 135, who: Who, asked: number | null)
  : Promise<{ tutors: { id: number; name: string }[]; tutor: number | null; slots: Slot[] }> {
  const tutors = inOrder(deps.db, candidateTutors(deps.db, who));
  const names = tutors.map(t => ({ id: t.id, name: t.name }));
  const { days, timeMin, timeMax } = buildBookingWindow(deps.now());
  if (!days.length || !timeMin || !timeMax || !tutors.length) return { tutors: names, tutor: null, slots: [] };
  const dayOf = await daysOver(deps, tutors, timeMin, timeMax);
  const lists = tutors.map(t => ({ id: t.id, slots: tutorSlots(days, dayOf.get(t.id)!, minutes) }));
  const shown = lists.find(l => l.id === asked) ?? lists.find(l => l.slots.length > 0) ?? lists[0];
  return { tutors: names, tutor: shown.id, slots: shown.slots };
}

/** Who takes [start, end): the first candidate who offers that exact slot
 *  now, after a fresh calendar read; null when none does. */
export async function tutorFor(deps: SlotDeps, candidates: number[], start: string, end: string): Promise<number | null> {
  const s = Date.parse(start), e = Date.parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  const minutes = (e - s) / 60_000;
  if (!planFor(minutes)) return null;
  const startIso = new Date(s).toISOString(), endIso = new Date(e).toISOString();
  const { days, timeMin, timeMax } = buildBookingWindow(deps.now());
  if (!days.length || !timeMin || !timeMax) return null;
  const tutors = inOrder(deps.db, candidates);
  const dayOf = await daysOver(deps, tutors, timeMin, timeMax);
  const day = (t: Bookable) => dayOf.get(t.id)!;
  const offering = tutors.filter(t => tutorSlots(days, day(t), minutes).some(x => x.start === startIso && x.end === endIso));
  return pickTutor(offering, startIso, endIso, day)?.id ?? null;
}

/** The real reader: the tutor's private iCal addresses. */
export const defaultReadCalendar: ReadCalendar = async (t, timeMin, timeMax) => {
  const r = await fetchTutorBusy({ id: t.id, name: t.name, addresses: t.settings.busyIcs }, timeMin, timeMax);
  return { busy: r.busy, windows: r.windows, taggedBusy: r.taggedBusy, failed: r.failed };
};
