/**
 * One tutor's day as the booking paths see it: the ONE place a TutorDay is
 * built, so the availability page, the tutor choice at submit and a move
 * can never disagree about whose hours come from where.
 *
 * What the calendar read gives is a TutorCalendar: the busy times, and — in
 * calendar mode only — the tagged windows. Tagged events are never busy in
 * calendar mode; in hours mode (unchanged) an opaque one still is. A calendar-mode tutor whose feed
 * could not be read, or whose calendar was not read at all, has NO windows:
 * closed, never guessed at.
 */
import type { BusyInterval } from './calendar.ts';
import type { TeacherRow } from './entities.ts';
import { teachingHours } from './tutor-settings.ts';
import type { TutorDay } from './tutor-slots.ts';

export interface TutorCalendar {
  busy: BusyInterval[];
  /** null in hours mode; in calendar mode the tagged windows, [] when closed. */
  windows: BusyInterval[] | null;
}

/** Any failed address closes a calendar-mode tutor for that read (fail
 *  closed): the failed feed may have held the window that matters. */
export function toTutorCalendar(
  t: TeacherRow, read: { busy: BusyInterval[]; windows: BusyInterval[]; taggedBusy: BusyInterval[]; failed: number },
): TutorCalendar {
  // Hours mode is as it was before the tag existed: an opaque tagged event blocks.
  if (t.availability_source !== 'calendar') return { busy: [...read.busy, ...read.taggedBusy], windows: null };
  return { busy: read.busy, windows: read.failed > 0 ? [] : read.windows };
}

export function tutorDay(t: TeacherRow, cal: TutorCalendar | undefined, bookings: BusyInterval[]): TutorDay {
  const calendarMode = t.availability_source === 'calendar';
  return {
    hours: teachingHours(t),
    windows: calendarMode ? (cal?.windows ?? []) : null,
    calendar: cal?.busy ?? [],
    bookings,
  };
}
