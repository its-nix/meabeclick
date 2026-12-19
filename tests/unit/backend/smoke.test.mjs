// The smoke-test helper the runbook uses after the release: a test lesson that has started, then cancelling it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { addTutor } from '../../../frontend/lib/server/accounts.ts';
import { slotTaken } from '../../../frontend/lib/server/booking/store.ts';

const EMAIL = 'smoke-family@example.com';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'meabeclick.db');
  const db = openDatabase(path);
  const tutorId = addTutor(db, { email: 'tutor@example.com', name: 'Test Tutor', role: 'tutor' }, new Date().toISOString());
  db.close();
  const cli = (...args) => spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/smoke.mjs', ...args],
    { encoding: 'utf8', env: { ...process.env, MEABECLICK_DB_PATH: path } });
  const open = () => openDatabase(path);
  return { cli, open, tutorId };
}

function seed(s) {
  const r = s.cli('seed', '--email', EMAIL, '--tutor', 'tutor@example.com', '--phone', '0500000000');
  assert.equal(r.status, 0, r.stderr);
  const m = /^student (\d+) booking (\d+)\n$/.exec(r.stdout);
  assert.ok(m, r.stdout);
  assert.ok(!(r.stdout + r.stderr).includes(EMAIL));
  return { studentId: Number(m[1]), bookingId: Number(m[2]) };
}

test('seed makes a student with a lesson that has started', t => {
  const s = setup(t);
  const { studentId, bookingId } = seed(s);
  const db = s.open();
  const st = db.prepare('SELECT first_name, last_name, grade, levels, tutor_id FROM students WHERE id = ?').get(studentId);
  assert.deepEqual({ ...st }, { first_name: 'בדיקה', last_name: 'מערכת', grade: 8, levels: '[]', tutor_id: s.tutorId });
  const b = db.prepare('SELECT start, "end", minutes, mode, note, phone, contact_email, calendar_event_id, calendar_failed_at FROM bookings WHERE id = ?').get(bookingId);
  assert.ok(Date.parse(b.start) < Date.now());
  assert.ok(Date.parse(b.start) > Date.now() - 5 * 60_000);
  assert.equal(Date.parse(b.end) - Date.parse(b.start), 45 * 60_000);
  assert.deepEqual([b.minutes, b.mode, b.note, b.phone, b.contact_email, b.calendar_event_id, b.calendar_failed_at],
    [45, 'online', 'בדיקת מערכת', '0500000000', EMAIL, null, null]);
  db.close();
});

test('cancelling frees the slot and cancels the charge', t => {
  const s = setup(t);
  const { bookingId } = seed(s);
  const r = s.cli('cancel-booking', String(bookingId));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `cancelled ${bookingId}\n`);
  const db = s.open();
  const b = db.prepare('SELECT tutor_id, start, "end", status FROM bookings WHERE id = ?').get(bookingId);
  assert.equal(b.status, 'cancelled');
  assert.equal(slotTaken(db, b.tutor_id, b.start, b.end, new Date()), false);
  assert.equal(db.prepare('SELECT status FROM charges WHERE booking_id = ?').get(bookingId).status, 'cancelled');
  db.close();
  const again = s.cli('cancel-booking', String(bookingId));
  assert.equal(again.status, 1);
  assert.match(again.stderr, new RegExp(`^not cancelled ${bookingId}$`, 'm'));
});

test('a reported or paid lesson is not cancelled', t => {
  const s = setup(t);
  const reported = seed(s), paid = seed(s);
  let db = s.open();
  db.prepare(`INSERT INTO lesson_reports (booking_id, student_id, tutor_id, pdf_size, pdf_sha256, created_at) VALUES (?, ?, ?, 1, 'x', ?)`)
    .run(reported.bookingId, reported.studentId, s.tutorId, new Date().toISOString());
  db.prepare("UPDATE charges SET status = 'paid' WHERE booking_id = ?").run(paid.bookingId);
  db.close();
  const r = s.cli('cancel-booking', String(reported.bookingId));
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`not cancelled ${reported.bookingId}`));
  assert.equal(s.cli('cancel-booking', String(paid.bookingId)).status, 0);
  db = s.open();
  assert.equal(db.prepare('SELECT status FROM bookings WHERE id = ?').get(reported.bookingId).status, 'booked');
  assert.equal(db.prepare('SELECT status FROM charges WHERE booking_id = ?').get(paid.bookingId).status, 'paid');
  db.close();
});

test('bad arguments print the usage and exit 1; an unknown tutor is refused', t => {
  const s = setup(t);
  for (const args of [[], ['seed'], ['cancel-booking'], ['cancel-booking', 'x'], ['other']]) {
    const r = s.cli(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /usage/);
  }
  const r = s.cli('seed', '--email', EMAIL, '--tutor', 'nobody@example.com');
  assert.equal(r.status, 1);
  assert.ok(!(r.stdout + r.stderr).includes(EMAIL));
});
