// tests/unit/backend/booking/windows.test.mjs
//
// Merging tagged windows and clipping them to one Israel day. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeWindows, windowsOnDay } from '../../../../frontend/lib/server/booking/windows.ts';

const w = (s, e) => ({ start: `2027-03-15T${s}:00.000Z`, end: `2027-03-15T${e}:00.000Z` });

test('touching windows merge into one', () => {
  assert.deepEqual(mergeWindows([w('10:00', '12:00'), w('12:00', '14:00')]), [w('10:00', '14:00')]);
});

test('overlapping windows merge, and a contained one is absorbed', () => {
  assert.deepEqual(mergeWindows([w('10:00', '13:00'), w('12:00', '14:00')]), [w('10:00', '14:00')]);
  assert.deepEqual(mergeWindows([w('10:00', '14:00'), w('11:00', '12:00')]), [w('10:00', '14:00')]);
});

test('a gap keeps two windows', () => {
  assert.deepEqual(mergeWindows([w('10:00', '11:00'), w('12:00', '13:00')]), [w('10:00', '11:00'), w('12:00', '13:00')]);
});

test('unsorted input comes out sorted; empty stays empty', () => {
  assert.deepEqual(mergeWindows([w('12:00', '13:00'), w('08:00', '09:00')]), [w('08:00', '09:00'), w('12:00', '13:00')]);
  assert.deepEqual(mergeWindows([]), []);
});

test('a window across midnight is clipped to each day', () => {
  const win = [{ start: '2027-03-15T22:00:00.000Z', end: '2027-03-16T02:00:00.000Z' }];
  const d1s = Date.parse('2027-03-15T00:00:00.000Z'), d2s = Date.parse('2027-03-16T00:00:00.000Z'), d3s = Date.parse('2027-03-17T00:00:00.000Z');
  assert.deepEqual(windowsOnDay(win, d1s, d2s), [[Date.parse('2027-03-15T22:00:00.000Z'), d2s]]);
  assert.deepEqual(windowsOnDay(win, d2s, d3s), [[d2s, Date.parse('2027-03-16T02:00:00.000Z')]]);
});

test('windows outside the day are dropped; results are sorted', () => {
  const ds = Date.parse('2027-03-15T00:00:00.000Z'), de = Date.parse('2027-03-16T00:00:00.000Z');
  const out = windowsOnDay([w('12:00', '13:00'), w('08:00', '09:00'), { start: '2027-03-17T08:00:00.000Z', end: '2027-03-17T09:00:00.000Z' }], ds, de);
  assert.deepEqual(out, [[Date.parse('2027-03-15T08:00:00.000Z'), Date.parse('2027-03-15T09:00:00.000Z')], [Date.parse('2027-03-15T12:00:00.000Z'), Date.parse('2027-03-15T13:00:00.000Z')]]);
});
