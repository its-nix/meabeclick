import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { startServer, familySession } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

// `day` '01'..'05' names a distinct slot; the same name is the same slot.
const slotFor = day => bookableSlot({ day: 1, hour: 8 + 2 * Number(day), minutes: 45 });
const body = (day, extra = {}) => ({
  name: 'תלמיד לדוגמה', subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567',
  email: 'source-family@example.test', durationMin: 45, mode: 'online',
  ...slotFor(day),
  ...extra,
});
const book = (baseUrl, day, extra = {}, cookie) => fetch(baseUrl + '/api/book', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body(day, extra)),
});
const snapshots = db => db.prepare('SELECT heard_from, heard_from_detail FROM bookings_v2 ORDER BY id').all().map(r => ({ ...r }));
const source = db => db.prepare('SELECT source FROM family_acquisition_sources').get()?.source;

test('ask once, carry forward, correct current/future only, and never carry other free text', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  const db = new DatabaseSync(dbPath);
  try {
    const first = await (await book(baseUrl, '01', { heardFrom: 'other', heardDetail: 'synthetic source' })).json();
    const cookie = await familySession(first.portal.link);
    assert.equal(source(db), 'other');
    const page = await fetch(baseUrl + '/booking', { headers: { Cookie: cookie } });
    assert.equal(page.status, 200);
    const directives = page.headers.get('cache-control')?.split(/,\s*/) ?? [];
    assert.ok(directives.includes('private') && directives.includes('no-store'));
    const html = (await page.text()).replaceAll('\\"', '"');
    assert.match(html, /"?acquisitionSource"?:"other"/, 'authenticated loader includes the saved source');
    assert.match(html, /"?askSource"?:false/, 'a family with a saved source is not asked again');
    assert.doesNotMatch(html, /synthetic source/);
    const signedOut = await fetch(baseUrl + '/booking');
    assert.equal(signedOut.status, 200);
    const publicHtml = (await signedOut.text()).replaceAll('\\"', '"');
    assert.match(publicHtml, /"?acquisitionSource"?:null/);
    assert.match(publicHtml, /"?askSource"?:false/, 'a signed-out visitor may be a returning family');
    assert.doesNotMatch(publicHtml, /source-family@example\.test|synthetic source/);
    assert.equal((await book(baseUrl, '02', {}, cookie)).status, 200);
    assert.equal((await book(baseUrl, '03', { heardFrom: 'google', heardDetail: 'must not stick' }, cookie)).status, 200);
    assert.equal((await book(baseUrl, '04', {}, cookie)).status, 200);
    assert.equal(source(db), 'google');
    assert.deepEqual(snapshots(db), [
      { heard_from: 'other', heard_from_detail: 'synthetic source' },
      { heard_from: 'other', heard_from_detail: null },
      { heard_from: 'google', heard_from_detail: null },
      { heard_from: 'google', heard_from_detail: null },
    ]);
    assert.equal((await book(baseUrl, '04', { heardFrom: 'school' }, cookie)).status, 409);
    assert.equal(source(db), 'google', 'a failed booking cannot change the default');
    const other = await book(baseUrl, '05', {
      name: 'Other family', email: 'other-source@example.test', phone: '0501112456', heardFrom: 'friend',
    });
    assert.equal(other.status, 200);
    const secondCookie = await familySession((await other.json()).portal.link);
    for (const [Cookie, saved, hidden, ownEmail, otherFamily] of [
      [cookie, 'google', 'friend', 'source-family@example.test', /Other family|other-source@example\.test/],
      [secondCookie, 'friend', 'google', 'other-source@example.test', /תלמיד לדוגמה|source-family@example\.test/],
    ]) {
      const booking = await fetch(baseUrl + '/booking', { headers: { Cookie } });
      assert.equal(booking.status, 200);
      const data = (await booking.text()).replaceAll('\\"', '"');
      assert.match(data, new RegExp(`"?acquisitionSource"?:"${saved}"`));
      assert.doesNotMatch(data, new RegExp(`"?acquisitionSource"?:"${hidden}"`));
      assert.ok(data.includes(ownEmail));
      assert.doesNotMatch(data, otherFamily);
      assert.doesNotMatch(data, /synthetic source|must not stick/);
    }
  } finally { db.close(); await stop(); }
});

test('skipped/invalid new answers become explicit unknown; unknown returning families can update', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  const db = new DatabaseSync(dbPath);
  try {
    const first = await (await book(baseUrl, '01', { heardFrom: 'not-a-source' })).json();
    const cookie = await familySession(first.portal.link);
    assert.equal(source(db), 'unknown');
    assert.equal((await book(baseUrl, '02', {}, cookie)).status, 200);
    assert.equal((await book(baseUrl, '03', { heardFrom: 'friend' }, cookie)).status, 200);
    assert.equal((await book(baseUrl, '04', { heardFrom: 'invalid' }, cookie)).status, 200);
    assert.deepEqual(snapshots(db).map(r => r.heard_from), ['unknown', 'unknown', 'friend', 'friend']);
  } finally { db.close(); await stop(); }
});

test('a new family is asked after its first booking, and the answer reaches that booking once', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  const db = new DatabaseSync(dbPath);
  const answer = (json, headers = {}) => fetch(baseUrl + '/api/family/source', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(json),
  });
  try {
    const first = await (await book(baseUrl, '01')).json();
    assert.equal(first.askSource, true);
    const Cookie = await familySession(first.portal.link);
    assert.equal((await answer({ heardFrom: 'friend' })).status, 401);
    assert.equal((await answer({ heardFrom: 'carrier-pigeon' }, { Cookie })).status, 400);
    assert.equal((await answer({ heardFrom: 'friend' }, { Cookie, Origin: 'https://elsewhere.example' })).status, 403);
    assert.equal(source(db), 'unknown');
    assert.equal((await answer({ heardFrom: 'other', heardDetail: '  שלט  ברחוב ' }, { Cookie })).status, 200);
    assert.equal(source(db), 'other');
    assert.deepEqual(snapshots(db), [{ heard_from: 'other', heard_from_detail: 'שלט ברחוב' }]);
    assert.equal((await answer({ heardFrom: 'google' }, { Cookie })).status, 409);
    assert.equal(source(db), 'other');
    const second = await (await book(baseUrl, '02', {}, Cookie)).json();
    assert.equal(second.askSource, undefined, 'a returning family is not asked');
  } finally { db.close(); await stop(); }
});

test('signed-out known-family corrections apply only after confirmation', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  const db = new DatabaseSync(dbPath);
  try {
    await book(baseUrl, '01', { heardFrom: 'friend' });
    const held = await (await book(baseUrl, '02', { heardFrom: 'school' })).json();
    assert.equal(held.awaitingConfirmation, true);
    assert.equal(source(db), 'friend');
    assert.equal(snapshots(db).length, 1);
    const hold = db.prepare('SELECT id, expires_at FROM pending_bookings').get();
    const payload = 'p.' + hold.id + '.' + Date.parse(hold.expires_at);
    const token = payload + '.' + createHmac('sha256', 'test-secret-not-a-real-one').update(payload).digest('base64url');
    const confirmed = await fetch(baseUrl + '/api/book', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: token }),
    });
    assert.equal(confirmed.status, 200);
    assert.equal(source(db), 'school');
    assert.deepEqual(snapshots(db).map(r => r.heard_from), ['friend', 'school']);
  } finally { db.close(); await stop(); }
});
