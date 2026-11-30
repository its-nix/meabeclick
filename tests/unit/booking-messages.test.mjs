/**
 * The messages that go out when a booking is cancelled, moved, or booked as a
 * weekly series. Builders are pure; the send helper is exercised against a
 * stubbed nodemailer (same hook as lesson-mode-emails.test.mjs).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

globalThis.__sentMail = [];
globalThis.__failNext = false;

register(
  `data:text/javascript,${encodeURIComponent(`
    export async function resolve(specifier, context, nextResolve) {
      if (specifier === 'nodemailer') {
        return { url: 'data:text/javascript,' + encodeURIComponent(\`
          export default {
            createTransport() {
              return {
                sendMail(msg) {
                  if (globalThis.__failNext && msg.to === 'bad@example.com') return Promise.reject(Object.assign(new Error('550 mailbox unavailable: bad@example.com'), { responseCode: 550 }));
                  globalThis.__sentMail.push(msg);
                  return Promise.resolve({ messageId: 'test' });
                },
              };
            },
          };
        \`), shortCircuit: true, format: 'module' };
      }
      return nextResolve(specifier, context);
    }
  `)}`,
  import.meta.url,
);

process.env.GMAIL_USER = 'tutor@example.com';
process.env.GMAIL_APP_PASSWORD = 'test-password';
process.env.BOOKING_EMAIL_TO = 'office@example.com';

const { bookingCancelledEmails, bookingMovedEmails, seriesBookedEmail, sendBookingMessages } =
  await import('../../src/lib/server/booking-messages.ts');
const { lessonPlace } = await import('../../src/lib/lesson-mode.ts');
const { OFFICE_ADDRESS } = await import('../../src/lib/contact.ts');

const ROOM = 'https://meet.google.com/abc-defg-hij';
// 2026-10-01 10:00Z is 13:00 in Jerusalem (summer time); 2026-12-03 10:00Z is 12:00 (winter).
const SUMMER = '2026-10-01T10:00:00.000Z';
const WINTER = '2026-12-03T10:00:00.000Z';
const nicole = { name: 'ניקול', email: 'nicole@example.com' };
const lior = { name: 'ליאור', email: 'lior@example.com' };
const family = { email: 'parent@example.com' };
const student = { name: 'דנה' };
const online = lessonPlace('online', ROOM);

beforeEach(() => { globalThis.__sentMail.length = 0; globalThis.__failNext = false; });

test('cancelled: family and tutor each get a message with the lesson time in Jerusalem', () => {
  const msgs = bookingCancelledEmails({
    booking: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה', place: online },
    student, tutor: nicole, family,
  });
  assert.deepEqual(msgs.map(m => [m.audience, m.to]), [['family', 'parent@example.com'], ['tutor', 'nicole@example.com']]);
  for (const m of msgs) {
    assert.ok(m.subject.includes('בוטל'), m.subject);
    assert.ok(m.subject.includes('דנה'));
    assert.ok(m.text.includes('13:00'), `Jerusalem time (UTC+3) expected in: ${m.text}`);
    assert.ok(!m.text.includes('10:00'));
    assert.ok(m.text.includes('מתמטיקה'));
    assert.ok(m.html.includes('direction:rtl'));
  }
});

test('cancelled: winter time is UTC+2', () => {
  const [m] = bookingCancelledEmails({
    booking: { start: WINTER, durationMin: 60, subject: 'מתמטיקה' }, student, tutor: nicole, family,
  });
  assert.ok(m.text.includes('12:00'));
});

test('cancelled: no family address means only the tutor is told; no tutor address falls back to the office mailbox', () => {
  const msgs = bookingCancelledEmails({
    booking: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה' },
    student, tutor: { name: 'ניקול' }, family: { email: null },
  });
  assert.deepEqual(msgs.map(m => [m.audience, m.to]), [['tutor', 'office@example.com']]);
});

test('moved, same tutor: old and new times both appear, one message per recipient', () => {
  const msgs = bookingMovedEmails({
    before: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה', place: online, tutor: nicole },
    after: { start: WINTER, durationMin: 60, subject: 'מתמטיקה', place: online, tutor: nicole },
    student, family,
  });
  assert.deepEqual(msgs.map(m => m.to), ['parent@example.com', 'nicole@example.com']);
  for (const m of msgs) {
    assert.ok(m.subject.includes('הועבר'));
    assert.ok(m.text.includes('13:00'), 'the old time');
    assert.ok(m.text.includes('12:00'), 'the new time');
    assert.ok(m.text.includes(ROOM), 'the room is where the lesson now is');
  }
});

test('moved, tutor changed: family, old tutor and new tutor each get their own message', () => {
  const msgs = bookingMovedEmails({
    before: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה', tutor: nicole },
    after: { start: WINTER, durationMin: 60, subject: 'מתמטיקה', tutor: lior },
    student, family,
  });
  assert.deepEqual(
    msgs.map(m => [m.audience, m.to]),
    [['family', 'parent@example.com'], ['tutor', 'nicole@example.com'], ['tutor', 'lior@example.com']],
  );
  const [fam, oldTutor, newTutor] = msgs;
  assert.ok(fam.text.includes('ליאור'), 'the family learns who teaches now');
  assert.ok(oldTutor.text.includes('ניקול') && oldTutor.text.includes('13:00'));
  assert.ok(!oldTutor.text.includes('12:00'), 'the old tutor is not given a lesson that is no longer theirs');
  assert.ok(newTutor.text.includes('12:00'));
  assert.ok(newTutor.text.includes('ניקול'), 'the new tutor sees who had it before');
});

test('moved, tutor changed but both go to one mailbox: sent once', () => {
  const msgs = bookingMovedEmails({
    before: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה', tutor: { name: 'ניקול' } },
    after: { start: WINTER, durationMin: 60, subject: 'מתמטיקה', tutor: { name: 'ליאור' } },
    student, family,
  });
  assert.deepEqual(msgs.map(m => m.to), ['parent@example.com', 'office@example.com']);
});

test('moved between two tutors who share a name and mailbox: the change is still announced', () => {
  const msgs = bookingMovedEmails({
    before: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה', tutor: { id: 1, name: 'ניקול' } },
    after: { start: WINTER, durationMin: 60, subject: 'מתמטיקה', tutor: { id: 2, name: 'ניקול' } },
    student, family,
  });
  assert.deepEqual(msgs.map(m => [m.audience, m.to]), [['family', 'parent@example.com'], ['tutor', 'office@example.com']]);
  assert.ok(msgs[1].subject.includes('הועבר אליך'), 'the incoming tutor is told the lesson is now theirs');
});

test('series: one family message lists every weekly occurrence, with the room', () => {
  const m = seriesBookedEmail({
    student, family, tutor: nicole, subject: 'מתמטיקה', durationMin: 60, place: online,
    occurrences: [{ start: SUMMER }, { start: '2026-10-08T10:00:00.000Z' }, { start: '2026-10-15T10:00:00.000Z' }],
  });
  assert.equal(m.to, 'parent@example.com');
  assert.equal(m.audience, 'family');
  assert.ok(m.subject.includes('3'));
  const lines = m.text.split('\n').filter(l => /^\d+\. /.test(l));
  assert.equal(lines.length, 3);
  assert.ok(lines.every(l => l.includes('13:00')));
  assert.ok(lines[0].includes('1 באוקטובר') && lines[1].includes('8 באוקטובר') && lines[2].includes('15 באוקטובר'));
  assert.ok(m.text.includes(ROOM));
  assert.ok(m.html.includes(`href="${ROOM}"`));
});

test('series crossing the clock change keeps each lesson at the same Jerusalem wall time', () => {
  // The family wanted Sundays 16:00. Summer time ends 2026-10-25.
  const m = seriesBookedEmail({
    student, family, tutor: nicole, subject: 'מתמטיקה', durationMin: 60,
    occurrences: [{ start: '2026-10-18T13:00:00.000Z' }, { start: '2026-10-25T14:00:00.000Z' }],
  });
  const lines = m.text.split('\n').filter(l => /^\d+\. /.test(l));
  assert.ok(lines.every(l => l.includes('16:00')), lines.join('\n'));
});

test('series in person: the office address, no room', () => {
  const m = seriesBookedEmail({
    student, family, tutor: nicole, subject: 'מתמטיקה', durationMin: 60,
    place: lessonPlace('in_person', ROOM), occurrences: [{ start: SUMMER }],
  });
  assert.ok(m.text.includes(OFFICE_ADDRESS));
  assert.ok(!m.text.includes(ROOM));
});

test('series with no family address builds nothing', () => {
  assert.equal(seriesBookedEmail({
    student, family: { email: null }, tutor: nicole, subject: 'מתמטיקה', durationMin: 60, occurrences: [{ start: SUMMER }],
  }), null);
});

test('names with markup are escaped in the html', () => {
  const [m] = bookingCancelledEmails({
    booking: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה' }, student: { name: '<b>x</b>' }, tutor: nicole, family,
  });
  assert.ok(!m.html.includes('<b>x</b>'));
});

test('send: every message goes out, from the site mailbox', async () => {
  const msgs = bookingCancelledEmails({
    booking: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה' }, student, tutor: nicole, family,
  });
  const r = await sendBookingMessages(msgs);
  assert.deepEqual(r, { sent: 2, failed: 0 });
  assert.deepEqual(globalThis.__sentMail.map(m => m.to), ['parent@example.com', 'nicole@example.com']);
  assert.equal(globalThis.__sentMail[0].from, 'tutor@example.com');
});

test('send: one failing recipient is logged and does not stop or throw into the caller', async () => {
  globalThis.__failNext = true;
  const msgs = bookingCancelledEmails({
    booking: { start: SUMMER, durationMin: 60, subject: 'מתמטיקה' }, student, tutor: nicole, family: { email: 'bad@example.com' },
  });
  const orig = console.error; const logged = [];
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const r = await sendBookingMessages(msgs);
    assert.deepEqual(r, { sent: 1, failed: 1 });
  } finally { console.error = orig; }
  assert.ok(logged.some(l => l.includes('550')), 'the failure code is logged');
  assert.ok(!logged.some(l => l.includes('bad@example.com')), 'no recipient address reaches the log');
  assert.deepEqual(globalThis.__sentMail.map(m => m.to), ['nicole@example.com']);
});

test('send: nothing to send is fine', async () => {
  assert.deepEqual(await sendBookingMessages([]), { sent: 0, failed: 0 });
});

test('sendMessage forwards only the declared fields and uses the configured sender', async () => {
  const { sendMessage } = await import('../../src/lib/server/email.ts');
  const content = { to: family.email, subject: 'Booking', text: 'Confirmed', html: '<p>Confirmed</p>' };
  await sendMessage({ ...content, from: 'other@example.test', bcc: 'copy@example.test' });
  assert.deepEqual(globalThis.__sentMail, [{ ...content, from: process.env.GMAIL_USER }]);
});
