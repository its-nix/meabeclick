/**
 * One tutor's day as the booking paths see it: the ONE place a TutorDay is
 * built. Only the "זמין להוראה" events are bookable (owner ruling 2026-12-22);
 * everything else in the calendar is busy time. A tutor whose feed could not
 * be read, or whose calendar was not read at all, has NO windows: closed,
 * never guessed at.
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
  /** The tagged windows, [] when closed. */
  windows: BusyInterval[];
}

/** Any failed address closes the tutor for that read (fail closed): the failed feed may have held the window that matters. */
export function toTutorCalendar(read: { busy: BusyInterval[]; windows: BusyInterval[]; taggedBusy: BusyInterval[]; failed: number }): TutorCalendar {
  return { busy: read.busy, windows: read.failed > 0 ? [] : read.windows };
}

export function tutorDay(cal: TutorCalendar | undefined, bookings: BusyInterval[]): TutorDay {
  return { hours: {}, windows: cal?.windows ?? [], calendar: cal?.busy ?? [], bookings };
}
