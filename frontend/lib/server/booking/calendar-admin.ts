/**
 * The tutor's calendar admin: the dashboard alert for lessons whose calendar write failed (ruling R14), the retry
 * that writes only the missing event, and the calendar settings page's form and view. The private iCal addresses
 * are secrets: the view gives only their count (ruling R12), and form errors name the field only.
 */
import type { DatabaseSync } from 'node:sqlite';
import { activeTutorById, type Tutor } from '../accounts.ts';
import { writeLessonEvent, type CalendarDeps } from './after.ts';
import { getBooking } from './store.ts';
import { checkTutorCalendar, readTutorCalendar, type TutorCalendarPatch } from './tutor-calendar.ts';

export interface CalendarAlert { bookingId: number; studentName: string; start: string }

/** Lessons not yet ended whose calendar write failed and that have no event. Each tutor sees their own. Soonest first. */
export function calendarAlerts(db: DatabaseSync, tutor: Tutor, now: Date): CalendarAlert[] {
  const rows = db.prepare(`SELECT b.id, b.start, s.first_name || ' ' || s.last_name AS name FROM bookings b JOIN students s ON s.id = b.student_id
    WHERE b.status = 'booked' AND b."end" > ? AND b.calendar_failed_at IS NOT NULL AND b.calendar_event_id IS NULL AND b.tutor_id = ?
    ORDER BY b.start, b.id`).all(now.toISOString(), tutor.id) as { id: number; start: string; name: string }[];
  return rows.map(r => ({ bookingId: Number(r.id), studentName: r.name, start: r.start }));
}

/** Reruns only the calendar write, never a second event. A cancelled lesson is not written. */
export async function retryCalendarEvent(deps: CalendarDeps, tutor: Tutor, bookingId: number): Promise<'ok' | 'failed' | 'forbidden' | 'not-found'> {
  const b = getBooking(deps.db, bookingId);
  if (!b || b.status !== 'booked') return 'not-found';
  if (b.tutorId !== tutor.id) return 'forbidden';
  if (b.calendarEventId) return 'ok';
  return (await writeLessonEvent(deps, b)) ? 'ok' : 'failed';
}

export type CalendarField = 'calendarId' | 'busyIcs' | 'meetUrl';
const FIELDS: readonly CalendarField[] = ['calendarId', 'busyIcs', 'meetUrl'];

const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
};

/** The settings form as one patch, checked by the same rules setTutorCalendar uses, so a save is all or nothing. */
export function parseCalendarForm(form: FormData): { ok: true; patch: TutorCalendarPatch } | { ok: false; field: CalendarField } {
  const calendarId = text(form, 'calendarId').trim();
  const busy = text(form, 'busyIcs').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const meet = text(form, 'meetUrl').trim();
  const patch: TutorCalendarPatch = { calendarId: calendarId || null };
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
  tutorId: number; tutorName: string; calendarId: string | null; busyCount: number; meetUrl: string | null; missing: ('calendar' | 'busy')[];
}

/** Each tutor opens only their own settings, the owner too (owner ruling 2026-12-22). Never the busy addresses. */
export function calendarPageView(db: DatabaseSync, viewer: Tutor, tutorId: number): CalendarPageView | 'forbidden' | 'not-found' {
  if (tutorId !== viewer.id) return 'forbidden';
  const tutor = activeTutorById(db, tutorId);
  const settings = tutor ? readTutorCalendar(db, tutorId) : null;
  if (!tutor || !settings) return 'not-found';
  const missing: ('calendar' | 'busy')[] = [];
  if (!settings.calendarId?.trim()) missing.push('calendar');
  if (settings.busyIcs.length === 0) missing.push('busy');
  return { tutorId, tutorName: tutor.name, calendarId: settings.calendarId, busyCount: settings.busyIcs.length, meetUrl: settings.meetUrl, missing };
}
