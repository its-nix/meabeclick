/**
 * An hour POST /api/book will accept: after now and inside the 7-day window
 * the slot list shows (src/lib/server/tutor-slots.ts bookableTime). Tests used
 * to book fixed literal dates, which the server now refuses once they pass or
 * when they lie beyond that window.
 *
 * `day` is the Nth upcoming Sunday–Thursday, counted from two days ahead (1..3).
 * Those days have the default teaching hours 08:00–21:00 Israel time
 * (src/lib/teaching-hours.ts), and days 2–6 ahead always hold at least three. (Day 7 can fall past
 * the window: it ends on a UTC date, and Israel is ahead of UTC.)
 * Tests that need more distinct hours vary `hour` as well.
 * `hour` and `minute` are Israel wall-clock time, so a test that books 10:00
 * still sees 10:00 in emails and on pages.
 */
const TZ = 'Asia/Jerusalem';
const DAY_MS = 24 * 3600 * 1000;

/** Israel's UTC offset in minutes at that instant (120 or 180). */
function israelOffsetMinutes(ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((asUtc - Math.floor(ms / 60_000) * 60_000) / 60_000);
}

/** The Israel calendar date `n` days after today, as y/m/d and weekday. */
function israelDate(now, n) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(now + n * DAY_MS)).map(p => [p.type, p.value]));
  const y = +parts.year, m = +parts.month, d = +parts.day;
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

/** ISO start/end of a lesson at Israel `hour:minute` on the Nth upcoming Sunday–Thursday. */
export function bookableSlot({ day = 1, hour = 10, minute = 0, minutes = 45, now = Date.now() } = {}) {
  if (!(day >= 1 && day <= 3)) throw new Error(`bookableSlot: day must be 1..3, got ${day}`);
  let seen = 0;
  // Start at 2 days ahead: "tomorrow" in Israel can still be today in UTC,
  // and the window's first day is tomorrow in UTC.
  for (let n = 2; n <= 6; n++) {
    const date = israelDate(now, n);
    if (date.weekday > 4) continue; // Friday and Saturday have shorter or no hours
    if (++seen !== day) continue;
    const guess = Date.UTC(date.y, date.m - 1, date.d, hour, minute);
    const startMs = guess - israelOffsetMinutes(guess) * 60_000;
    return { start: new Date(startMs).toISOString(), end: new Date(startMs + minutes * 60_000).toISOString() };
  }
  throw new Error(`bookableSlot: no ${day}th Sunday–Thursday in the window`);
}

/** The `n`th of several distinct hours on the first bookable day (1..6 → 09:00, 11:00 … 19:00,
 *  so even a 2-hour lesson ends by the 21:00 end of the teaching day),
 *  for tests that number their bookings and need each to keep its own hour and order. */
export function numberedSlot(n, minutes = 45) {
  if (!(n >= 1 && n <= 6)) throw new Error(`numberedSlot: n must be 1..6, got ${n}`);
  return bookableSlot({ day: 1, hour: 7 + 2 * n, minutes });
}
