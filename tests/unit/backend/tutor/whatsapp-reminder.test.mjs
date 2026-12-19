// After the lesson: the "send on WhatsApp" link, the report reminder email, and the cron key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyMessage, sendToFamilyUrl, whatsappUrl } from '../../../../frontend/lib/server/reports/whatsapp.ts';
import { reminderCandidates, reportPromptEmail, sendReportPrompts } from '../../../../frontend/lib/server/reports/reminder.ts';
import { cronAuthorized } from '../../../../frontend/lib/server/cron.ts';
import { fileReport } from '../../../../frontend/lib/server/reports/file.ts';
import { redeemLink } from '../../../../frontend/lib/server/auth/links.ts';
import { hashToken } from '../../../../frontend/lib/server/auth/tokens.ts';
import { lessonWhen } from '../../../../frontend/lib/shared/dates.ts';
import { addBooking, count, DAY, HOUR, loopDb, now } from './loop-fixture.mjs';

const MIN = 60_000;
const site = 'https://site.example';
const tokenOf = url => decodeURIComponent(new URL(url).searchParams.get('text')).match(/\/signin\/link\?t=([A-Za-z0-9_-]{43})/)[1];

/** A lesson of `minutes` that ended `agoMs` before now. */
const ended = (s, agoMs, extra = {}) =>
  addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -agoMs - 90 * MIN, minutes: 90, ...extra });

test('the WhatsApp link goes to the family\'s phone with the message', () => {
  assert.equal(whatsappUrl('050-123-4567', 'שלום'), 'https://wa.me/972501234567?text=%D7%A9%D7%9C%D7%95%D7%9D');
  assert.equal(familyMessage({ tutorName: 'ניקול', studentFirstName: 'דנה', link: 'https://site.example/x' }),
    'שלום, כאן ניקול ממאה בקליק.\nסיימנו את השיעור עם דנה. סיכום השיעור והדף מהשיעור מחכים בדף האישי, ושם יופיע גם התרגול:\nhttps://site.example/x');
  const s = loopDb();
  const id = ended(s, HOUR, { phone: '050-123-4567' });
  const url = sendToFamilyUrl(s.db, id, site, now);
  assert.ok(url.startsWith('https://wa.me/972501234567?text='));
  const text = decodeURIComponent(new URL(url).searchParams.get('text'));
  assert.ok(text.startsWith('שלום, כאן Test Tutor ממאה בקליק.\n'));
  assert.ok(text.includes('סיימנו את השיעור עם Test.'));
  assert.ok(text.includes('https://site.example/signin/link?t='));
});

test('the WhatsApp link signs in for the browser session only', () => {
  const s = loopDb();
  const id = ended(s, HOUR);
  const token = tokenOf(sendToFamilyUrl(s.db, id, site, now));
  const payer = s.db.prepare('SELECT email FROM student_emails WHERE student_id = ?').get(s.studentId).email;
  assert.deepEqual(redeemLink(s.db, token, now), { email: payer, studentId: s.studentId });
  assert.equal(s.db.prepare('SELECT kind FROM sign_in_links WHERE token_hash = ?').get(hashToken(token)).kind, 'sent');
});

test('a removed contact email falls back to the payer', () => {
  const s = loopDb();
  const id = ended(s, HOUR, { contactEmail: 'gone@example.com' });
  const token = tokenOf(sendToFamilyUrl(s.db, id, site, now));
  const payer = s.db.prepare('SELECT email FROM student_emails WHERE student_id = ? AND is_payer = 1').get(s.studentId).email;
  assert.deepEqual(redeemLink(s.db, token, now), { email: payer, studentId: s.studentId });
});

test('with no email on the student the link goes to sign-in', () => {
  const s = loopDb();
  const id = ended(s, HOUR, { contactEmail: 'gone@example.com' });
  s.db.prepare('DELETE FROM student_emails WHERE student_id = ?').run(s.studentId);
  const text = decodeURIComponent(new URL(sendToFamilyUrl(s.db, id, site, now)).searchParams.get('text'));
  assert.ok(text.endsWith('\nhttps://site.example/signin'));
});

test('the reminder waits 30 minutes and gives up after 3 days', () => {
  const s = loopDb();
  ended(s, 10 * MIN);
  const twoHours = ended(s, 2 * HOUR);
  ended(s, 4 * DAY);
  ended(s, 3 * HOUR, { status: 'cancelled' });
  const c = reminderCandidates(s.db, now);
  assert.deepEqual(c.map(x => x.bookingId), [twoHours]);
  assert.deepEqual(c[0], {
    bookingId: twoHours, tutorEmail: 'tutor@example.com', tutorName: 'Test Tutor', studentName: 'Test Student',
    start: new Date(now.getTime() - 2 * HOUR - 90 * MIN).toISOString(),
  });
});

test('the reminder email reads as the plan says', () => {
  const start = '2026-12-19T08:00:00.000Z';
  const w = lessonWhen(start);
  const m = reportPromptEmail('tutor@example.com', { tutorName: 'Test <Tutor>', studentName: 'Test Student', start, link: 'https://site.example/tutor/report/7' });
  assert.equal(m.to, 'tutor@example.com');
  assert.equal(m.subject, `דיווח שיעור: Test Student, ${w.date} בשעה ${w.time}`);
  assert.equal(m.text, `שלום Test <Tutor>,\n\nהשיעור עם Test Student הסתיים (${w.date} בשעה ${w.time}), והדיווח עוד לא נשמר. אפשר למלא אותו כאן:\nhttps://site.example/tutor/report/7\n\nאם כבר דיווחת, אפשר להתעלם מהמייל.\n\nמאה בקליק`);
  assert.ok(m.html.includes('Test &lt;Tutor&gt;'));
  assert.ok(m.html.includes('<a href="https://site.example/tutor/report/7">'));
  assert.doesNotMatch(m.html, /<Tutor>/);
});

test('a reminder is sent once and only after it went out', async () => {
  const s = loopDb();
  const id = ended(s, 2 * HOUR);
  const sent = [];
  const broken = { send: async () => { throw new Error('smtp down'); } };
  const working = { send: async m => { sent.push(m); } };
  const run = mailer => sendReportPrompts({ db: s.db, mailer, siteUrl: site, now: () => now });
  assert.deepEqual(await run(broken), { considered: 1, emailed: 0, failed: 1 });
  assert.equal(count(s.db, 'report_prompts'), 0);
  assert.deepEqual(await run(null), { considered: 1, emailed: 0, failed: 1 });
  assert.equal(count(s.db, 'report_prompts'), 0);
  assert.deepEqual(await run(working), { considered: 1, emailed: 1, failed: 0 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'tutor@example.com');
  assert.ok(sent[0].subject.startsWith('דיווח שיעור: Test Student, '));
  assert.ok(sent[0].text.includes(`https://site.example/tutor/report/${id}\n`));
  assert.deepEqual(await run(working), { considered: 0, emailed: 0, failed: 0 });
});

test('a reported lesson is not chased', () => {
  const s = loopDb();
  const id = ended(s, 2 * HOUR);
  const r = fileReport({ db: s.db, master: s.master, now: () => now }, { tutor: s.tutor, bookingId: id, pdf: Buffer.from('%PDF-1.7'), note: '', marks: [] });
  assert.equal(r.kind, 'filed');
  assert.deepEqual(reminderCandidates(s.db, now), []);
});

test('the cron key is checked in constant time and never open', () => {
  assert.equal(cronAuthorized('k', 'k'), true);
  assert.equal(cronAuthorized('k', 'K'), false);
  assert.equal(cronAuthorized('k', ''), false);
  assert.equal(cronAuthorized('', ''), false);
  assert.equal(cronAuthorized(null, 'k'), false);
  assert.equal(cronAuthorized('k', undefined), false);
  assert.equal(cronAuthorized('k', null), false);
  assert.equal(cronAuthorized('kk', 'k'), false);
});
