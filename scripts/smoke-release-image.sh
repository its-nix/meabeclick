#!/usr/bin/env bash
set -euo pipefail

image=${1:?Usage: smoke-release-image.sh IMAGE}
# No host volumes, credentials, listening ports, or outbound network.
container=$(docker run --detach --pull never --network none --read-only \
  --tmpfs /app/data:rw,nosuid,nodev,size=64m,uid=1000,gid=1000,mode=0700 \
  --env HOST=127.0.0.1 --env PORT=3000 \
  --env SITE_URL=http://127.0.0.1:3000 --env ORIGIN=http://127.0.0.1:3000 \
  --env PROTOCOL_HEADER=x-forwarded-proto \
  --env DATA_DIR=/app/data --env PORTAL_DIR=/app/data \
  --env CODEX_HOME=/app/data/ci-codex \
  --env ADMIN_PASSWORD=ci-synthetic-tutor --env SESSION_SECRET=ci-synthetic-session \
  --env GOOGLE_LOGIN_CLIENT_ID=ci-synthetic.apps.googleusercontent.com \
  --env GOOGLE_LOGIN_CLIENT_SECRET=ci-synthetic-secret \
  --env CALENDAR_ID=ci-calendar@example.test \
  --env CALENDAR_ICS_URLS=http://127.0.0.1:3001/empty.ics \
  --env CALENDAR_ALLOW_PRIVATE_FEEDS=1 \
  --env NATIVE_LESSON_AUTHORING_ENABLED=false \
  --env NATIVE_QUESTIONNAIRE_GRACE_MINUTES=0 \
  "$image")
# The grace is 0 because the near booking below must reach the worker at once; a real
# booking that close to its lesson waits up to 10 minutes for quiz answers.

cleanup() {
  local status=$?
  if [[ "$status" != 0 ]]; then docker logs "$container" >&2 || true; fi
  docker rm --force --volumes "$container" >/dev/null || true
}
trap cleanup EXIT

# Executes in the container so the application can stay on an isolated loopback.
docker exec -i "$container" node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3000';
const request = (path, options = {}) => fetch(new URL(path, origin), {
  redirect: 'manual', signal: AbortSignal.timeout(5000), ...options,
});
const post = (path, body, cookie = '') => request(path, {
  method: 'POST', headers: { 'content-type': 'application/json', cookie, origin },
  body: JSON.stringify(body),
});
async function waitFor(check, label) {
  const deadline = Date.now() + 25_000;
  let lastError;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch (error) { lastError = error; }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${label}`, { cause: lastError });
}

// The app refuses feeds that are not public https; the isolated container opts
// out so it can read this loopback one, and the run checks that it did.
let calendarReads = 0;
const calendar = createServer((_req, res) => {
  calendarReads += 1;
  res.writeHead(200, { 'content-type': 'text/calendar' });
  res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n');
});
await new Promise(resolve => calendar.listen(3001, '127.0.0.1', resolve));
try {
  await waitFor(async () => (await request('/api/me')).ok, 'the packaged app to start');
  mkdirSync(process.env.CODEX_HOME, { recursive: true });
  assert.match(execFileSync('codex', ['--version'], { encoding: 'utf8', timeout: 10_000 }), /codex/);
  assert.equal((await request('/booking')).status, 200, 'the public booking page renders');
  const verification = await request('/googlee4e7a66298594aeb.html');
  assert.equal(verification.status, 200, 'the Google domain ownership proof remains public');
  assert.equal((await verification.text()).trim(), 'google-site-verification: googlee4e7a66298594aeb.html');

  const login = await post('/api/login', { password: 'ci-synthetic-tutor' });
  assert.equal(login.status, 200, 'the tutor can sign in');
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(cookie, 'tutor login returned a session cookie');
  assert.deepEqual(await (await request('/api/me', { headers: { cookie } })).json(), { authenticated: true });

  const HOUR = 3_600_000;
  // Inside the 72h preparation horizon (the server default): the worker claims it.
  const near = new Date(Math.floor((Date.now() + 24 * HOUR) / HOUR) * HOUR);
  // Beyond the horizon: its preparation waits and nothing is claimed. Still
  // inside the 7-day window the booking page offers (bookableTime), which
  // POST /api/book enforces.
  const distant = new Date(Date.now() + 5 * 24 * HOUR);
  const book = (name, email, start) => post('/api/book', {
    name, subject: 'מתמטיקה', level: 'כיתה ט',
    email, phone: '0501234567',
    start: start.toISOString(), end: new Date(start.getTime() + 45 * 60_000).toISOString(), durationMin: 45,
  });
  const booking = await book('תלמיד בדיקת שחרור', 'release-smoke@example.test', near);
  assert.equal(booking.status, 200, 'the synthetic booking completes');
  const result = await booking.json();
  assert.ok(calendarReads > 0, 'the booking read the synthetic calendar feed');
  assert.equal(result.familyEmailed, false, 'the smoke sends no email');
  assert.equal(new URL(result.portal.link).origin, origin);
  assert.ok(new URL(result.portal.link).hash, 'booking returned a family handoff');
  const later = await book('תלמיד בדיקת שחרור מאוחר', 'release-smoke-later@example.test', distant);
  assert.equal(later.status, 200, 'the distant synthetic booking completes');
  const laterResult = await later.json();

  const jobFor = code => {
    const db = new DatabaseSync('/app/data/results.db', { readOnly: true });
    try {
      return db.prepare(`
        SELECT j.booking_id, j.student_id FROM native_lesson_jobs j
        JOIN students_v2 s ON s.id = j.student_id WHERE s.code = ?
      `).get(code);
    } finally { db.close(); }
  };
  const job = jobFor(result.portal.code);
  assert.ok(job, 'the runtime created the native preparation job');
  const laterJob = jobFor(laterResult.portal.code);
  assert.ok(laterJob, 'the runtime created the distant native preparation job');

  const path = `/api/native-lessons/${job.booking_id}`;
  assert.equal((await request(path)).status, 401, 'draft API is private');
  const preparation = { request: 'תרגול פונקציות', priorKnowledge: 'מכיר גרפים בסיסיים' };
  assert.equal((await post(path, { studentId: job.student_id, preparation }, cookie)).status, 200);
  await waitFor(async () => {
    const response = await request(path, { headers: { cookie } });
    if (!response.ok) return false;
    const { job: prepared } = await response.json();
    return prepared.state === 'needs-preparation' && prepared.reason === 'authoring_disabled' && prepared.bundle === null;
  }, 'the private preparation worker to handle the booking');
  const waiting = await (await request(`/api/native-lessons/${laterJob.booking_id}`, { headers: { cookie } })).json();
  assert.equal(waiting.job.state, 'queued', 'a booking beyond the horizon is not claimed');
  assert.equal(waiting.job.bundle, null, 'a booking beyond the horizon has no draft');
  console.log('Release image smoke passed: boot, tutor session, near and distant bookings, private preparation job');
} finally {
  await new Promise(resolve => calendar.close(resolve));
}
JS
