/**
 * Free lesson slots, per tutor.
 *
 * Moved out of /api/availability, where it was the whole route, so the
 * rules can be tested without a server — and so /api/book can ask the same
 * question about one hour when it chooses a tutor (offers, pickTutor).
 *
 *   - The booking window is the next 7 days, the same for every tutor.
 *     Saturday is in it, but only a tutor on calendar mode has windows on
 *     one: weekly hours have no Saturday, so an hours-mode tutor is never
 *     offered it.
 *   - A tutor's teaching hours give each day's window: a lesson starts at
 *     or after the first time and ends by the second.
 *   - A tutor who tags calendar events "available to teach" has WINDOWS
 *     instead: those events, merged where they touch, ARE the bookable time.
 *     `windows` set (even empty) means calendar mode and the weekly hours
 *     are ignored; unset means hours mode, exactly as before. A lesson must
 *     fit inside one window and one Israel calendar day.
 *   - 30 minutes clear after a calendar event, 15 after a lesson booked here.
 *   - Slots every 30 minutes within the free gaps. gapsInWindow is the one
 *     place gaps are worked out: slots and freeRanges both come from it, so
 *     they can never disagree.
 *
 * PURE: no database and no network.
 */
import type { BusyInterval } from './calendar.ts';
import { mergeWindows, windowsOnDay } from './availability-windows.ts';
import { minutesOf, type TeachingHours, type Weekday } from '../../../frontend/lib/shared/teaching-hours.ts';

export const BUFFER_MIN = 30; // after a calendar commitment
export const LESSON_BREAK_MIN = 15; // after a lesson someone booked here
const SLOT_STEP_MIN = 30;
const MIN_MS = 60_000;
const TZ = 'Asia/Jerusalem';
const BOOKABLE_DAYS = [0, 1, 2, 3, 4, 5, 6]; // Sun=0 … Sat=6; weekly hours (Sun–Fri) never offer 6

const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const MONTH_NAMES = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
];

export interface Slot {
  start: string;
  end: string;
  dateLabel: string;
  timeLabel: string;
  dayOfWeek: number;
}

/** Everything that keeps one tutor from an hour. */
export interface TutorDay {
  hours: TeachingHours;
  /** Calendar mode: the tagged "available to teach" intervals (already
   *  merged by the caller; merged again here to be safe). undefined or null
   *  means hours mode; an array, even an empty one, means calendar mode and
   *  `hours` is ignored. */
  windows?: BusyInterval[] | null;
  /** From their own calendars: busy until BUFFER_MIN after each ends. */
  calendar: BusyInterval[];
  /** Lessons and holds they own here: busy until LESSON_BREAK_MIN after. */
  bookings: BusyInterval[];
}

interface BusyEvent { start: string; end: string; bufferMin: number }

const eventsOf = (t: Pick<TutorDay, 'calendar' | 'bookings'>): BusyEvent[] => [
  ...t.calendar.map(e => ({ start: e.start, end: e.end, bufferMin: BUFFER_MIN })),
  ...t.bookings.map(b => ({ start: b.start, end: b.end, bufferMin: LESSON_BREAK_MIN })),
];

/** The next 7 days after `now`'s UTC date. */
export function buildBookingWindow(now: Date = new Date()): { days: Date[]; timeMin: string | null; timeMax: string | null } {
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const days: Date[] = [];
  for (let i = 1; i <= 7; i++) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() + i);
    if (BOOKABLE_DAYS.includes(d.getUTCDay())) days.push(d);
  }
  if (!days.length) return { days: [], timeMin: null, timeMax: null };
  return {
    days,
    timeMin: days[0].toISOString(),
    timeMax: new Date(days[days.length - 1].getTime() + 24 * 3600 * 1000).toISOString(),
  };
}

/**
 * Whether a lesson at [startMs, endMs) is one the booking page could have
 * offered: it starts after `now` and ends inside the window the slot list
 * shows. The lower bound is "after now" rather than the window's first day,
 * so a page opened just before midnight can still book the slot it showed.
 * The window only grows with time, so a stale page never loses its slot.
 */
export function bookableTime(startMs: number, endMs: number, now: Date = new Date()): boolean {
  const { timeMax } = buildBookingWindow(now);
  return timeMax !== null && startMs > now.getTime() && endMs <= Date.parse(timeMax);
}

/** UTC ms of `minutes` past midnight, Israel time, on the date `dayUTC`
 *  (a UTC midnight) names. Probes UTC noon for that day's offset, so a day
 *  the clocks change on still gets its own. */
export function ilMinutesToUTC(dayUTC: Date, minutes: number): number {
  const probe = new Date(dayUTC.getTime() + 12 * 3600 * 1000);
  const ilNoon = parseInt(
    new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(probe),
    10,
  );
  const offsetH = ilNoon - 12; // IL offset from UTC (positive = IL ahead)
  return dayUTC.getTime() + (minutes - offsetH * 60) * MIN_MS;
}

/** Israel's UTC offset in whole hours at that instant (+2 or +3). */
function ilOffsetHours(ms: number): number {
  const il = parseInt(
    new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)),
    10,
  );
  let diff = il - new Date(ms).getUTCHours();
  if (diff > 12) diff -= 24;
  if (diff < -12) diff += 24;
  return diff;
}

/** UTC ms of the Israel midnight that starts the date `dayUTC` names. The
 *  offset is that of the midnight itself, not of noon: on a day the clocks
 *  change the two differ, and the day is 23 or 25 hours long. */
function ilMidnightUTC(dayUTC: Date): number {
  const base = dayUTC.getTime();
  for (const off of [2, 3]) if (ilOffsetHours(base - off * 3600_000) === off) return base - off * 3600_000;
  return ilMinutesToUTC(dayUTC, 0);
}

/** This tutor's bookable [start, end) windows on that date: the one weekly
 *  window in hours mode (none on a day off), the tagged windows clipped to
 *  the Israel day in calendar mode. */
function windowsOn(day: Date, t: Pick<TutorDay, 'hours' | 'windows'>): [number, number][] {
  if (t.windows != null) {
    const nextDay = new Date(day.getTime() + 24 * 3600_000);
    return windowsOnDay(mergeWindows(t.windows), ilMidnightUTC(day), ilMidnightUTC(nextDay));
  }
  // Weekly hours run Sunday to Friday; Saturday is bookable only from the calendar.
  const pair = day.getUTCDay() === 6 ? undefined : t.hours[day.getUTCDay() as Weekday];
  return pair ? [[ilMinutesToUTC(day, minutesOf(pair[0])), ilMinutesToUTC(day, minutesOf(pair[1]))]] : [];
}

/** What is left of one window after the busy events that apply to it (each
 *  followed by its own buffer), as [start, end) ms gaps in time order. Gaps
 *  either side of an event are NOT merged.
 *
 *  This is the ONE subtraction: tutorSlots, freeRanges and offers all call
 *  it. An event applies when it overlaps the window; in calendar mode
 *  (`buffered`) also when its buffer does, since a tutor tags time right
 *  after a meeting and the 30 minutes must still clear. Hours mode keeps
 *  the old rule: an event that ends before the window opens is ignored. */
function gapsInWindow(winStart: number, winEnd: number, events: BusyEvent[], buffered: boolean): [number, number][] {
  const dayBusy = events
    .filter(e => Date.parse(e.start) < winEnd
      && Date.parse(e.end) + (buffered ? e.bufferMin * MIN_MS : 0) > winStart)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  const gaps: [number, number][] = [];
  let cursor = winStart;
  for (const event of dayBusy) {
    const busyStart = Math.max(Date.parse(event.start), winStart);
    const busyEnd = Math.min(Date.parse(event.end), winEnd);
    if (busyStart > cursor) gaps.push([cursor, busyStart]);
    cursor = Math.max(cursor, busyEnd + event.bufferMin * MIN_MS);
  }
  if (winEnd > cursor) gaps.push([cursor, winEnd]);
  return gaps;
}

/** One tutor's free slots over these days. */
export function tutorSlots(days: Date[], t: TutorDay, durationMin: number): Slot[] {
  const slots: Slot[] = [];
  const durationMs = durationMin * MIN_MS;
  const stepMs = SLOT_STEP_MIN * MIN_MS;
  const events = eventsOf(t);

  for (const day of days) {
    for (const [winStart, winEnd] of windowsOn(day, t)) {
      for (const [gapStart, gapEnd] of gapsInWindow(winStart, winEnd, events, t.windows != null)) {
        for (let at = gapStart; at + durationMs <= gapEnd; at += stepMs) slots.push(makeSlot(at, durationMs));
      }
    }
  }
  return slots;
}

/** What remains of this tutor's windows (or hours) over these days once
 *  busy events and their buffers are taken out — not cut by lesson length,
 *  and not merged across a busy event. */
export function freeRanges(days: Date[], t: TutorDay): { start: string; end: string }[] {
  const events = eventsOf(t);
  const out: { start: string; end: string }[] = [];
  for (const day of days) {
    for (const [winStart, winEnd] of windowsOn(day, t)) {
      for (const [a, b] of gapsInWindow(winStart, winEnd, events, t.windows != null)) {
        out.push({ start: new Date(a).toISOString(), end: new Date(b).toISOString() });
      }
    }
  }
  return out;
}

/** The slots any of these tutors has free: one per start time, in time
 *  order. Which tutor a slot belongs to is never part of it. */
export function unionSlots(lists: Slot[][]): Slot[] {
  const byStart = new Map<string, Slot>();
  for (const s of lists.flat()) if (!byStart.has(s.start)) byStart.set(s.start, s);
  return [...byStart.values()].sort((a, b) => a.start.localeCompare(b.start));
}

/** The Israel date an instant falls on, as a UTC midnight — the shape the
 *  booking window's days have. */
function israelDate(ms: number): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ms));
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** Whether this tutor would offer [start, end): the slot rules above,
 *  without the 30-minute grid. */
export function offers(t: TutorDay, start: string, end: string): boolean {
  const s = Date.parse(start), e = Date.parse(end);
  if (!(s < e)) return false;
  const events = eventsOf(t);
  return windowsOn(israelDate(s), t).some(([winStart, winEnd]) =>
    gapsInWindow(winStart, winEnd, events, t.windows != null).some(([a, b]) => s >= a && e <= b));
}

/** Whether anything this tutor has overlaps [start, end) at all. */
export function clashes(t: Pick<TutorDay, 'calendar' | 'bookings'>, start: string, end: string): boolean {
  const s = Date.parse(start), e = Date.parse(end);
  return [...t.calendar, ...t.bookings].some(b => Date.parse(b.end) > s && Date.parse(b.start) < e);
}

/** Whether [start, end) lies inside one of this tutor's teaching windows
 *  (their weekly hours, or their tagged windows) that day. */
export function withinHours(t: Pick<TutorDay, 'hours' | 'windows'>, start: string, end: string): boolean {
  const s = Date.parse(start), e = Date.parse(end);
  if (!(s < e)) return false;
  return windowsOn(israelDate(s), t).some(([a, b]) => s >= a && e <= b);
}

/**
 * Who teaches a lesson at [start, end), in three passes over the
 * candidates in the order given (id order, so Nikol first):
 *
 *   1. whose hours, buffers and breaks would offer that hour;
 *   2. whose hours contain it and who has nothing in it — a buffer is a
 *      preference, a tutor's day is not;
 *   3. only when the hour lies in NO candidate's day, the first who has
 *      nothing in it — but not a calendar-mode tutor (their windows are
 *      their whole day) unless `byTutor`: the tutor themself booking for a
 *      family may go outside their windows, a visitor may not.
 *
 * Pass 2 never hands a tutor an hour outside their own day because the
 * tutor whose day it is, is busy: that is a stale page meeting a taken
 * hour, and the answer is no. Pass 3 keeps what one tutor could always do:
 * a lesson booked outside everyone's hours — by the tutor for a family, or
 * on a Saturday — still lands when nothing clashes.
 */
export function pickTutor<T extends { id: number }>(
  candidates: T[], start: string, end: string, dayOf: (t: T) => TutorDay, byTutor = false,
): T | null {
  const free = (t: T) => !clashes(dayOf(t), start, end);
  const inDay = (t: T) => withinHours(dayOf(t), start, end);
  return candidates.find(t => offers(dayOf(t), start, end))
    ?? candidates.find(t => inDay(t) && free(t))
    ?? (candidates.some(inDay) ? null : candidates.find(t => free(t) && (byTutor || dayOf(t).windows == null)))
    ?? null;
}

function makeSlot(startMs: number, durationMs: number): Slot {
  const startDate = new Date(startMs);
  const endDate = new Date(startMs + durationMs);

  // Format in Israel time
  const ilFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, weekday: 'short', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hour12: false,
  });
  const parts = ilFmt.formatToParts(startDate);
  const get = (t: string): string | undefined => parts.find(p => p.type === t)?.value;

  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dow = dowMap[get('weekday') ?? ''] ?? startDate.getDay();
  const d = parseInt(get('day') ?? '', 10);
  const m = parseInt(get('month') ?? '', 10) - 1;
  const h = get('hour');
  const min = get('minute');

  return {
    start: startDate.toISOString(),
    end: endDate.toISOString(),
    dateLabel: `יום ${DAY_NAMES[dow]}, ${d} ${MONTH_NAMES[m]}`,
    timeLabel: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
    dayOfWeek: dow,
  };
}
