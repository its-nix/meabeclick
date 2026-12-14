/**
 * What the dashboard shows a tutor about their calendar availability: the
 * free ranges the booking page would offer over the next seven days, how
 * much time that is, and what was left out.
 *
 * PURE: no database and no network. The route reads the feeds and the
 * lessons held here; the ranges come from freeRanges, the same subtraction
 * the booking page uses, so the preview can never promise what the page
 * would not offer.
 */
import type { BusyInterval } from './calendar.ts';
import { freeRanges, type TutorDay } from './tutor-slots.ts';

/** Under four hours a week, the dashboard warns that families will see little. */
export const LOW_AVAILABILITY_MINUTES = 240;

export interface AvailabilityPreview {
  ranges: { start: string; end: string }[];
  totalMinutes: number;
  low: boolean;
  /** Feeds that could not be read. In calendar mode any of them closes the tutor. */
  failedFeeds: number;
  /** Tagged all-day events: ignored, they name no hours. */
  allDayTagged: number;
  /** Tagged windows that start on a Saturday in Israel: ignored, nobody books Saturday. */
  saturdayTagged: number;
  /** Timed events whose title looks like the tag but is not exactly it (a typo, a negation): not windows. */
  nearMiss: number;
}

const israelWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short' });
const startsOnSaturday = (w: BusyInterval) => israelWeekday.format(new Date(w.start)) === 'Sat';

export function previewOf(
  days: Date[],
  day: TutorDay,
  read: { failed: number; windows: BusyInterval[]; allDayTagged: number; nearMiss: number },
): AvailabilityPreview {
  // Fail closed, as the booking page does: an unreadable feed may have held
  // the window that matters, so nothing is offered.
  const closed = day.windows != null && read.failed > 0;
  const ranges = closed ? [] : freeRanges(days, day);
  const totalMinutes = Math.round(ranges.reduce((sum, r) => sum + (Date.parse(r.end) - Date.parse(r.start)) / 60000, 0));
  return {
    ranges,
    totalMinutes,
    low: totalMinutes < LOW_AVAILABILITY_MINUTES,
    failedFeeds: read.failed,
    allDayTagged: read.allDayTagged,
    nearMiss: read.nearMiss,
    saturdayTagged: read.windows.filter(startsOnSaturday).length,
  };
}
