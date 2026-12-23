// tests/unit/backend/booking/emails.test.mjs
//
// The three booking emails: to the family, to the tutor, and the one that
// asks a known email to confirm a held booking. Copy is exact; HTML escapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyBookedEmail, tutorBookedEmail, holdConfirmEmail } from '../../../../frontend/lib/server/booking/emails.ts';
import { lessonPlace } from '../../../../frontend/lib/shared/lesson-mode.ts';

const ROOM = 'https://meet.google.com/abc-defg-hij';
// 2026-12-21 10:00 UTC is 12:00 in Israel (UTC+2 in winter).
const facts = (over = {}) => ({
  studentName: 'דנה כהן', tutorName: 'ניקול', start: '2026-12-21T10:00:00.000Z', minutes: 90,
  place: lessonPlace('online', ROOM), topic: 'שברים', ...over,
});
const tutorFacts = (over = {}) => ({
  ...facts(), phone: '0501234567', contactEmail: 'family@example.com', note: '', grade: 'ח',
  inCalendar: true, files: [], ...over,
});

test('the family email names the lesson and the page link', () => {
  const m = familyBookedEmail('family@example.com', facts(), 'https://mea.example/s/1', 0);
  assert.equal(m.to, 'family@example.com');
  assert.ok(m.subject.startsWith('השיעור נקבע: '));
  assert.equal(m.subject, 'השיעור נקבע: יום שני, 21 בדצמבר בשעה 12:00');
  assert.equal(m.text, [
    'שלום,',
    '',
    'קבענו שיעור לדנה כהן עם ניקול, יום שני, 21 בדצמבר בשעה 12:00.',
    `כפול · 90 דקות · ₪215 · אונליין (Google Meet) — ${ROOM}`,
    '',
    'הדף האישי, עם סיכומי השיעורים והתרגול:',
    'https://mea.example/s/1',
    '',
    'מאה בקליק',
  ].join('\n'));
  assert.ok(m.text.includes('כפול · 90 דקות'));
  assert.ok(m.html.includes('https://mea.example/s/1'));
  assert.ok(!m.text.includes('מהקבצים'));
  const missing = familyBookedEmail('family@example.com', facts(), 'https://mea.example/s/1', 2);
  assert.ok(missing.text.includes('2 מהקבצים שצירפתם לא הגיעו אלינו. אפשר לשלוח אותם בוואטסאפ.\n\nמאה בקליק'));
  assert.ok(missing.html.includes('2 מהקבצים'));
});

test('a booking without a topic has no empty topic line', () => {
  const m = tutorBookedEmail('tutor@example.com', tutorFacts({ topic: '' }));
  assert.ok(!m.text.includes('נושא:'));
});

test('the tutor email flags a lesson missing from the calendar', () => {
  const ok = tutorBookedEmail('tutor@example.com', tutorFacts());
  assert.equal(ok.subject, 'שיעור חדש: דנה כהן, יום שני, 21 בדצמבר בשעה 12:00');
  const missing = tutorBookedEmail('tutor@example.com', tutorFacts({ inCalendar: false }));
  assert.ok(missing.subject.endsWith('(להוסיף ליומן!)'));
  assert.equal(missing.subject, 'שיעור חדש: דנה כהן, יום שני, 21 בדצמבר בשעה 12:00 (להוסיף ליומן!)');
  const lines = ok.text.split('\n');
  for (const line of ['תלמיד: דנה כהן', 'כיתה: ח', 'נושא: שברים', 'מתי: יום שני, 21 בדצמבר בשעה 12:00', 'אורך: כפול · 90 דקות · ₪215',
    `איפה: אונליין (Google Meet) — ${ROOM}`, 'טלפון: 0501234567', 'מייל: family@example.com', 'בקשה: —', 'קבצים: אין']) {
    assert.ok(lines.includes(line), line);
  }
  const files = tutorBookedEmail('tutor@example.com', tutorFacts({ note: 'מבחן ביום ראשון', files: ['a.pdf', 'b.jpg'] }));
  assert.ok(files.text.includes('בקשה: מבחן ביום ראשון'));
  assert.ok(files.text.includes('קבצים:\na.pdf\nb.jpg'));
});

test('the hold email carries the confirmation link and its expiry', () => {
  const m = holdConfirmEmail('family@example.com', facts(), 'https://mea.example/book/confirm/abc', '2026-12-20T18:30:00.000Z');
  assert.equal(m.subject, 'לאשר את השיעור ב־21 בדצמבר?');
  assert.equal(m.text, [
    'שלום,',
    '',
    'ביקשו לקבוע שיעור יום שני, 21 בדצמבר בשעה 12:00 עם המייל הזה, שכבר רשום אצלנו. כדי שנקבע אותו, אשרו כאן:',
    'https://mea.example/book/confirm/abc',
    '',
    'הקישור תקף עד יום ראשון, 20 בדצמבר בשעה 20:30. אם לא ביקשתם את השיעור, אפשר להתעלם מהמייל והשעה תתפנה.',
    '',
    'מאה בקליק',
  ].join('\n'));
  assert.ok(m.html.includes('href="https://mea.example/book/confirm/abc"'));
});

test('every email escapes its values in HTML', () => {
  const evil = '<b>x</b>';
  const fam = familyBookedEmail('family@example.com', facts({ studentName: evil }), 'https://mea.example/s/1?a=1&b=2', 0);
  const tut = tutorBookedEmail('tutor@example.com', tutorFacts({ note: evil, files: [evil] }));
  const hold = holdConfirmEmail('family@example.com', facts({ studentName: evil }), 'https://mea.example/c?a=1&b=2', '2026-12-20T18:30:00.000Z');
  for (const m of [fam, tut, hold]) {
    assert.ok(!m.html.includes('<b>x</b>'), m.subject);
  }
  assert.ok(fam.html.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(fam.html.includes('a=1&amp;b=2'));
  assert.ok(tut.html.includes('&lt;b&gt;'));
  assert.ok(hold.html.includes('a=1&amp;b=2'));
});

test('the tutor email names the files that did not arrive', () => {
  const m = tutorBookedEmail('tutor@example.com', { ...facts(), phone: '0501234567', contactEmail: 'family@example.com', note: '', grade: 'ח', inCalendar: true, files: ['a.pdf'], missing: ['b.jpg', 'c.pdf'] });
  assert.ok(m.text.includes('קבצים:\na.pdf'));
  assert.ok(m.text.includes('קבצים שלא הגיעו: b.jpg, c.pdf'));
  const none = tutorBookedEmail('tutor@example.com', { ...facts(), phone: '0501234567', contactEmail: 'family@example.com', note: '', grade: 'ח', inCalendar: true, files: [], missing: [] });
  assert.ok(!none.text.includes('שלא הגיעו'));
});

test('family dates read as words', () => {
  const m = familyBookedEmail('family@example.com', facts(), 'https://mea.example/x', 0);
  assert.doesNotMatch(m.subject + m.text, /\d{4}-\d\d-\d\d/);
});
