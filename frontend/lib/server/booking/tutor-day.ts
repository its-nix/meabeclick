/**
 * One tutor's day as the booking paths see it: the ONE place a TutorDay is
 * built, so the availability page, the tutor choice at submit and a move
 * can never disagree about whose hours come from where.
 *
 * Adapted from the old backend's tutor-day module: the logic is unchanged, but it
 * reads availabilitySource and teachingHours from the tutor's calendar
 * settings object instead of a `teachers` row.
 *
 * What the calendar read gives is a TutorCalendar: the busy times, and — in
 * calendar mode only — the tagged windows. Tagged events are never busy in
 * calendar mode; in hours mode an opaque one still is. A calendar-mode tutor
 * whose feed could not be read, or whose calendar was not read at all, has NO
 * windows: closed, never guessed at.
 */
import type { TeachingHours } from '../../shared/teaching-hours.ts';
import type { BusyInterval, TutorDay } from './slots.ts';

export interface TutorCalendarSettings {
  availabilitySource: 'hours' | 'calendar';
  teachingHours: TeachingHours;
  calendarId: string | null;
  busyIcs: string[];
  meetUrl: string | null;
}

export interface TutorCalendar {
  busy: BusyInterval[];
  /** null in hours mode; in calendar mode the tagged windows, [] when closed. */
  windows: BusyInterval[] | null;
}

/** Any failed address closes a calendar-mode tutor for that read (fail
 *  closed): the failed feed may have held the window that matters. */
export function toTutorCalendar(
  t: TutorCalendarSettings,
  read: { busy: BusyInterval[]; windows: BusyInterval[]; taggedBusy: BusyInterval[]; failed: number },
): TutorCalendar {
  // Hours mode is as it was before the tag existed: an opaque tagged event blocks.
  if (t.availabilitySource !== 'calendar') return { busy: [...read.busy, ...read.taggedBusy], windows: null };
  return { busy: read.busy, windows: read.failed > 0 ? [] : read.windows };
}

export function tutorDay(t: TutorCalendarSettings, cal: TutorCalendar | undefined, bookings: BusyInterval[]): TutorDay {
  const calendarMode = t.availabilitySource === 'calendar';
  return {
    hours: t.teachingHours,
    windows: calendarMode ? (cal?.windows ?? []) : null,
    calendar: cal?.busy ?? [],
    bookings,
  };
}
