import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OPS_PROBLEM_TEXT, opsProblems, opsAlertEmail, runOpsHealth } from '../../../../frontend/lib/server/cron/ops-health.ts';
import { createCronHandlers } from '../../../../frontend/lib/server/cron/handlers.ts';
import { freshDb, lesson, now, NOW, HOUR, recordingMailer, throwingMailer, addTutor } from './cron-fixture.mjs';

const CODES = ['backup-stale', 'lessons-backup-stale', 'drive-broken', 'mail-missing', 'jobs-failed', 'calendar-failed', 'reminder-failed'];

function backupDir(ageHours = 1, name = 'meabeclick-2026-12-19-0300.db') {
  const dir = mkdtempSync(join(tmpdir(), 'ops-health-'));
  const file = join(dir, name);
  writeFileSync(file, 'x');
  const t = new Date(now.getTime() - ageHours * HOUR);
  utimesSync(file, t, t);
  return dir;
}

function healthyDb() {
  const db = freshDb();
  addTutor(db, 'owner@example.com', 'owner');
  const owner = db.prepare("SELECT id FROM tutors WHERE email = 'owner@example.com'").get().id;
  db.prepare(`INSERT INTO drive_connection (id, google_email, client_id, sealed_token, connected_by, connected_at, status, checked_at)
    VALUES (1, 'owner@example.com', 'client', 'sealed', ?, ?, 'ok', ?)`).run(owner, NOW, NOW);
  return db;
}

const { mailer: okMailer } = recordingMailer();

test('a healthy box has no problems', () => {
  assert.deepEqual(opsProblems(healthyDb(), { backupDir: backupDir(), mailer: okMailer }, now), []);
});

test('with the lesson agent on, its nightly copy must have reached Drive', () => {
  const db = healthyDb(), o = { backupDir: backupDir(), mailer: okMailer, lessonAgent: true };
  assert.deepEqual(opsProblems(db, o, now), ['lessons-backup-stale']);
  db.exec("PRAGMA foreign_keys = OFF");
  db.prepare(`INSERT INTO drive_files (drive_id, folder_key, name, kind, mime_type, size, sha256, created_at)
    VALUES ('d', 'backups', 'lessons-x.tar', 'backup', 'x', 1, 'h', ?)`).run(new Date(now.getTime() - 25 * HOUR).toISOString());
  assert.deepEqual(opsProblems(db, o, now), []);
  assert.deepEqual(opsProblems(db, o, new Date(now.getTime() + 2 * HOUR)).filter(p => p.startsWith('lessons')), ['lessons-backup-stale']);
});

test('each problem is found', () => {
  const at = (db, o = {}) => opsProblems(db, { backupDir: backupDir(), mailer: okMailer, ...o }, now);

  assert.deepEqual(at(healthyDb(), { backupDir: backupDir(27) }), ['backup-stale']);
  assert.deepEqual(at(healthyDb(), { backupDir: backupDir(1, 'results-2026-12-19.db') }), ['backup-stale']);
  assert.deepEqual(at(healthyDb(), { backupDir: join(tmpdir(), 'no-such-backups-dir-x') }), ['backup-stale']);

  const broken = healthyDb();
  broken.prepare("UPDATE drive_connection SET status = 'broken'").run();
  assert.deepEqual(at(broken), ['drive-broken']);
  const none = healthyDb();
  none.prepare('DELETE FROM drive_connection').run();
  assert.deepEqual(at(none), ['drive-broken']);

  assert.deepEqual(at(healthyDb(), { mailer: null }), ['mail-missing']);

  const jobs = healthyDb();
  const recent = new Date(now.getTime() - 3 * HOUR).toISOString();
  const old = new Date(now.getTime() - 49 * HOUR).toISOString();
  jobs.prepare(`INSERT INTO jobs (kind, key, payload, state, run_after, created_at, updated_at) VALUES ('k', 'a', '{}', 'failed', ?, ?, ?)`).run(old, old, old);
  assert.deepEqual(at(jobs), [], 'a failure older than 48 h is not reported');
  jobs.prepare(`INSERT INTO jobs (kind, key, payload, state, run_after, created_at, updated_at) VALUES ('k', 'b', '{}', 'failed', ?, ?, ?)`).run(recent, recent, recent);
  assert.deepEqual(at(jobs), ['jobs-failed']);

  const cal = healthyDb();
  const b = lesson(cal, 30);
  cal.prepare('UPDATE bookings SET calendar_failed_at = ?, calendar_error = ? WHERE id = ?').run(recent, 'x', b);
  assert.deepEqual(at(cal), ['calendar-failed']);
  cal.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(b);
  assert.deepEqual(at(cal), [], 'a cancelled lesson does not count');

  const rem = healthyDb();
  const r = lesson(rem, 30);
  rem.prepare("INSERT INTO reminders (booking_id, kind, status, detail, at) VALUES (?, 'before-lesson', 'failed', 'x', ?)").run(r, recent);
  assert.deepEqual(at(rem), ['reminder-failed']);
});

test('problems come in the type order', () => {
  const db = freshDb();
  assert.deepEqual(opsProblems(db, { backupDir: join(tmpdir(), 'no-such-backups-dir-y'), mailer: null }, now), ['backup-stale', 'drive-broken', 'mail-missing']);
});

test('problems are mailed to the owners', async () => {
  const db = healthyDb();
  addTutor(db, 'tutor@example.com', 'tutor');
  db.prepare("UPDATE drive_connection SET status = 'broken'").run();
  const { sent, mailer } = recordingMailer();
  const r = await runOpsHealth({ db, mailer, backupDir: backupDir(), now: () => now });
  assert.deepEqual(r, { problems: ['drive-broken'], alerted: true });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
  assert.equal(sent[0].subject, 'מאה בקליק: בדיקת הבוקר מצאה בעיה');
  assert.ok(sent[0].text.includes(OPS_PROBLEM_TEXT['drive-broken']));
  assert.ok(sent[0].text.includes('פרטים: journalctl --user -u meabeclick-ops-health'));
});

test('the alert email lists every problem', () => {
  const m = opsAlertEmail('owner@example.com', ['backup-stale', 'jobs-failed']);
  assert.deepEqual(m.text.split('\n'), [OPS_PROBLEM_TEXT['backup-stale'], OPS_PROBLEM_TEXT['jobs-failed'], '', 'פרטים: journalctl --user -u meabeclick-ops-health']);
  assert.match(m.html, /<p dir="rtl">/);
});

test('an alert that cannot be sent answers 503', async () => {
  const db = healthyDb();
  db.prepare("UPDATE drive_connection SET status = 'broken'").run();
  const h = createCronHandlers({ db, mailer: throwingMailer, whatsapp: null, backupDir: backupDir(), cronKey: 'k', now: () => now });
  const res = await h.opsHealth(new Request('http://x/cron/ops-health', { method: 'POST', headers: { 'x-cron-key': 'k' } }));
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, problems: ['drive-broken'], alerted: false });
  const noMail = createCronHandlers({ db, mailer: null, whatsapp: null, backupDir: backupDir(), cronKey: 'k', now: () => now });
  assert.equal((await noMail.opsHealth(new Request('http://x', { method: 'POST', headers: { 'x-cron-key': 'k' } }))).status, 503);
});

test('a healthy run answers ok', async () => {
  const h = createCronHandlers({ db: healthyDb(), mailer: okMailer, whatsapp: null, backupDir: backupDir(), cronKey: 'k', now: () => now });
  const res = await h.opsHealth(new Request('http://x', { method: 'POST', headers: { 'x-cron-key': 'k' } }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, problems: [] });
});

test('every problem has Hebrew copy', () => {
  assert.deepEqual(Object.keys(OPS_PROBLEM_TEXT), CODES);
  for (const code of CODES) assert.ok(OPS_PROBLEM_TEXT[code].trim().length > 0, code);
  assert.equal(OPS_PROBLEM_TEXT['backup-stale'], 'הגיבוי הלילי לא רץ ב־26 השעות האחרונות.');
  assert.equal(OPS_PROBLEM_TEXT['drive-broken'], 'החיבור ל־Drive לא עובד. צריך לחבר אותו מחדש בעמוד Drive של המורה.');
  assert.equal(OPS_PROBLEM_TEXT['mail-missing'], 'שליחת המיילים לא מוגדרת בשרת.');
  assert.equal(OPS_PROBLEM_TEXT['jobs-failed'], 'פעולה ברקע נכשלה. אפשר לראות אותה ברשימת הבדיקה בלוח הבקרה.');
  assert.equal(OPS_PROBLEM_TEXT['calendar-failed'], 'שיעור לא נכתב ליומן. כדאי לבדוק את הגדרות היומן.');
  assert.equal(OPS_PROBLEM_TEXT['reminder-failed'], 'תזכורת לשיעור לא נשלחה למשפחה.');
});
