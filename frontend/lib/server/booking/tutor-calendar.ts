/**
 * A tutor's calendar settings (migration 6): where bookable hours come from,
 * the teaching hours, the lesson calendar the booking writes into, the
 * private iCal addresses that say when the tutor is busy, and the Meet room.
 *
 * busy_ics is a SECRET — each address reads a whole personal calendar. It is
 * never logged and never put in an error: errors name the field only.
 */
import type { DatabaseSync } from 'node:sqlite';
import { DEFAULT_HOURS, parseTeachingHours } from '../../../../src/lib/teaching-hours.ts';
import { meetUrl as parseMeetUrl } from '../../../../src/lib/lesson-mode.ts';
import type { TutorCalendarSettings } from './tutor-day.ts';

const MAX_BUSY_ADDRESSES = 10;
const MAX_ADDRESS_LEN = 2048;
const MAX_CALENDAR_ID_LEN = 512;

interface TutorRow {
  id: number; name: string; email: string; active: number;
  availability_source: string; teaching_hours: string | null; calendar_id: string | null; busy_ics: string; meet_url: string | null;
}

const COLUMNS = 'id, name, email, active, availability_source, teaching_hours, calendar_id, busy_ics, meet_url';

function toSettings(r: TutorRow): TutorCalendarSettings {
  let hours = DEFAULT_HOURS;
  if (r.teaching_hours) {
    try { hours = parseTeachingHours(JSON.parse(r.teaching_hours)) ?? DEFAULT_HOURS; } catch { hours = DEFAULT_HOURS; }
  }
  let busy: string[] = [];
  try {
    const parsed: unknown = JSON.parse(r.busy_ics);
    if (Array.isArray(parsed)) busy = parsed.filter((u): u is string => typeof u === 'string');
  } catch { busy = []; }
  return {
    availabilitySource: r.availability_source === 'calendar' ? 'calendar' : 'hours',
    teachingHours: hours,
    calendarId: r.calendar_id,
    busyIcs: busy,
    meetUrl: r.meet_url,
  };
}

export function readTutorCalendar(db: DatabaseSync, tutorId: number): TutorCalendarSettings | null {
  const r = db.prepare(`SELECT ${COLUMNS} FROM tutors WHERE id = ?`).get(tutorId) as TutorRow | undefined;
  return r ? toSettings(r) : null;
}

function isHttps(u: unknown, max: number): u is string {
  if (typeof u !== 'string' || u.length > max) return false;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

export type TutorCalendarPatch =
  Partial<{ availabilitySource: 'hours' | 'calendar'; teachingHours: unknown; calendarId: string | null; busyIcs: string[]; meetUrl: string | null }>;

/** Throws Error('bad <field>') for the first invalid field, in the order setTutorCalendar checks them. Writes nothing. */
export function checkTutorCalendar(patch: TutorCalendarPatch): void {
  calendarSets(patch);
}

/** Writes only what the patch names. Throws Error('bad <field>') on an invalid
 *  value, before anything is written. */
export function setTutorCalendar(db: DatabaseSync, tutorId: number, patch: TutorCalendarPatch): void {
  const { sets, params } = calendarSets(patch);
  if (!sets.length) return;
  const r = db.prepare(`UPDATE tutors SET ${sets.join(', ')} WHERE id = ?`).run(...params, tutorId);
  if (Number(r.changes) !== 1) throw new Error('no such tutor');
}

function calendarSets(patch: TutorCalendarPatch): { sets: string[]; params: (string | null)[] } {
  const sets: string[] = [];
  const params: (string | null)[] = [];
  if (patch.availabilitySource !== undefined) {
    if (patch.availabilitySource !== 'hours' && patch.availabilitySource !== 'calendar') throw new Error('bad availabilitySource');
    sets.push('availability_source = ?'); params.push(patch.availabilitySource);
  }
  if (patch.teachingHours !== undefined) {
    if (patch.teachingHours === null) { sets.push('teaching_hours = ?'); params.push(null); }
    else {
      const hours = parseTeachingHours(patch.teachingHours);
      if (!hours) throw new Error('bad teachingHours');
      sets.push('teaching_hours = ?'); params.push(JSON.stringify(hours));
    }
  }
  if (patch.calendarId !== undefined) {
    const id = patch.calendarId === null ? null : typeof patch.calendarId === 'string' ? patch.calendarId.trim() : undefined;
    if (id === undefined || id === '' || (id !== null && id.length > MAX_CALENDAR_ID_LEN)) throw new Error('bad calendarId');
    sets.push('calendar_id = ?'); params.push(id);
  }
  if (patch.busyIcs !== undefined) {
    const list = patch.busyIcs;
    if (!Array.isArray(list) || list.length > MAX_BUSY_ADDRESSES || !list.every(u => isHttps(u, MAX_ADDRESS_LEN))) throw new Error('bad busyIcs');
    sets.push('busy_ics = ?'); params.push(JSON.stringify(list));
  }
  if (patch.meetUrl !== undefined) {
    const url = patch.meetUrl === null ? null : parseMeetUrl(patch.meetUrl);
    if (patch.meetUrl !== null && (!url || !isHttps(url, MAX_ADDRESS_LEN))) throw new Error('bad meetUrl');
    sets.push('meet_url = ?'); params.push(url);
  }
  return { sets, params };
}

/** Active tutors with a lesson calendar and at least one busy address, by id. */
export function bookableTutors(db: DatabaseSync): { id: number; name: string; email: string; settings: TutorCalendarSettings }[] {
  const rows = db.prepare(`SELECT ${COLUMNS} FROM tutors WHERE active = 1 AND calendar_id IS NOT NULL ORDER BY id`).all() as unknown as TutorRow[];
  return rows
    .map(r => ({ id: Number(r.id), name: r.name, email: r.email, settings: toSettings(r) }))
    .filter(t => !!t.settings.calendarId?.trim() && t.settings.busyIcs.length > 0);
}
