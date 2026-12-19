// tests/unit/backend/booking/tutor-day.test.mjs
//
// One tutor's day from the new settings object: a failed feed closes a
// calendar-mode tutor; in hours mode a tagged busy event still blocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toTutorCalendar, tutorDay } from '../../../../frontend/lib/server/booking/tutor-day.ts';
import { DEFAULT_HOURS } from '../../../../frontend/lib/shared/teaching-hours.ts';

const settings = (over = {}) => ({
  availabilitySource: 'hours', teachingHours: DEFAULT_HOURS, calendarId: 'cal@example.com',
  busyIcs: ['https://cal.example/a.ics'], meetUrl: null, ...over,
});
const iv = (s, e) => ({ start: `2027-03-15T${s}:00.000Z`, end: `2027-03-15T${e}:00.000Z` });

test('a calendar-mode tutor whose feed failed is closed', () => {
  const w = iv('08:00', '12:00');
  const cal = toTutorCalendar(settings({ availabilitySource: 'calendar' }), { busy: [], windows: [w], taggedBusy: [], failed: 1 });
  assert.deepEqual(cal.windows, []);
  assert.deepEqual(tutorDay(settings({ availabilitySource: 'calendar' }), cal, []).windows, []);
});

test('in hours mode a tagged busy event still blocks', () => {
  const busy = iv('08:00', '09:00');
  const tagged = iv('10:00', '11:00');
  const cal = toTutorCalendar(settings(), { busy: [busy], windows: [], taggedBusy: [tagged], failed: 0 });
  assert.deepEqual(cal.busy, [busy, tagged]);
  assert.equal(cal.windows, null);
  const day = tutorDay(settings(), cal, []);
  assert.equal(day.windows, null);
  assert.equal(day.hours, DEFAULT_HOURS);
});
