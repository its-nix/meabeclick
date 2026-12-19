import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as dates from '../../../frontend/lib/shared/dates.ts';

test('booking day chips show only the weekday, including across month boundaries', () => {
  assert.equal(typeof dates.bookingDayLabel, 'function');
  assert.equal(dates.bookingDayLabel('יום שני, 2 נובמבר'), 'שני');
  assert.equal(dates.bookingDayLabel('יום רביעי, 30 דצמבר'), 'רביעי');
  assert.equal(dates.bookingDayLabel('יום שישי, 1 ינואר'), 'שישי');
  assert.equal(dates.bookingDayLabel('יום שבת, 31 אוקטובר'), 'שבת');
  assert.equal(dates.bookingDayLabel('תאריך אחר'), 'תאריך אחר');
});

