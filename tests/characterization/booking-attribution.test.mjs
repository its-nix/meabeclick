// tests/characterization/booking-attribution.test.mjs
// Split from booking.test.mjs: each test starts its own server, and one file
// holding all of them ran close to the 90 s per-file limit in CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, login, familySession } from './harness.mjs';

/** A fixed future slot. Dates are literals so the test never depends on "now". */
const SLOT = { start: '2027-03-15T10:00:00+02:00', end: '2027-03-15T10:45:00+02:00' };

// `email` is required since the family-access rebuild: it is the address
// the portal link is sent to, and identity for a returning family. See the
// 'booking-requires-email' entry in expected-changes.mjs.
const booking = (over = {}) => ({
  name: 'דנה כהן', subject: 'מתמטיקה', request: 'פונקציות',
  phone: '0501234567', email: 'dana@example.com', level: 'כיתה י', durationMin: 45,
  ...SLOT, ...over,
});

// ── Attribution (marketing funnel, task 3) ──────────────────────────────
//
// The booking's own `attribution` (first-touch UTM + visitorId, sent by
// src/lib/marketing.ts's attribution()) and `heardFrom` (the optional
// self-report question) land on the bookings_v2 row itself, and the
// server writes its own `lesson_scheduled` event carrying that SAME
// attribution — see the doc comment on the recordEvent call in
// src/routes/api/book/+server.ts for why that write is guarded rather than
// transactional with the booking insert.

// 36 hex/dash characters — what crypto.randomUUID() (src/lib/marketing.ts's
// initMarketing) actually mints, and the shape VISITOR_ID_RE requires.
const VALID_VISITOR_ID = 'bbbbbbbb-1111-2222-3333-444444444444';

test('a booking with attribution stores source_utm and heard_from, and writes a lesson_scheduled event', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        attribution: {
          utm: { source: 'google', medium: 'cpc', campaign: 'back-to-school', content: 'ad1' },
          visitorId: VALID_VISITOR_ID,
        },
        heardFrom: 'instagram',
      })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT id, source_utm, heard_from FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    db.close();

    assert.equal(b.heard_from, 'instagram');
    assert.ok(b.source_utm, 'attribution must be stored on the booking row');
    const stored = JSON.parse(b.source_utm);
    assert.equal(stored.utm.source, 'google');
    assert.equal(stored.utm.medium, 'cpc');
    assert.equal(stored.utm.campaign, 'back-to-school');
    assert.equal(stored.utm.content, 'ad1');
    assert.equal(stored.visitorId, VALID_VISITOR_ID);
  } finally { await stop(); }
});

test('a visitorId that does not look like a minted uuid is dropped, not stored as given', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        attribution: { utm: { source: 'google' }, visitorId: 'forged-visitor-id' },
      })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT source_utm FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    db.close();
    const stored = JSON.parse(b.source_utm);
    assert.equal(stored.utm.source, 'google', 'the rest of attribution must still be stored');
    assert.equal(stored.visitorId, null, 'a malformed visitorId must not be stored as given');
  } finally { await stop(); }
});

test('an invalid heardFrom is stored as explicit unknown without blocking the booking', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ heardFrom: 'carrier-pigeon' })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT heard_from FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    db.close();
    assert.equal(b.heard_from, 'unknown', 'an unrecognised answer must not be stored as if it were real');
  } finally { await stop(); }
});

test('a lesson_scheduled event is written with the booking id and its attribution UTM', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        attribution: {
          utm: { source: 'newsletter', medium: 'email' },
          visitorId: VALID_VISITOR_ID,
        },
      })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT id FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    const ev = db.prepare(`SELECT * FROM marketing_events WHERE event = 'lesson_scheduled' ORDER BY id DESC LIMIT 1`).get();
    db.close();

    assert.ok(ev, 'a lesson_scheduled event must be written');
    assert.equal(ev.booking_id, b.id);
    assert.equal(ev.utm_source, 'newsletter');
    assert.equal(ev.utm_medium, 'email');
    assert.equal(ev.visitor_id, VALID_VISITOR_ID);
  } finally { await stop(); }
});

test('a lesson_scheduled event is not written when the tutor books for a family herself', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const cookie = await login(baseUrl);
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(booking()),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const n = db.prepare(`SELECT COUNT(*) AS n FROM marketing_events WHERE event = 'lesson_scheduled'`).get().n;
    db.close();
    assert.equal(n, 0, "the tutor booking for a family herself is not a visitor's own funnel step");
  } finally { await stop(); }
});

test('a signed-in family can correct its source on a successful booking', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const first = await (await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ heardFrom: 'instagram' })),
    })).json();
    assert.equal(first.portal.isNewFamily, true);

    const cookie = await familySession(first.portal.link);
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(booking({
        name: 'ילד שני', durationMin: 45,
        start: '2027-04-10T10:00:00+02:00', end: '2027-04-10T10:45:00+02:00',
        heardFrom: 'google',
        heardDetail: 'should not stick',
      })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT heard_from, heard_from_detail FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    db.close();
    assert.equal(b.heard_from, 'google', 'an authenticated family may correct its own source');
    assert.equal(b.heard_from_detail, null);
  } finally { await stop(); }
});

test('a booking without attribution still succeeds, and its lesson_scheduled event carries no UTM', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT id, source_utm, heard_from FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    const ev = db.prepare(`SELECT * FROM marketing_events WHERE event = 'lesson_scheduled' ORDER BY id DESC LIMIT 1`).get();
    db.close();

    assert.equal(b.source_utm, null);
    assert.equal(b.heard_from, 'unknown');
    assert.ok(ev, 'an untracked booking must still be counted in the funnel');
    assert.equal(ev.booking_id, b.id);
    assert.equal(ev.utm_source, null);
    assert.equal(ev.visitor_id, null);
  } finally { await stop(); }
});

test('an oversize attribution field is trimmed, never crashes the booking', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const longSource = 'x'.repeat(500);
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        attribution: { utm: { source: longSource }, visitorId: 'v' },
      })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT source_utm FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    db.close();
    const stored = JSON.parse(b.source_utm);
    assert.ok(stored.utm.source.length <= 100, 'attribution strings must be capped, same limit as marketing.ts');
  } finally { await stop(); }
});

test('אחר stores a short explanation, and the same text on any other choice is dropped', async () => {
  const { HEARD_DETAIL_MAX } = await import('../../src/lib/marketing-labels.ts');
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const other = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        heardFrom: 'other',
        heardDetail: '  מודעה\nבקבוצת   הורים  ' + 'א'.repeat(200),
        email: 'other-source@example.com',
        name: 'אחר',
      })),
    });
    assert.equal(other.status, 200);

    const google = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        heardFrom: 'google',
        heardDetail: 'should not stick',
        email: 'google-source@example.com',
        name: 'גוגל',
        start: '2027-05-02T10:00:00+02:00',
        end: '2027-05-02T10:45:00+02:00',
      })),
    });
    assert.equal(google.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const rows = db.prepare(`SELECT heard_from, heard_from_detail FROM bookings_v2 ORDER BY id`).all();
    db.close();

    const explained = rows.find(r => r.heard_from === 'other');
    assert.ok(explained);
    assert.equal(explained.heard_from_detail.length, HEARD_DETAIL_MAX);
    assert.equal(explained.heard_from_detail.startsWith('מודעה בקבוצת הורים'), true);

    const searched = rows.find(r => r.heard_from === 'google');
    assert.ok(searched);
    assert.equal(searched.heard_from_detail, null);
  } finally { await stop(); }
});

test('a landing referrer is stored on the booking as an origin', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        attribution: {
          utm: { source: 'google', medium: 'organic' },
          visitorId: VALID_VISITOR_ID,
          referrer: 'https://www.google.com/search?q=secret-query',
        },
      })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT source_utm FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    const ev = db.prepare(`SELECT referrer FROM marketing_events WHERE event = 'lesson_scheduled' ORDER BY id DESC LIMIT 1`).get();
    db.close();
    const stored = JSON.parse(b.source_utm);
    assert.equal(stored.referrer, 'https://www.google.com');
    assert.equal(stored.utm.source, 'google');
    assert.equal(ev.referrer, 'https://www.google.com');
  } finally { await stop(); }
});
