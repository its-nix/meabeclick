import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { setTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { availableSlots } from '../../../../frontend/lib/server/booking/availability.ts';
import { createBookingHandlers } from '../../../../frontend/lib/server/booking/handlers.ts';
import { readSession } from '../../../../frontend/lib/server/auth/sessions.ts';
import { fixture } from '../tree-fixture.mjs';
import { NOW, OPEN_CALENDAR } from '../helpers.mjs';

const SITE = 'https://site.example';
const now = new Date('2026-12-20T06:00:00.000Z');
const quiet = OPEN_CALENDAR;

async function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('nikol@example.com', 'Nikol', 'tutor', ?)").run(NOW);
  setTutorCalendar(db, 1, { calendarId: 'cal@example.com', busyIcs: ['https://cal.example/n.ics'] });
  const sent = [];
  const deps = {
    db, readCalendar: async () => quiet, now: () => now, master: fixture(), drive: () => null,
    mailer: { send: async m => { sent.push(m); } }, calendar: null, siteUrl: SITE,
  };
  const slots = await availableSlots({ db, readCalendar: async () => quiet, now: () => now }, 90, null);
  return { db, sent, h: createBookingHandlers(deps), slots };
}

function bookingForm(slot, over = {}) {
  const f = new FormData();
  const fields = { firstName: 'Dana', lastName: 'Cohen', grade: '8', topic: 'alg.mid', minutes: '90', start: slot.start, mode: 'online', email: 'parent@example.com', phone: '0501234567', ...over };
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

/** A multipart POST with a real Content-Length, as a browser sends it. */
async function post(path, form, headers = {}) {
  const probe = new Request(`${SITE}${path}`, { method: 'POST', body: form });
  const body = new Uint8Array(await probe.arrayBuffer());
  return new Request(`${SITE}${path}`, {
    method: 'POST', body,
    headers: { 'content-type': probe.headers.get('content-type'), 'content-length': String(body.byteLength), origin: SITE, 'x-forwarded-for': '203.0.113.9', ...headers },
  });
}

test('the submit route refuses a body that is too big before reading it', async () => {
  const { h, db } = await setup();
  let read = false;
  const body = new ReadableStream({ pull() { read = true; throw new Error('read'); } }, { highWaterMark: 0 });
  const req = new Request(`${SITE}/book/submit`, {
    method: 'POST', body, duplex: 'half', headers: { origin: SITE, 'content-length': String(200 * 1024 * 1024), 'content-type': 'multipart/form-data; boundary=x' },
  });
  const res = await h.submit(req);
  assert.equal(res.status, 413);
  assert.equal(read, false);
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM rate_events').get().n), 0);
  const noLength = new Request(`${SITE}/book/submit`, { method: 'POST', body: new ReadableStream({ start(c) { c.close(); } }), duplex: 'half', headers: { origin: SITE } });
  assert.equal((await h.submit(noLength)).status, 411);
});

test('the slots route names the tutors and the one shown', async () => {
  const { h } = await setup();
  const res = await h.slots(new Request(`${SITE}/book/slots?minutes=90&tutor=1`));
  const body = await res.json();
  assert.deepEqual([body.tutor, body.tutors], [1, [{ id: 1, name: 'Nikol' }]]);
  assert.ok(body.slots.length > 0);
});

test('a cross-site submit is refused', async () => {
  const { h, slots } = await setup();
  assert.equal((await h.submit(await post('/book/submit', bookingForm(slots[0]), { origin: 'https://evil.example' }))).status, 403);
  assert.equal((await h.submit(new Request(`${SITE}/book/submit`))).status, 405);
});

test('results map to statuses', async () => {
  const { h, slots } = await setup();
  const [one, two] = await Promise.all([
    post('/book/submit', bookingForm(slots[0])),
    post('/book/submit', bookingForm(slots[0], { email: 'other@example.com' })),
  ]);
  const answers = await Promise.all([h.submit(one), h.submit(two)]);
  const booked = answers.find(r => r.status === 200), taken = answers.find(r => r.status === 409);
  assert.ok(booked && taken, answers.map(r => r.status).join());
  assert.equal(booked.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await booked.json(), { kind: 'booked', notSaved: [] });
  assert.deepEqual(await taken.json(), { kind: 'taken' });
  const refused = await h.submit(await post('/book/submit', bookingForm({ start: '2026-12-21T21:00:00.000Z' }, { email: 'late@example.com' })));
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), { kind: 'refused', code: 'not-offered' });
  const invalid = await h.submit(await post('/book/submit', bookingForm(slots[0], { email: 'nope' })));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).errors.email, 'email');
  let last;
  for (let i = 0; i < 11; i++) last = await h.submit(await post('/book/submit', bookingForm({ start: '2026-12-21T21:00:00.000Z' }, { email: 'many@example.com' })));
  assert.equal(last.status, 429);
  assert.deepEqual(await last.json(), { kind: 'refused', code: 'too-many' });
});

test('slots are listed for a length', async () => {
  const { h } = await setup();
  const res = await h.slots(new Request(`${SITE}/book/slots?minutes=90`, { headers: { 'x-forwarded-for': '203.0.113.9' } }));
  assert.equal(res.status, 200);
  const { slots } = await res.json();
  assert.ok(slots.length > 0);
  assert.deepEqual(Object.keys(slots[0]).sort(), ['dateLabel', 'end', 'start', 'timeLabel']);
  assert.equal((await h.slots(new Request(`${SITE}/book/slots?minutes=60`))).status, 400);
});

test('the confirm route signs in and goes to the done page', async () => {
  const { h, sent, slots, db } = await setup();
  await h.submit(await post('/book/submit', bookingForm(slots[0])));
  const later = (await availableSlots({ db, readCalendar: async () => quiet, now: () => now }, 90, null))[3];
  sent.length = 0;
  const held = await h.submit(await post('/book/submit', bookingForm(later, { firstName: 'Noa' })));
  assert.equal((await held.json()).kind, 'held');
  const t = sent[0].text.match(/t=([A-Za-z0-9_-]{43})/)[1];
  const form = new FormData();
  form.set('t', t);
  form.set('student', 'new');
  const res = await h.confirm(await post('/book/confirm/submit', form));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), `${SITE}/book/done`);
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, /^mb_session=[A-Za-z0-9_-]{43};/);
  assert.doesNotMatch(cookie, /Max-Age/i, 'a confirmation signs in for this browser session only');
  assert.equal(readSession(db, cookie.match(/^mb_session=([^;]+)/)[1], now).kind, 'family');
  const again = await h.confirm(await post('/book/confirm/submit', form));
  assert.equal(again.status, 303);
  assert.equal(again.headers.get('location'), `${SITE}/book/confirm?t=${t}&error=expired`);
});

const ROOT = new URL('../../../../frontend/app/book/', import.meta.url).pathname;
const routes = dir => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? routes(p) : n === 'route.ts' ? [p] : [];
});

test('the confirm page never confirms', () => {
  assert.doesNotMatch(readFileSync(join(ROOT, 'confirm/page.tsx'), 'utf8'), /confirmHold|bookingHandlers/);
});

test('the routes only delegate', () => {
  const found = routes(ROOT);
  assert.equal(found.length, 3);
  for (const p of found) {
    const src = readFileSync(p, 'utf8');
    assert.match(src, /bookingHandlers\(\)\.\w+\(req\)/, p);
    assert.ok(src.trim().split('\n').length <= 6, p);
  }
});

test('the proxy leaves the upload stream alone', () => {
  const src = readFileSync(new URL('../../../../frontend/proxy.ts', import.meta.url), 'utf8');
  assert.match(src.match(/matcher:\s*\[([^\]]+)\]/)[1], /book\/submit\$/);
});

test('a submitted form books the tutor it names', async () => {
  const { h, db } = await setup();
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('lior@example.com', 'Lior', 'tutor', ?)").run(NOW);
  setTutorCalendar(db, 2, { calendarId: 'l@example.com', busyIcs: ['https://cal.example/l.ics'] });
  const { slots } = await (await h.slots(new Request(`${SITE}/book/slots?minutes=90&tutor=2`))).json();
  assert.equal((await h.submit(await post('/book/submit', bookingForm(slots[0], { tutor: '2' })))).status, 200);
  assert.equal(Number(db.prepare('SELECT tutor_id FROM bookings').get().tutor_id), 2);
});
