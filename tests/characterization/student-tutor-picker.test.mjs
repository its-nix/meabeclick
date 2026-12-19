// tests/characterization/student-tutor-picker.test.mjs
//
// The student card's tutor picker says which tutors cannot take bookings
// yet, and never shows a deactivated tutor's student as someone else's.
// Found in the per-tutor booking review, 2026-10-18.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, login } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

const markup = html => html.replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>|<!--[^]*?-->/g, '');
const profile = process.env.MEABECLICK_TEST_RUNTIME === 'next' ? '?tab=profile' : '';
const book = (baseUrl) => fetch(`${baseUrl}/api/book`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'דנה', subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567',
    email: 'dana@example.com', durationMin: 90, ...bookableSlot({ day: 1, hour: 10, minutes: 90 }) }),
});
function run(dbPath, sql, ...params) {
  const db = new DatabaseSync(dbPath);
  try { db.prepare(sql).run(...params); } finally { db.close(); }
}
const pickerOf = (page) => page.match(/<select\b[^>]*id="(?:pf-tutor|enrollment-tutor)-[^"]+"[\s\S]*?<\/select>/)?.[0] ?? '';

test('a tutor who cannot take bookings yet is labelled in the picker', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const booked = await (await book(baseUrl)).json();
    const picker = pickerOf(markup(await (await fetch(`${baseUrl}/app/students/${booked.portal.code}${profile}`, { headers: { cookie: await login(baseUrl) } })).text()));
    assert.match(picker, process.env.MEABECLICK_TEST_RUNTIME === 'next' ? /ליאור \(עוד אי אפשר לקבוע שיעורים\)/ : /ליאור \(עוד לא מקבל\/ת הזמנות\)/);
    assert.doesNotMatch(picker, /ניקול \(/, 'Nikol takes bookings: her name alone');
  } finally { await stop(); }
});

test("a student whose tutor was deactivated shows that, not another tutor's name", async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const booked = await (await book(baseUrl)).json();
    run(dbPath, `INSERT INTO teachers (name, phone, active) VALUES ('לשעבר', NULL, 0)`);
    run(dbPath, `UPDATE enrollments SET teacher_id = (SELECT id FROM teachers WHERE name = 'לשעבר')`);
    const picker = pickerOf(markup(await (await fetch(`${baseUrl}/app/students/${booked.portal.code}${profile}`, { headers: { cookie: await login(baseUrl) } })).text()));
    assert.match(picker, /<option\b(?=[^>]*\bvalue="")(?=[^>]*\bselected(?:=""|\s|>))[^>]*>— מורה שכבר לא פעיל\/ה —<\/option>/);
    assert.doesNotMatch(picker, /<option\b(?=[^>]*\bvalue="\d+")(?=[^>]*\bselected(?:=""|\s|>))[^>]*>/,
      'no active tutor is shown as theirs');
  } finally { await stop(); }
});
