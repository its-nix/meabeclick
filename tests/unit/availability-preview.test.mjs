// tests/unit/availability-preview.test.mjs
//
// What the dashboard shows a tutor in calendar mode: the free ranges the
// booking page would offer, their total, and what was ignored. Pure: no
// database, no network. 2027-03-14 is a Sunday; Israel is UTC+2 that week.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewOf, LOW_AVAILABILITY_MINUTES } from '../../src/lib/server/availability-preview.ts';
import { buildBookingWindow } from '../../src/lib/server/tutor-slots.ts';

const { days } = buildBookingWindow(new Date('2027-03-14T10:00:00.000Z')); // Mon 15 … Sun 21, no Saturday
const win = (date, from, to) => ({ start: `2027-03-${date}T${from}:00.000Z`, end: `2027-03-${date}T${to}:00.000Z` });
const calendarDay = (windows, calendar = []) => ({ hours: {}, windows, calendar, bookings: [] });
const read = (windows, over = {}) => ({ failed: 0, windows, allDayTagged: 0, nearMiss: 0, ...over });
const preview = (windows, calendar, over) => previewOf(days, calendarDay(windows, calendar), read(windows, over));

test('the low-hours line is four hours', () => {
  assert.equal(LOW_AVAILABILITY_MINUTES, 240);
});

test('3 free hours is low, and the ranges come back as ISO times', () => {
  const windows = [win('15', '14:00', '16:00'), win('16', '14:00', '15:00')];
  const p = preview(windows);
  assert.deepEqual(p.ranges, windows);
  assert.equal(p.totalMinutes, 180);
  assert.equal(p.low, true);
  assert.deepEqual([p.failedFeeds, p.allDayTagged, p.saturdayTagged, p.nearMiss], [0, 0, 0, 0]);
});

test('4 free hours is not low', () => {
  const p = preview([win('15', '14:00', '16:00'), win('16', '14:00', '16:00')]);
  assert.equal(p.totalMinutes, 240);
  assert.equal(p.low, false);
});

test('a window fully covered by a busy event counts nothing', () => {
  const windows = [win('15', '14:00', '16:00')];
  const p = preview(windows, [win('15', '13:00', '17:00')]);
  assert.deepEqual(p.ranges, []);
  assert.equal(p.totalMinutes, 0);
  assert.equal(p.low, true);
});

test('a busy event and its buffer take their part out of a window', () => {
  const p = preview([win('15', '14:00', '18:00')], [win('15', '15:00', '16:00')]);
  assert.deepEqual(p.ranges, [win('15', '14:00', '15:00'), win('15', '16:30', '18:00')]);
  assert.equal(p.totalMinutes, 150);
});

test('a feed that could not be read closes the tutor: no ranges, the count says why', () => {
  const windows = [win('15', '14:00', '20:00')];
  const p = previewOf(days, calendarDay(windows), read(windows, { failed: 1 }));
  assert.deepEqual(p.ranges, []);
  assert.equal(p.totalMinutes, 0);
  assert.equal(p.failedFeeds, 1);
  assert.equal(p.low, true);
});

test('tagged Saturday windows are counted, never offered', () => {
  const windows = [win('15', '14:00', '20:00'), win('20', '08:00', '10:00'), win('20', '12:00', '14:00')];
  const p = preview(windows);
  assert.equal(p.saturdayTagged, 2);
  assert.deepEqual(p.ranges, [win('15', '14:00', '20:00')]);
});

test('Saturday is Saturday in Israel time: Friday 23:00 UTC is already Saturday there', () => {
  const p = preview([win('19', '22:30', '23:30')]);
  assert.equal(p.saturdayTagged, 1);
});

test('all-day tagged events come through from the read', () => {
  assert.equal(preview([win('15', '14:00', '16:00')], [], { allDayTagged: 3 }).allDayTagged, 3);
});

test('hours mode previews the weekly template', () => {
  const day = { hours: { 1: ['16:00', '18:00'] }, windows: null, calendar: [], bookings: [] };
  const p = previewOf(days, day, read([], { allDayTagged: 1 }));
  assert.deepEqual(p.ranges, [win('15', '14:00', '16:00')]);
  assert.equal(p.allDayTagged, 1);
});

test('near misses come through from the read, and do not change the ranges', () => {
  const windows = [win('15', '14:00', '16:00')];
  const p = preview(windows, [], { nearMiss: 2 });
  assert.equal(p.nearMiss, 2);
  assert.deepEqual(p.ranges, windows);
});
