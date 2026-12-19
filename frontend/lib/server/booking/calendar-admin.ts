/**
 * The tutor's calendar admin: the dashboard alert for lessons whose calendar write failed (ruling R14), the retry
 * that writes only the missing event, and the calendar settings page's form and view. The private iCal addresses
 * are secrets: the view gives only their count (ruling R12), and form errors name the field only.
 */
import type { DatabaseSync } from 'node:sqlite';
import { WEEKDAYS, type TeachingHours } from '../../../../src/lib/teaching-hours.ts';
import { activeTutorById, type Tutor } from '../accounts.ts';
import { writeLessonEvent, type CalendarDeps } from './after.ts';
import { getBooking } from './store.ts';
import { checkTutorCalendar, readTutorCalendar, type TutorCalendarPatch } from './tutor-calendar.ts';

export interface CalendarAlert { bookingId: number; studentName: string; start: string }

/** Lessons not yet ended whose calendar write failed and that have no event. A tutor sees their own; the owner all. Soonest first. */
export function calendarAlerts(db: DatabaseSync, tutor: Tutor, now: Date): CalendarAlert[] {
  const mine = tutor.role === 'owner' ? '' : 'AND b.tutor_id = ?';
  const rows = db.prepare(`SELECT b.id, b.start, s.first_name || ' ' || s.last_name AS name FROM bookings b JOIN students s ON s.id = b.student_id
    WHERE b.status = 'booked' AND b."end" > ? AND b.calendar_failed_at IS NOT NULL AND b.calendar_event_id IS NULL ${mine}
    ORDER BY b.start, b.id`).all(now.toISOString(), ...(tutor.role === 'owner' ? [] : [tutor.id])) as { id: number; start: string; name: string }[];
  return rows.map(r => ({ bookingId: Number(r.id), studentName: r.name, start: r.start }));
}

/** Reruns only the calendar write, never a second event. A cancelled lesson is not written. */
export async function retryCalendarEvent(deps: CalendarDeps, tutor: Tutor, bookingId: number): Promise<'ok' | 'failed' | 'forbidden' | 'not-found'> {
  const b = getBooking(deps.db, bookingId);
  if (!b || b.status !== 'booked') return 'not-found';
  if (tutor.role !== 'owner' && b.tutorId !== tutor.id) return 'forbidden';
  if (b.calendarEventId) return 'ok';
  return (await writeLessonEvent(deps, b)) ? 'ok' : 'failed';
}

export type CalendarField = 'availabilitySource' | 'teachingHours' | 'calendarId' | 'busyIcs' | 'meetUrl';
const FIELDS: readonly CalendarField[] = ['availabilitySource', 'teachingHours', 'calendarId', 'busyIcs', 'meetUrl'];

const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
};

/** The settings form as one patch, checked by the same rules setTutorCalendar uses, so a save is all or nothing. */
export function parseCalendarForm(form: FormData): { ok: true; patch: TutorCalendarPatch } | { ok: false; field: CalendarField } {
  const source = text(form, 'availabilitySource');
  if (source !== 'hours' && source !== 'calendar') return { ok: false, field: 'availabilitySource' };
  const hours: Record<string, [string, string]> = {};
  for (const d of WEEKDAYS) {
    if (text(form, `day-${d}`) === 'on') hours[d] = [text(form, `from-${d}`).trim(), text(form, `to-${d}`).trim()];
  }
  const calendarId = text(form, 'calendarId').trim();
  const busy = text(form, 'busyIcs').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const meet = text(form, 'meetUrl').trim();
  const patch: TutorCalendarPatch = { availabilitySource: source, teachingHours: hours, calendarId: calendarId || null };
  if (text(form, 'clearBusy') === 'on') patch.busyIcs = [];
  else if (busy.length) patch.busyIcs = busy;
  patch.meetUrl = meet || null;
  try {
    checkTutorCalendar(patch);
  } catch (e) {
    const field = e instanceof Error ? FIELDS.find(f => e.message === `bad ${f}`) : undefined;
    if (field) return { ok: false, field };
    throw e;
  }
  return { ok: true, patch };
}

export interface CalendarPageView {
  tutorId: number; tutorName: string; source: 'hours' | 'calendar'; hours: TeachingHours;
  calendarId: string | null; busyCount: number; meetUrl: string | null; missing: ('calendar' | 'busy')[];
  /** The owner's tutor picker: every active tutor. [] for a tutor. */
  others: { id: number; name: string }[];
}

/** Each tutor opens their own settings; the owner opens anyone's (ruling R13). Never the busy addresses. */
export function calendarPageView(db: DatabaseSync, viewer: Tutor, tutorId: number): CalendarPageView | 'forbidden' | 'not-found' {
  if (viewer.role !== 'owner' && tutorId !== viewer.id) return 'forbidden';
  const tutor = activeTutorById(db, tutorId);
  const settings = tutor ? readTutorCalendar(db, tutorId) : null;
  if (!tutor || !settings) return 'not-found';
  const missing: ('calendar' | 'busy')[] = [];
  if (!settings.calendarId?.trim()) missing.push('calendar');
  if (settings.busyIcs.length === 0) missing.push('busy');
  const others = viewer.role === 'owner'
    ? (db.prepare('SELECT id, name FROM tutors WHERE active = 1 ORDER BY id').all() as { id: number; name: string }[]).map(r => ({ id: Number(r.id), name: r.name }))
    : [];
  return {
    tutorId, tutorName: tutor.name, source: settings.availabilitySource, hours: settings.teachingHours,
    calendarId: settings.calendarId, busyCount: settings.busyIcs.length, meetUrl: settings.meetUrl, missing, others,
  };
}
