// tests/unit/backend/booking/slots.test.mjs
//
// Free slots per tutor, and which tutor takes one hour. Pure: no database,
// no network. Monday 2027-03-15 and Friday 2027-03-19 are UTC+2 in Israel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tutorSlots, unionSlots, offers, pickTutor, ilMinutesToUTC, withinHours, freeRanges } from '../../../../frontend/lib/server/booking/slots.ts';
import { DEFAULT_HOURS } from '../../../../frontend/lib/shared/teaching-hours.ts';

const SUN = new Date('2027-03-14T00:00:00.000Z');
const MON = new Date('2027-03-15T00:00:00.000Z');
const FRI = new Date('2027-03-19T00:00:00.000Z');
const day = (over = {}) => ({ hours: DEFAULT_HOURS, calendar: [], bookings: [], ...over });
const times = slots => slots.map(s => s.timeLabel);

test('the default window: 08:00 to a 21:00 end, Friday to 16:00', () => {
  const mon = times(tutorSlots([MON], day(), 90));
  assert.equal(mon[0], '08:00');
  assert.equal(mon.at(-1), '19:30');
  assert.equal(times(tutorSlots([FRI], day(), 90)).at(-1), '14:30');
});

test("a tutor's own hours, with a day off and a short day", () => {
  const hours = { 1: ['10:00', '14:00'], 5: ['08:00', '10:00'] };   // Sunday off
  assert.deepEqual(times(tutorSlots([MON], day({ hours }), 90)), ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30']);
  assert.deepEqual(tutorSlots([SUN], day({ hours }), 45), [], 'Sunday is a day off');
  assert.deepEqual(times(tutorSlots([FRI], day({ hours }), 45)), ['08:00', '08:30', '09:00']);
});

test('their calendar blocks with a 30-minute buffer, their lessons with a 15-minute break', () => {
  // 10:00–11:00 Israel.
  const busy = [{ start: '2027-03-15T08:00:00.000Z', end: '2027-03-15T09:00:00.000Z' }];
  const afterEvent = times(tutorSlots([MON], day({ calendar: busy }), 45));
  assert.ok(afterEvent.includes('09:00'), 'free right up to the event');
  assert.ok(!afterEvent.includes('09:30'), '09:30–10:15 runs into it');
  assert.ok(!afterEvent.includes('11:00') && afterEvent.includes('11:30'), '30 minutes clear after it');
  const afterLesson = times(tutorSlots([MON], day({ bookings: busy }), 45));
  assert.ok(afterLesson.includes('11:15') && !afterLesson.includes('11:00'), '15 minutes clear after a lesson');
});

test('a slot is offered once, whichever tutors have it, and never says whose', () => {
  const nikol = tutorSlots([MON], day({ hours: { 1: ['08:00', '10:00'] } }), 45);
  const lior = tutorSlots([MON], day({ hours: { 1: ['09:00', '11:00'] } }), 45);
  const both = unionSlots([lior, nikol]);
  assert.deepEqual(times(both), ['08:00', '08:30', '09:00', '09:30', '10:00']);
  assert.deepEqual(Object.keys(both[0]).sort(), ['dateLabel', 'dayOfWeek', 'end', 'start', 'timeLabel']);
});

test('on the day the clocks change, 08:00 is still 08:00 in Israel', () => {
  // Israel moves to summer time on Friday 2027-03-26.
  const dst = new Date('2027-03-26T00:00:00.000Z');
  assert.equal(new Date(ilMinutesToUTC(dst, 8 * 60)).toISOString(), '2027-03-26T05:00:00.000Z');
  assert.equal(tutorSlots([dst], day(), 45)[0].timeLabel, '08:00');
});

test('offers: inside their hours, clear of the buffer, and nothing else', () => {
  // Monday 10:00–14:00 Israel (08:00–12:00Z); busy 11:00–11:30 Israel, clear from 12:00.
  const t = day({ hours: { 1: ['10:00', '14:00'] }, calendar: [{ start: '2027-03-15T09:00:00.000Z', end: '2027-03-15T09:30:00.000Z' }] });
  assert.equal(offers(t, '2027-03-15T08:00:00.000Z', '2027-03-15T08:45:00.000Z'), true, '10:00–10:45');
  assert.equal(offers(t, '2027-03-15T07:30:00.000Z', '2027-03-15T08:15:00.000Z'), false, 'starts before their day');
  assert.equal(offers(t, '2027-03-15T09:45:00.000Z', '2027-03-15T10:30:00.000Z'), false, 'inside the buffer');
  assert.equal(offers(t, '2027-03-15T10:00:00.000Z', '2027-03-15T10:45:00.000Z'), true, '12:00 is clear');
  assert.equal(offers(t, '2027-03-15T11:30:00.000Z', '2027-03-15T12:15:00.000Z'), false, 'ends after their day');
  assert.equal(offers(t, '2027-03-14T08:00:00.000Z', '2027-03-14T08:45:00.000Z'), false, 'Sunday is a day off');
});

// Monday 10:00–11:30 Israel.
const AT = ['2027-03-15T08:00:00.000Z', '2027-03-15T09:30:00.000Z'];
const busyAt = [{ start: AT[0], end: AT[1] }];
const NIKOL = { id: 1 }, LIOR = { id: 2 };
const days = (over) => (t) => day(over[t.id] ?? {});

test('Nikol first when both are free', () => {
  assert.equal(pickTutor([NIKOL, LIOR], ...AT, days({})), NIKOL);
});

test('Lior when Nikol is busy in her calendar, or has a lesson booked then', () => {
  assert.equal(pickTutor([NIKOL, LIOR], ...AT, days({ 1: { calendar: busyAt } })), LIOR);
  assert.equal(pickTutor([NIKOL, LIOR], ...AT, days({ 1: { bookings: busyAt } })), LIOR);
});

test('nobody, when both are busy', () => {
  assert.equal(pickTutor([NIKOL, LIOR], ...AT, days({ 1: { bookings: busyAt }, 2: { calendar: busyAt } })), null);
});

test('the tutor whose hours have the slot, before one whose day has ended', () => {
  // 19:30–21:00 Israel: after Nikol's day ends at 18:00, inside Lior's.
  const late = ['2027-03-15T17:30:00.000Z', '2027-03-15T19:00:00.000Z'];
  assert.equal(pickTutor([NIKOL, LIOR], ...late, days({ 1: { hours: { 1: ['08:00', '18:00'] } } })), LIOR);
});

test("outside everyone's hours, the first tutor with nothing then still gets it, as one tutor always did", () => {
  // Saturday 2027-03-20, 10:00 Israel.
  const sat = ['2027-03-20T08:00:00.000Z', '2027-03-20T09:30:00.000Z'];
  assert.equal(pickTutor([NIKOL, LIOR], ...sat, days({})), NIKOL);
  assert.equal(pickTutor([NIKOL, LIOR], ...sat, days({ 1: { bookings: [{ start: sat[0], end: sat[1] }] } })), LIOR);
});

/* Final review, Important #2: the second pass must not hand a tutor an
   hour outside their own day just because the tutor whose day it is, is
   busy — that is a stale page meeting a taken hour, and the answer is 409. */
test("a tutor is never given an hour outside their own day, even when the tutor whose day it is, is busy", () => {
  // 19:30–21:00 Israel on Monday: Nikol has it booked; Lior's Monday ends at 18:00.
  const late = ['2027-03-15T17:30:00.000Z', '2027-03-15T19:00:00.000Z'];
  const nikolBooked = { bookings: [{ start: late[0], end: late[1] }] };
  assert.equal(pickTutor([NIKOL, LIOR], ...late, days({ 1: nikolBooked, 2: { hours: { 1: ['08:00', '18:00'] } } })), null);
  assert.equal(pickTutor([NIKOL, LIOR], ...late, days({ 1: nikolBooked, 2: { hours: {} } })), null, 'nor when he has no days at all');
});

test('inside their day, a tutor with nothing at that hour still takes it, even inside a buffer', () => {
  // Nikol alone, a calendar event ending exactly at the lesson's start: no clash, inside her hours.
  const at = ['2027-03-15T10:00:00.000Z', '2027-03-15T10:45:00.000Z'];
  assert.equal(pickTutor([NIKOL], ...at, days({ 1: { calendar: [{ start: '2027-03-15T09:00:00.000Z', end: at[0] }] } })), NIKOL);
});

/* Calendar mode: a tutor's tagged "available to teach" events are the
   hours. Monday 2027-03-15 is UTC+2, so 10:00 Israel is 08:00Z. */
const win = (from, to, date = '2027-03-15') => ({ start: `${date}T${from}:00.000Z`, end: `${date}T${to}:00.000Z` });
const MON_10_12 = win('08:00', '10:00'); // 10:00–12:00 Israel

test('windows replace the hours', () => {
  const t = day({ windows: [MON_10_12] }); // DEFAULT_HOURS stay present but are ignored
  assert.deepEqual(times(tutorSlots([MON], t, 45)), ['10:00', '10:30', '11:00'], 'the last lesson ends 11:45');
  assert.deepEqual(tutorSlots([SUN], t, 45), [], 'no window that day');
});

test('a tagged Saturday window is offered like any other day; weekly hours never offer Saturday', () => {
  const SAT = new Date('2027-03-20T00:00:00.000Z'); // Israel UTC+2
  const sat = win('08:00', '10:00', '2027-03-20');   // 10:00–12:00 Israel
  const fri = win('08:00', '10:00', '2027-03-19');
  const t = day({ windows: [sat] });
  assert.deepEqual(times(tutorSlots([SAT], t, 45)), ['10:00', '10:30', '11:00'], 'slots');
  assert.equal(freeRanges([SAT], t).length, 1, 'free ranges');
  assert.equal(offers(t, '2027-03-20T08:00:00.000Z', '2027-03-20T08:45:00.000Z'), true, 'offers');
  assert.equal(withinHours(t, '2027-03-20T08:00:00.000Z', '2027-03-20T08:45:00.000Z'), true, 'withinHours');
  const hoursMode = day({});
  assert.deepEqual(tutorSlots([SAT], hoursMode, 45), [], 'hours mode: no Saturday slots');
  assert.equal(offers(hoursMode, '2027-03-20T08:00:00.000Z', '2027-03-20T08:45:00.000Z'), false, 'hours mode: not offered');
  const f = day({ windows: [fri] });
  assert.deepEqual(times(tutorSlots([FRI], f, 45)), ['10:00', '10:30', '11:00']);
  assert.equal(freeRanges([FRI], f).length, 1);
  assert.equal(offers(f, '2027-03-19T08:00:00.000Z', '2027-03-19T08:45:00.000Z'), true);
  assert.equal(withinHours(f, '2027-03-19T08:00:00.000Z', '2027-03-19T08:45:00.000Z'), true);
});

test('touching windows offer a lesson across the boundary', () => {
  const t = day({ windows: [win('08:00', '09:00'), win('09:00', '10:00')] }); // 10:00–11:00 + 11:00–12:00
  const got = times(tutorSlots([MON], t, 90));
  assert.ok(got.includes('10:00') && got.includes('10:30'), got.join());
});

test('an empty windows list offers nothing, while undefined still offers the default hours', () => {
  assert.deepEqual(tutorSlots([MON], day({ windows: [] }), 45), []);
  assert.equal(offers(day({ windows: [] }), '2027-03-15T08:00:00.000Z', '2027-03-15T08:45:00.000Z'), false);
  assert.equal(withinHours(day({ windows: [] }), '2027-03-15T08:00:00.000Z', '2027-03-15T08:45:00.000Z'), false);
  assert.equal(tutorSlots([MON], day({ windows: undefined }), 45)[0].timeLabel, '08:00');
  assert.equal(tutorSlots([MON], day({ windows: null }), 45)[0].timeLabel, '08:00');
});

test('busy events and booked lessons carve a window with the 30/15-minute buffers', () => {
  // Window 10:00–14:00; calendar 11:00–11:30; lesson 12:30–13:00 (Israel).
  const t = day({
    windows: [win('08:00', '12:00')],
    calendar: [win('09:00', '09:30')],
    bookings: [win('10:30', '11:00')],
  });
  assert.deepEqual(times(tutorSlots([MON], t, 30)), ['10:00', '10:30', '12:00', '13:15']);
});

test('offers() and withinHours() agree with tutorSlots across a window-mode day', () => {
  const t = day({ windows: [win('08:00', '12:00')], calendar: [win('09:00', '09:30')] });
  const slots = tutorSlots([MON], t, 45);
  assert.ok(slots.length > 0);
  for (const s of slots) {
    assert.equal(offers(t, s.start, s.end), true, s.timeLabel);
    assert.equal(withinHours(t, s.start, s.end), true, s.timeLabel);
  }
  const out = (a, b) => [`2027-03-15T${a}:00.000Z`, `2027-03-15T${b}:00.000Z`];
  assert.equal(offers(t, ...out('07:15', '08:00')), false, 'before the window');
  assert.equal(withinHours(t, ...out('07:15', '08:00')), false);
  assert.equal(offers(t, ...out('11:30', '12:15')), false, 'runs past the window');
  assert.equal(withinHours(t, ...out('11:30', '12:15')), false);
  assert.equal(withinHours(t, ...out('09:00', '09:30')), true, 'inside the window, busy or not');
  assert.equal(offers(t, ...out('09:00', '09:30')), false);
  assert.equal(offers(t, '2027-03-14T08:00:00.000Z', '2027-03-14T08:45:00.000Z'), false, 'a day with no window');
});

test('freeRanges is what remains of the windows, not cut by lesson length', () => {
  const t = day({ windows: [win('08:00', '12:00')], calendar: [win('09:00', '09:30')] });
  assert.deepEqual(freeRanges([MON], t), [
    { start: '2027-03-15T08:00:00.000Z', end: '2027-03-15T09:00:00.000Z' },
    { start: '2027-03-15T10:00:00.000Z', end: '2027-03-15T12:00:00.000Z' },
  ]);
  assert.deepEqual(freeRanges([MON], day({ windows: [] })), []);
  // Hours mode too: Monday 10:00–14:00 Israel with nothing busy.
  assert.deepEqual(freeRanges([MON], day({ hours: { 1: ['10:00', '14:00'] } })), [
    { start: '2027-03-15T08:00:00.000Z', end: '2027-03-15T12:00:00.000Z' },
  ]);
});

test('pickTutor: a calendar-mode tutor takes an hour outside their windows only when asked by tutor', () => {
  // 15:00–15:45 Israel on Monday: outside the window, outside the hours of hours-mode Lior.
  const at = ['2027-03-15T13:00:00.000Z', '2027-03-15T13:45:00.000Z'];
  const cal = { windows: [MON_10_12] };
  const closed = { hours: { 1: ['10:00', '12:00'] } }; // a day that excludes `at`: pass three is open to anyone
  assert.equal(pickTutor([NIKOL], ...at, days({ 1: { ...cal, hours: {} } })), null, 'calendar mode: no');
  assert.equal(pickTutor([NIKOL], ...at, days({ 1: { ...cal, hours: {} } }), true), NIKOL, 'byTutor: yes');
  assert.equal(pickTutor([NIKOL], ...at, days({ 1: { ...cal, calendar: [{ start: at[0], end: at[1] }] } }), true), null, 'byTutor but busy');
  assert.equal(pickTutor([LIOR], ...at, days({ 2: closed })), LIOR, 'hours mode unchanged');
  assert.equal(pickTutor([LIOR], ...at, days({ 2: closed }), true), LIOR, 'hours mode unchanged by byTutor');
  // Another candidate in hours mode still takes it by pass three.
  assert.equal(pickTutor([NIKOL, LIOR], ...at, days({ 1: cal, 2: closed })), LIOR);
});

test('a window keeps its local time on the day the clocks change', () => {
  // Friday 2027-03-26 is UTC+3: 10:00–12:00 Israel is 07:00–09:00Z.
  const dst = new Date('2027-03-26T00:00:00.000Z');
  const t = day({ windows: [{ start: '2027-03-26T07:00:00.000Z', end: '2027-03-26T09:00:00.000Z' }] });
  assert.deepEqual(times(tutorSlots([dst], t, 45)), ['10:00', '10:30', '11:00']);
});

test('calendar mode: an event ending as a window opens still buffers into it; hours mode is unchanged', () => {
  const meeting = win('07:00', '08:00'); // 09:00–10:00 Israel
  const t = day({ windows: [MON_10_12], calendar: [meeting] });
  assert.deepEqual(times(tutorSlots([MON], t, 45)), ['10:30', '11:00']);
  assert.equal(offers(t, '2027-03-15T08:00:00.000Z', '2027-03-15T08:45:00.000Z'), false, '10:00–10:45 is inside the buffer');
  assert.equal(offers(t, '2027-03-15T08:30:00.000Z', '2027-03-15T09:15:00.000Z'), true, '10:30–11:15');
  assert.equal(freeRanges([MON], t)[0].start, '2027-03-15T08:30:00.000Z', 'ranges start 10:30');
  assert.equal(withinHours(t, '2027-03-15T08:00:00.000Z', '2027-03-15T08:45:00.000Z'), true, 'still inside the window');
  // Same layout, hours mode with hours starting 10:00: the old rule, 10:00 stays free.
  const h = day({ hours: { 1: ['10:00', '12:00'] }, calendar: [meeting] });
  assert.equal(tutorSlots([MON], h, 45)[0].timeLabel, '10:00');
  assert.equal(offers(h, '2027-03-15T08:00:00.000Z', '2027-03-15T08:45:00.000Z'), true);
  assert.equal(freeRanges([MON], h)[0].start, '2027-03-15T08:00:00.000Z');
});

test('offers() agrees with tutorSlots on a window with a meeting buffered into it', () => {
  const t = day({ windows: [MON_10_12], calendar: [win('07:00', '08:00')], bookings: [win('08:45', '09:15')] });
  const slots = tutorSlots([MON], t, 30);
  assert.ok(slots.length > 0);
  for (const s of slots) assert.equal(offers(t, s.start, s.end), true, s.timeLabel);
  // Every 15-minute start across the window: offers() and the slots agree on the 30-minute grid points.
  const starts = new Set(slots.map(s => s.start));
  for (let at = Date.parse('2027-03-15T08:00:00.000Z'); at <= Date.parse('2027-03-15T09:30:00.000Z'); at += 30 * 60_000) {
    assert.equal(offers(t, new Date(at).toISOString(), new Date(at + 30 * 60_000).toISOString()), starts.has(new Date(at).toISOString()));
  }
});

/* Israel's clocks change on 2027-03-26 (forward, at 02:00) and 2026-10-25
   (back, at 02:00): those Israel days are 23 and 25 hours long. A tagged
   window is clipped to the Israel day, so its edges must come from that
   day's own local midnights, not from the offset at noon. */
const startsOf = (days, t, minutes) => tutorSlots(days, t, minutes).map(s => s.start);

test('a window across Israel midnight into the day clocks go forward: no hour on both days', () => {
  const THU = new Date('2027-03-25T00:00:00.000Z'), FRI_DST = new Date('2027-03-26T00:00:00.000Z');
  // Thu 22:00 (UTC+2) to Fri 03:00 (UTC+3) Israel = 20:00Z to 00:00Z. Midnight is 22:00Z.
  const t = day({ windows: [{ start: '2027-03-25T20:00:00.000Z', end: '2027-03-26T00:00:00.000Z' }] });
  assert.deepEqual(startsOf([THU], t, 60), ['2027-03-25T20:00:00.000Z', '2027-03-25T20:30:00.000Z', '2027-03-25T21:00:00.000Z']);
  assert.deepEqual(startsOf([FRI_DST], t, 60), ['2027-03-25T22:00:00.000Z', '2027-03-25T22:30:00.000Z', '2027-03-25T23:00:00.000Z']);
  const both = startsOf([THU, FRI_DST], t, 30);
  assert.equal(new Set(both).size, both.length, 'no hour is offered on two days');
  assert.equal(both.length, 8, 'and none is lost: 4 hours of 30-minute lessons');
});

test('a window ending at 24:00 on the day clocks go forward ends at that Israel midnight', () => {
  const FRI_DST = new Date('2027-03-26T00:00:00.000Z');
  // Fri 18:00 Israel (UTC+3) to Sat 02:00 = 15:00Z to 23:00Z; Friday's Israel day ends 21:00Z.
  const t = day({ windows: [{ start: '2027-03-26T15:00:00.000Z', end: '2027-03-26T23:00:00.000Z' }] });
  const starts = startsOf([FRI_DST], t, 60);
  assert.equal(starts.at(0), '2027-03-26T15:00:00.000Z');
  assert.equal(starts.at(-1), '2027-03-26T20:00:00.000Z', 'the last hour ends at 24:00 Israel, 21:00Z');
});

test('a window from 00:00 on the day clocks go back keeps its first hour', () => {
  const SUN_DST = new Date('2026-10-25T00:00:00.000Z');
  // Sun 00:00 Israel is still UTC+3 (21:00Z Sat); the day is 25 hours long.
  const t = day({ windows: [{ start: '2026-10-24T21:00:00.000Z', end: '2026-10-25T01:00:00.000Z' }] });
  const starts = startsOf([SUN_DST], t, 60);
  assert.equal(starts.at(0), '2026-10-24T21:00:00.000Z', 'the hour after 00:00 is not lost');
  assert.equal(starts.at(-1), '2026-10-25T00:00:00.000Z');
  // And the day's end: Sun 22:00 (UTC+2) to Mon 02:00 = 20:00Z to 00:00Z; Sunday ends at 22:00Z.
  const MON_DST = new Date('2026-10-26T00:00:00.000Z');
  const late = day({ windows: [{ start: '2026-10-25T20:00:00.000Z', end: '2026-10-26T00:00:00.000Z' }] });
  assert.deepEqual(startsOf([SUN_DST], late, 120), ['2026-10-25T20:00:00.000Z']);
  assert.deepEqual(startsOf([MON_DST], late, 120), ['2026-10-25T22:00:00.000Z']);
});
