// tests/unit/backend/booking/tutor-day.test.mjs
//
// One tutor's day: only the "זמין להוראה" events are bookable, and a failed
// feed closes the tutor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toTutorCalendar, tutorDay } from '../../../../frontend/lib/server/booking/tutor-day.ts';

const iv = (s, e) => ({ start: `2027-03-15T${s}:00.000Z`, end: `2027-03-15T${e}:00.000Z` });

test('only the tagged windows are bookable', () => {
  const w = iv('08:00', '12:00'), busy = iv('09:00', '10:00');
  const day = tutorDay(toTutorCalendar({ busy: [busy], windows: [w], taggedBusy: [], failed: 0 }), []);
  assert.deepEqual(day.windows, [w]);
  assert.deepEqual(day.calendar, [busy]);
});

test('a tutor whose feed failed, or was not read, is closed', () => {
  assert.deepEqual(toTutorCalendar({ busy: [], windows: [iv('08:00', '12:00')], taggedBusy: [], failed: 1 }).windows, []);
  assert.deepEqual(tutorDay(undefined, []).windows, []);
});
