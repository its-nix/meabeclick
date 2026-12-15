// tests/characterization/availability-calendar-mode.test.mjs
//
// A tutor in calendar mode is bookable only inside timed events titled
// "זמין להוראה" in their own feed (docs/superpowers/specs, calendar
// availability). The feeds are served from this process, so the built server
// reads real ICS; Nikol (id 1) is the calendar-mode tutor, Lior (id 2) the
// hours-mode one when a test gives him a feed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { startServer, login } from './harness.mjs';
import { buildBookingWindow, ilMinutesToUTC } from '../../src/lib/server/tutor-slots.ts';

const day = buildBookingWindow().days.find(d => d.getUTCDay() !== 6); // a weekday, so the hours-mode tutor in these tests has hours that day
const WIN_START = ilMinutesToUTC(day, 10 * 60);
const WIN_END = ilMinutesToUTC(day, 12 * 60);
const OUTSIDE = ilMinutesToUTC(day, 15 * 60);
const stamp = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
const iso = ms => new Date(ms).toISOString();
const TAGGED = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:window@test',
  `DTSTART:${stamp(WIN_START)}`, `DTEND:${stamp(WIN_END)}`, 'SUMMARY:זמין להוראה', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const EMPTY = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';

/** Serves `/nikol.ics` (tagged window, or a 500 when `broken`), `/lior.ics` (empty)
 *  and `/second.ics` (always a 500: a second address that cannot be read). */
async function feeds() {
  const state = { broken: false };
  const server = createServer((req, res) => {
    if (req.url === '/nikol.ics' && state.broken) { res.writeHead(500); res.end(); return; }
    if (req.url === '/second.ics') { res.writeHead(500); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/calendar' });
    res.end(req.url === '/nikol.ics' ? TAGGED : EMPTY);
  });
  server.unref();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { state, nikol: `${base}/nikol.ics`, lior: `${base}/lior.ics`, second: `${base}/second.ics`, close: () => server.close() };
}

function run(dbPath, sql, ...params) {
  const db = new DatabaseSync(dbPath);
  try { return db.prepare(sql).run(...params); } finally { db.close(); }
}
const rows = (dbPath, sql) => {
  const db = new DatabaseSync(dbPath);
  try { return db.prepare(sql).all(); } finally { db.close(); }
};
const nikolReadsCalendar = dbPath => run(dbPath, `UPDATE teachers SET availability_source = 'calendar' WHERE id = 1`);
const liorTakesBookings = (dbPath, url) => run(dbPath,
  `UPDATE teachers SET calendar_id = 'lior-lessons@example.com', busy_ics = ? WHERE id = 2`, url);
const slots = async (baseUrl, query = '') =>
  (await fetch(`${baseUrl}/api/availability?duration=45${query}`)).json();
const book = (baseUrl, start, headers = {}) => {
  const end = iso(Date.parse(start) + 45 * 60_000);
  return fetch(`${baseUrl}/api/book`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ name: 'דנה', subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567',
      email: 'dana@example.com', durationMin: 45, start, end }),
  });
};

test('a calendar-mode tutor offers slots only inside the tagged windows; an hours-mode tutor still offers the default hours', async () => {
  const feed = await feeds();
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: feed.nikol } });
  try {
    nikolReadsCalendar(dbPath);
    liorTakesBookings(dbPath, feed.lior);
    const nikol = await slots(baseUrl, '&tutor=1');
    assert.ok(nikol.slots.length > 0, 'the tagged window offers slots');
    for (const s of nikol.slots) {
      assert.ok(Date.parse(s.start) >= WIN_START && Date.parse(s.end) <= WIN_END, `${s.start} is outside the window`);
    }
    assert.equal(nikol.calendarFailures, 0);
    const lior = await slots(baseUrl, '&tutor=2');
    assert.ok(lior.slots.some(s => Date.parse(s.start) >= WIN_END), "Lior's default hours reach beyond Nikol's window");
  } finally { await stop(); feed.close(); }
});

test('a calendar-mode tutor whose feed cannot be read offers nothing, and the failure is counted', async () => {
  const feed = await feeds();
  feed.state.broken = true;
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: feed.nikol } });
  try {
    nikolReadsCalendar(dbPath);
    const r = await slots(baseUrl, '&tutor=1');
    assert.deepEqual(r.slots, []);
    assert.equal(r.calendarFailures, 1);
    assert.doesNotMatch(JSON.stringify(r), /127\.0\.0\.1|nikol\.ics/);
  } finally { await stop(); feed.close(); }
});

test('a calendar-mode tutor with two addresses, one unreadable, offers nothing until the bad address is removed', async () => {
  const feed = await feeds();
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: `${feed.nikol} ${feed.second}` } });
  try {
    nikolReadsCalendar(dbPath);
    const closed = await slots(baseUrl, '&tutor=1');
    assert.deepEqual(closed.slots, [], 'the readable address has a window with free time, but the tutor fails closed');
    assert.equal(closed.calendarFailures, 1);
    assert.doesNotMatch(JSON.stringify(closed), /127\.0\.0\.1|\.ics/);

    run(dbPath, `UPDATE teachers SET busy_ics = ? WHERE id = 1`, feed.nikol);
    const open = await slots(baseUrl, '&tutor=1');
    assert.ok(open.slots.length > 0, 'with the bad address removed the window offers slots');
    for (const s of open.slots) {
      assert.ok(Date.parse(s.start) >= WIN_START && Date.parse(s.end) <= WIN_END, `${s.start} is outside the window`);
    }
    assert.equal(open.calendarFailures, 0);
  } finally { await stop(); feed.close(); }
});

test('a family cannot book a calendar-mode tutor outside the windows; the tutor can', async () => {
  const feed = await feeds();
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: feed.nikol } });
  try {
    nikolReadsCalendar(dbPath);
    const start = iso(OUTSIDE);
    const refused = await book(baseUrl, start);
    assert.equal(refused.status, 409, await refused.text());
    assert.deepEqual(rows(dbPath, 'SELECT id FROM bookings_v2'), []);

    const inside = await book(baseUrl, iso(WIN_START));
    assert.equal(inside.status, 200, 'inside the window a family is booked');
    assert.equal(rows(dbPath, 'SELECT id FROM bookings_v2').length, 1);

    const byTutor = await book(baseUrl, start, { Cookie: await login(baseUrl) });
    assert.equal(byTutor.status, 200, await byTutor.text());
    assert.deepEqual(rows(dbPath, 'SELECT start FROM bookings_v2 ORDER BY id').map(r => Date.parse(r.start)),
      [WIN_START, OUTSIDE]);
  } finally { await stop(); feed.close(); }
});

test('with the feed unreadable a family cannot book an hour that was inside a window; the tutor can', async () => {
  const feed = await feeds();
  feed.state.broken = true;
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: feed.nikol } });
  try {
    nikolReadsCalendar(dbPath);
    const start = iso(WIN_START);
    const refused = await book(baseUrl, start);
    assert.equal(refused.status, 409, await refused.text());
    assert.deepEqual(rows(dbPath, 'SELECT id FROM bookings_v2'), [], 'no booking is created while the feed is unreadable');

    const byTutor = await book(baseUrl, start, { Cookie: await login(baseUrl) });
    assert.equal(byTutor.status, 200, await byTutor.text());
    assert.deepEqual(rows(dbPath, 'SELECT start FROM bookings_v2').map(r => Date.parse(r.start)), [WIN_START]);
  } finally { await stop(); feed.close(); }
});

const preview = (baseUrl, id, cookie) =>
  fetch(`${baseUrl}/api/teachers/${id}/availability-preview`, { headers: cookie ? { cookie } : {} });

test('the dashboard preview is owner-only, shows the tagged window, and never carries an address', async () => {
  const feed = await feeds();
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: feed.nikol } });
  try {
    nikolReadsCalendar(dbPath);
    assert.equal((await preview(baseUrl, 1)).status, 401);
    const cookie = await login(baseUrl);
    assert.equal((await preview(baseUrl, 999, cookie)).status, 404);

    const r = await preview(baseUrl, 1, cookie);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const text = await r.text();
    assert.doesNotMatch(text, /127\.0\.0\.1|nikol\.ics|http/);
    const body = JSON.parse(text);
    assert.deepEqual(body.ranges, [{ start: iso(WIN_START), end: iso(WIN_END) }]);
    assert.deepEqual([body.totalMinutes, body.low, body.failedFeeds, body.allDayTagged], [120, true, 0, 0]);
  } finally { await stop(); feed.close(); }
});

test('the dashboard preview of a feed that cannot be read has no ranges and counts the failure', async () => {
  const feed = await feeds();
  feed.state.broken = true;
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: feed.nikol } });
  try {
    nikolReadsCalendar(dbPath);
    const body = await (await preview(baseUrl, 1, await login(baseUrl))).json();
    assert.deepEqual([body.ranges, body.totalMinutes, body.low, body.failedFeeds], [[], 0, true, 1]);
  } finally { await stop(); feed.close(); }
});

test('a tutor in calendar mode can be booked on a Saturday; an hours-mode tutor still cannot', async () => {
  const saturday = buildBookingWindow().days.find(d => d.getUTCDay() === 6);
  const start = ilMinutesToUTC(saturday, 10 * 60);
  const end = ilMinutesToUTC(saturday, 12 * 60);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:sat@test',
    `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, 'SUMMARY:זמין להוראה', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/calendar' });
    res.end(req.url === '/nikol.ics' ? ics : EMPTY);
  });
  server.unref();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { baseUrl, dbPath, stop } = await startServer({ env: { CALENDAR_ICS_URLS: `${base}/nikol.ics` } });
  try {
    nikolReadsCalendar(dbPath);
    liorTakesBookings(dbPath, `${base}/lior.ics`);
    const nikol = await slots(baseUrl, '&tutor=1');
    assert.ok(nikol.slots.length > 0, 'the Saturday window offers slots');
    for (const s of nikol.slots) assert.ok(Date.parse(s.start) >= start && Date.parse(s.end) <= end, `${s.start} is outside the Saturday window`);
    const booked = await book(baseUrl, nikol.slots[0].start);
    assert.equal(booked.status, 200, await booked.clone().text());
    const lior = await slots(baseUrl, '&tutor=2');
    assert.ok(!lior.slots.some(s => new Date(s.start).getTime() >= start && new Date(s.start).getTime() < end), 'Lior is not offered on Saturday');
  } finally { await stop(); server.close(); }
});
