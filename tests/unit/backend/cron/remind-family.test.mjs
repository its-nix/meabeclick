import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyReminderCandidates, familyReminderEmail, sendFamilyReminders, NEAR_MS, FAR_MS } from '../../../../frontend/lib/server/cron/remind-family.ts';
import { freshDb, lesson, now, recordingMailer, throwingMailer } from './cron-fixture.mjs';

test('the window is 2 to 24 hours', () => {
  assert.equal(NEAR_MS, 2 * 3_600_000);
  assert.equal(FAR_MS, 24 * 3_600_000);
});

test('only lessons 2 to 24 hours ahead are reminded', () => {
  const db = freshDb();
  lesson(db, 1);
  const in3 = lesson(db, 3);
  const in23 = lesson(db, 23);
  lesson(db, 25);
  const cancelled = lesson(db, 4);
  db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(cancelled);
  assert.deepEqual(familyReminderCandidates(db, now), [in3, in23]);
});

test('a lesson is reminded once, even by two runs at once', async () => {
  const db = freshDb();
  const id = lesson(db, 5);
  const { sent, mailer } = recordingMailer();
  const deps = { db, mailer, now: () => now };
  const [a, b] = await Promise.all([sendFamilyReminders(deps), sendFamilyReminders(deps)]);
  assert.equal(sent.length, 1);
  assert.equal(a.sent + b.sent, 1);
  const rows = db.prepare('SELECT booking_id, kind, status FROM reminders').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ booking_id: id, kind: 'before-lesson', status: 'sent' }]);
  assert.equal(sent[0].to, 'family@example.com');
  assert.deepEqual(await sendFamilyReminders(deps), { considered: 0, sent: 0, failed: 0 });
});

test('a failed send is recorded without the address', async () => {
  const db = freshDb();
  lesson(db, 5);
  const r = await sendFamilyReminders({ db, mailer: throwingMailer, now: () => now });
  assert.deepEqual(r, { considered: 1, sent: 0, failed: 1 });
  const row = db.prepare('SELECT status, detail FROM reminders').get();
  assert.equal(row.status, 'failed');
  assert.ok(row.detail.length > 0 && row.detail.length <= 200);
  assert.ok(!row.detail.includes('@'), row.detail);
});

test('with no mailer every claimed lesson is failed', async () => {
  const db = freshDb();
  lesson(db, 5);
  const r = await sendFamilyReminders({ db, mailer: null, now: () => now });
  assert.deepEqual(r, { considered: 1, sent: 0, failed: 1 });
  assert.deepEqual({ ...db.prepare('SELECT status, detail FROM reminders').get() }, { status: 'failed', detail: 'no mailer' });
});

test('the reminder names the lesson and the way to change it', () => {
  const m = familyReminderEmail('family@example.com', {
    studentName: 'Dana <b>Testname</b>', tutorName: 'Test Tutor', start: '2026-12-20T14:00:00.000Z', minutes: 90,
    place: { mode: 'online', label: 'אונליין (Google Meet)', where: 'https://meet.google.com/abc-defg-hij', href: 'https://meet.google.com/abc-defg-hij' }, topic: '',
  }, '972500000000');
  assert.equal(m.to, 'family@example.com');
  assert.equal(m.subject, 'תזכורת לשיעור הקרוב');
  const lines = m.text.split('\n');
  assert.equal(lines[0], 'תזכורת לשיעור הקרוב');
  assert.equal(lines[1], '');
  assert.equal(lines[2], 'שם: Dana <b>Testname</b>');
  assert.match(lines[3], /^מתי: יום ראשון, 20 בדצמבר בשעה 16:00$/);
  assert.equal(lines[4], 'אורך: 90 דקות');
  assert.doesNotMatch(m.text + m.html, /\p{Extended_Pictographic}/u);
  assert.ok(m.text.includes('אונליין (Google Meet) — https://meet.google.com/abc-defg-hij'));
  assert.ok(m.text.includes('צריך לשנות או לבטל? כתבו למורה בוואטסאפ:\nhttps://wa.me/972500000000'));
  assert.ok(m.text.includes('https://wa.me/'));
  assert.ok(m.html.includes('&lt;b&gt;'));
  assert.ok(!m.html.includes('<b>'));
  assert.match(m.html, /<p dir="rtl">/);
});
