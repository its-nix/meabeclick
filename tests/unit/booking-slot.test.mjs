import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookableSlot } from '../booking-slot.mjs';
import { bookableTime } from '../../src/lib/server/tutor-slots.ts';

const il = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

test('the test helper only hands out hours the booking endpoint accepts, every day of a year', () => {
  const base = Date.parse('2026-01-01T00:00:00Z');
  for (let h = 0; h < 365 * 24; h += 7) {
    const now = base + h * 3600_000;
    for (const day of [1, 2, 3]) for (const [hour, minutes] of [[8, 45], [10, 90], [19, 120]]) {
      const slot = bookableSlot({ day, hour, minutes, now });
      assert.ok(bookableTime(Date.parse(slot.start), Date.parse(slot.end), new Date(now)), `${new Date(now).toISOString()} day ${day} ${hour}:00`);
      assert.match(il(slot.start), new RegExp(`^(Sun|Mon|Tue|Wed|Thu) ${String(hour).padStart(2, '0')}:00$`));
    }
  }
});

test('the booking endpoint refuses a time that has passed or lies past the slot window', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const at = (iso, min = 45) => bookableTime(Date.parse(iso), Date.parse(iso) + min * 60_000, now);
  assert.equal(at('2026-12-17T10:00:00Z'), false, 'yesterday');
  assert.equal(at('2026-12-18T11:00:00Z'), false, 'an hour ago');
  assert.equal(at('2026-12-18T13:00:00Z'), true, 'later today: a page opened before midnight may still offer it');
  assert.equal(at('2026-12-25T10:00:00Z'), true, 'a week ahead');
  assert.equal(at('2026-12-27T10:00:00Z'), false, 'past the window');
  assert.equal(at('2030-01-01T10:00:00Z'), false, 'years ahead');
});

test('the window edges: starting exactly now is refused, ending exactly at the window end is accepted', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const windowEnd = Date.parse('2026-12-26T00:00:00Z'); // the UTC midnight after the 7th day
  assert.equal(bookableTime(now.getTime(), now.getTime() + 45 * 60_000, now), false, 'start === now');
  assert.equal(bookableTime(windowEnd - 45 * 60_000, windowEnd, now), true, 'end === window end');
  assert.equal(bookableTime(windowEnd - 45 * 60_000 + 1, windowEnd + 1, now), false, 'one millisecond past it');
});
