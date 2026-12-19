// tests/unit/backend/booking/calendar-write.test.mjs
//
// The robot writes a lesson into the calendar it is given — each tutor has
// their own (migration 029). Google is faked; the key is made up here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { insertLessonEvent } from '../../../../frontend/lib/server/booking/calendar-write.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const SA = { email: 'robot@example-project.iam.gserviceaccount.com', privateKey };

function fakeGoogle(answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const a = answers.shift();
    const body = a.status === 204 ? null : typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
    return new Response(body, { status: a.status });
  };
  return { calls, fetchImpl };
}

test('the event goes into the calendar it is given, signed in as the robot', async () => {
  const g = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 200, body: { id: 'evt1' } }]);
  const event = { summary: 'שיעור' };
  const created = await insertLessonEvent(SA, 'lior-lessons@group.calendar.google.com', event, g.fetchImpl);
  assert.equal(created.id, 'evt1');

  assert.equal(g.calls[0].url, 'https://oauth2.googleapis.com/token');
  const [h, c, sig] = new URLSearchParams(String(g.calls[0].init.body)).get('assertion').split('.');
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).iss, SA.email);
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, sig, 'base64url'));

  assert.equal(g.calls[1].url, 'https://www.googleapis.com/calendar/v3/calendars/lior-lessons%40group.calendar.google.com/events');
  assert.equal(g.calls[1].init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(g.calls[1].init.body), event);
});

test("Google's refusal is the error, so the booking route can flag it", async () => {
  const insert = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 404, body: 'Not Found' }]);
  await assert.rejects(insertLessonEvent(SA, 'x@group.calendar.google.com', {}, insert.fetchImpl), /Calendar error 404: Not Found/);
  const token = fakeGoogle([{ status: 400, body: 'invalid_grant' }]);
  await assert.rejects(insertLessonEvent(SA, 'x@group.calendar.google.com', {}, token.fetchImpl), /Token error 400: invalid_grant/);
  assert.equal(token.calls.length, 1, 'no write without a token');
});

// ── create / update / cancel by calendar event id (migration 056) ─────────

const { createLessonEvent, updateLessonEvent, cancelLessonEvent } = await import('../../../../frontend/lib/server/booking/calendar-write.ts');
const CAL = 'lior-lessons@group.calendar.google.com';
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/lior-lessons%40group.calendar.google.com/events';

test('createLessonEvent hands back the id Google gave the event', async () => {
  const g = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 200, body: { id: 'evt42' } }]);
  assert.equal(await createLessonEvent(SA, CAL, { summary: 'שיעור' }, g.fetchImpl), 'evt42');
  assert.equal(g.calls[1].url, EVENTS);
});

test('createLessonEvent refuses an answer with no id, so a null never reaches bookings_v2', async () => {
  const g = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 200, body: {} }]);
  await assert.rejects(createLessonEvent(SA, CAL, {}, g.fetchImpl), /no event id/);
});

test('updateLessonEvent moves the event: new start, end from the duration, in Jerusalem time', async () => {
  const g = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 200, body: { id: 'evt42' } }]);
  const r = await updateLessonEvent(SA, CAL, 'evt42', { start: '2026-10-01T10:00:00.000Z', durationMin: 90 }, g.fetchImpl);
  assert.deepEqual(r, { ok: true });
  assert.equal(g.calls[1].url, `${EVENTS}/evt42`);
  assert.equal(g.calls[1].init.method, 'PATCH');
  assert.equal(g.calls[1].init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(g.calls[1].init.body), {
    start: { dateTime: '2026-10-01T10:00:00.000Z', timeZone: 'Asia/Jerusalem' },
    end: { dateTime: '2026-10-01T11:30:00.000Z', timeZone: 'Asia/Jerusalem' },
  });
});

test('updateLessonEvent can also carry the new title, description and place', async () => {
  const g = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 200, body: { id: 'evt42' } }]);
  await updateLessonEvent(SA, CAL, 'evt42', {
    start: '2026-10-01T10:00:00.000Z', durationMin: 60, summary: 'שיעור — דנה', location: 'https://meet.google.com/x',
  }, g.fetchImpl);
  const sent = JSON.parse(g.calls[1].init.body);
  assert.equal(sent.summary, 'שיעור — דנה');
  assert.equal(sent.location, 'https://meet.google.com/x');
  assert.ok(!('description' in sent));
});

test('cancelLessonEvent deletes the event', async () => {
  const g = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 204, body: '' }]);
  assert.deepEqual(await cancelLessonEvent(SA, CAL, 'evt42', g.fetchImpl), { ok: true });
  assert.equal(g.calls[1].url, `${EVENTS}/evt42`);
  assert.equal(g.calls[1].init.method, 'DELETE');
});

test('a legacy booking with no event id: update and cancel say so, touch nothing, throw nothing', async () => {
  for (const id of [null, undefined, '']) {
    const g = fakeGoogle([]);
    assert.deepEqual(await updateLessonEvent(SA, CAL, id, { start: '2026-10-01T10:00:00.000Z', durationMin: 60 }, g.fetchImpl),
      { ok: false, reason: 'no-event-id' });
    assert.deepEqual(await cancelLessonEvent(SA, CAL, id, g.fetchImpl), { ok: false, reason: 'no-event-id' });
    assert.equal(g.calls.length, 0, 'no call to Google');
  }
});

test('no service account configured: a result, not a crash', async () => {
  assert.deepEqual(await cancelLessonEvent(null, CAL, 'evt42'), { ok: false, reason: 'no-service-account' });
  assert.deepEqual(await updateLessonEvent(null, CAL, 'evt42', { start: '2026-10-01T10:00:00.000Z', durationMin: 60 }),
    { ok: false, reason: 'no-service-account' });
});

test('DELETE accepts already deleted but preserves the link when calendar access is unknown', async () => {
  const gone = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 410, body: 'Resource has been deleted' }]);
  assert.deepEqual(await cancelLessonEvent(SA, CAL, 'evt42', gone.fetchImpl), { ok: true });
  const hidden = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 404, body: 'Not Found' },
    { status: 403, body: 'Forbidden' }]);
  assert.deepEqual(await cancelLessonEvent(SA, CAL, 'evt42', hidden.fetchImpl),
    { ok: false, reason: 'failed', detail: 'Calendar error 404: Not Found' });
  const g = fakeGoogle([{ status: 200, body: { access_token: 'tok' } }, { status: 403, body: 'Forbidden' }]);
  const r = await updateLessonEvent(SA, CAL, 'evt42', { start: '2026-10-01T10:00:00.000Z', durationMin: 60 }, g.fetchImpl);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'failed');
  assert.match(r.detail, /Calendar error 403/);
  const t = fakeGoogle([{ status: 400, body: 'invalid_grant' }]);
  const rt = await cancelLessonEvent(SA, CAL, 'evt42', t.fetchImpl);
  assert.equal(rt.reason, 'failed');
  assert.match(rt.detail, /Token error 400/);
});

test('updateLessonEvent checks the event id first and never throws on a bad date', async () => {
  assert.deepEqual(await updateLessonEvent(SA, CAL, null, { start: 'not a date', durationMin: 60 }),
    { ok: false, reason: 'no-event-id' });
  assert.deepEqual(await updateLessonEvent(SA, CAL, 'evt42', { start: 'not a date', durationMin: 60 }),
    { ok: false, reason: 'failed', detail: 'invalid start or duration' });
  assert.deepEqual(await updateLessonEvent(SA, CAL, 'evt42', { start: '2026-10-01T10:00:00.000Z', durationMin: Number.NaN }),
    { ok: false, reason: 'failed', detail: 'invalid start or duration' });
});

test('updateLessonEvent rejects an out-of-range end before contacting Google', async () => {
  const g = fakeGoogle([]);
  const result = await updateLessonEvent(SA, CAL, 'evt42', {
    start: '+275760-09-13T00:00:00.000Z', durationMin: 1,
  }, g.fetchImpl);
  assert.deepEqual(result, { ok: false, reason: 'failed', detail: 'invalid start or duration' });
  assert.equal(g.calls.length, 0);
});

test('calendar changes return a failed result when fetch rejects without an error', async () => {
  for (const reason of [null, undefined]) {
    const reject = async () => { throw reason; };
    const expected = { ok: false, reason: 'failed', detail: 'Calendar request failed' };
    assert.deepEqual(await cancelLessonEvent(SA, CAL, 'evt42', reject), expected);
    assert.deepEqual(await updateLessonEvent(SA, CAL, 'evt42', {
      start: '2026-10-01T10:00:00.000Z', durationMin: 60,
    }, reject), expected);
  }
});

test('calendar helpers reject dot segments before contacting Google', async () => {
  const g = fakeGoogle([]);
  const patch = { start: '2026-10-01T10:00:00Z', durationMin: 60 };
  for (const segment of ['.', '..']) {
    await assert.rejects(createLessonEvent(SA, segment, {}, g.fetchImpl), /Invalid calendar ID/);
    for (const [calendar, event, detail] of [[CAL, segment, 'Invalid event ID'], [segment, 'evt42', 'Invalid calendar ID']]) {
      const failed = { ok: false, reason: 'failed', detail };
      assert.deepEqual(await updateLessonEvent(SA, calendar, event, patch, g.fetchImpl), failed);
      assert.deepEqual(await cancelLessonEvent(SA, calendar, event, g.fetchImpl), failed);
    }
  }
  assert.equal(g.calls.length, 0);
});
