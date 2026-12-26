import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALENDAR_REMINDER_TEXT, callMeBot, sendCalendarReminders } from '../../../../frontend/lib/server/cron/remind-calendar.ts';
import { createCronHandlers } from '../../../../frontend/lib/server/cron/handlers.ts';
import { freshDb, now, recordingMailer, addTutor } from './cron-fixture.mjs';

test('the reminder asks for the events that open booking times', () => {
  assert.equal(CALENDAR_REMINDER_TEXT, 'תזכורת: הוסיפו ליומן אירועים בשם ״זמין להוראה״ או ״זמינה להוראה״ לשבוע הקרוב. משפחות יכולות לקבוע שיעור רק בזמנים האלה.');
});

test('WhatsApp is used when configured', async () => {
  const db = freshDb();
  const texts = [];
  const whatsapp = async (text) => { texts.push(text); return true; };
  const { sent, mailer } = recordingMailer();
  assert.deepEqual(await sendCalendarReminders({ db, mailer, whatsapp }), { channel: 'whatsapp', sent: 1 });
  assert.deepEqual(texts, [CALENDAR_REMINDER_TEXT]);
  assert.equal(sent.length, 0);
});

test('email goes to every active tutor otherwise', async () => {
  const db = freshDb();
  addTutor(db, 'owner@example.com', 'owner');
  addTutor(db, 'tutor@example.com', 'tutor');
  addTutor(db, 'gone@example.com', 'tutor', 0);
  const { sent, mailer } = recordingMailer();
  assert.deepEqual(await sendCalendarReminders({ db, mailer, whatsapp: null }), { channel: 'email', sent: 2 });
  assert.deepEqual(sent.map(m => m.to), ['owner@example.com', 'tutor@example.com']);
  assert.equal(sent[0].subject, 'תזכורת: שעות להוראה לשבוע הקרוב');
  assert.ok(sent[0].text.includes(CALENDAR_REMINDER_TEXT));
});

test('a failed WhatsApp send falls back to email', async () => {
  const db = freshDb();
  addTutor(db, 'tutor@example.com', 'tutor');
  const { sent, mailer } = recordingMailer();
  assert.deepEqual(await sendCalendarReminders({ db, mailer, whatsapp: async () => false }), { channel: 'email', sent: 1 });
  assert.equal(sent.length, 1);
});

test('nothing to send with gives 503', async () => {
  const db = freshDb();
  addTutor(db, 'tutor@example.com', 'tutor');
  const h = createCronHandlers({ db, mailer: null, whatsapp: null, backupDir: '/nonexistent', cronKey: 'k', now: () => now });
  const res = await h.remindCalendar(new Request('http://x/cron/remind-calendar', { method: 'POST', headers: { 'x-cron-key': 'k' } }));
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { channel: 'none', sent: 0 });
});

test('CallMeBot is off without both settings', () => {
  assert.equal(callMeBot({ CALLMEBOT_PHONE: '1' }), null);
  assert.equal(callMeBot({ CALLMEBOT_API_KEY: 'k' }), null);
  assert.equal(typeof callMeBot({ CALLMEBOT_PHONE: '1', CALLMEBOT_API_KEY: 'k' }), 'function');
});

test('CallMeBot sends the text with the phone and key, and a 2xx counts as sent', async () => {
  const calls = [];
  const fake = async (url, init) => { calls.push({ url: String(url), init }); return new Response('ok', { status: 200 }); };
  const send = callMeBot({ CALLMEBOT_PHONE: '972500000000', CALLMEBOT_API_KEY: 'secret' }, fake);
  assert.equal(await send('שלום'), true);
  const u = new URL(calls[0].url);
  assert.equal(u.origin + u.pathname, 'https://api.callmebot.com/whatsapp.php');
  assert.equal(u.searchParams.get('phone'), '972500000000');
  assert.equal(u.searchParams.get('text'), 'שלום');
  assert.equal(u.searchParams.get('apikey'), 'secret');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  const failing = callMeBot({ CALLMEBOT_PHONE: '1', CALLMEBOT_API_KEY: 'k' }, async () => new Response('no', { status: 500 }));
  assert.equal(await failing('x'), false);
  const throwing = callMeBot({ CALLMEBOT_PHONE: '1', CALLMEBOT_API_KEY: 'k' }, async () => { throw new Error('down'); });
  assert.equal(await throwing('x'), false);
});
