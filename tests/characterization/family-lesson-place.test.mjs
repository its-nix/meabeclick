// tests/characterization/family-lesson-place.test.mjs
//
// Joining instructions on the family boards. /api/portal/<code> and the
// family overview carry `place` — lessonPlace(mode, teacher's room) — beside
// the date and time they always sent, so the next-lesson card can show a
// "join" button (online, only when a room exists) or the office (in person).
// A child's own payload gets the same place and still no payment data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, familySession, redeemFamilyLink } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

const FIRST = bookableSlot({ day: 1, hour: 10, minutes: 45 });
const SECOND = bookableSlot({ day: 2, hour: 10, minutes: 45 });
/** Israel calendar date (YYYY-MM-DD) of an ISO instant. */
const israelDay = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(iso));
import { OFFICE_ADDRESS, OFFICE_NAV_LINK } from '../../src/lib/contact.ts';

const ROOM = 'https://meet.google.com/aaa-bbbb-ccc';
const JSON_HEADERS = { 'Content-Type': 'application/json' };

const book = (baseUrl, over, cookie = null) => fetch(`${baseUrl}/api/book`, {
  method: 'POST',
  headers: { ...JSON_HEADERS, ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify({
    name: 'נוגה ישראלי', subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567',
    email: 'place@example.test', durationMin: 45,
    ...FIRST, ...over,
  }),
}).then(r => r.json());

const portal = (baseUrl, code, cookie, kind = 'parent') =>
  fetch(`${baseUrl}/api/portal/${code}?kind=${kind}`, { headers: { Cookie: cookie } }).then(r => r.json());

test('the next lesson carries its place: the room online, the office in person', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare('UPDATE teachers SET meet_url = ? WHERE id = 1').run(ROOM);
    const online = await book(baseUrl, { mode: 'online' });
    const cookie = await familySession(online.portal.link);
    const onlineData = await portal(baseUrl, online.portal.code, cookie);
    assert.equal(onlineData.nextLesson.date, israelDay(FIRST.start), 'the date and time are still there');
    assert.equal(onlineData.nextLesson.time, '10:00');
    assert.deepEqual(onlineData.nextLesson.place, {
      mode: 'online', label: 'אונליין (Google Meet)', where: ROOM, href: ROOM,
    });

    const office = await book(baseUrl, {
      name: 'דן ישראלי', mode: 'in_person',
      ...SECOND,
    }, cookie);
    const officeData = await portal(baseUrl, office.portal.code, cookie);
    assert.deepEqual(officeData.nextLesson.place, {
      mode: 'in_person', label: 'פנים מול פנים', where: OFFICE_ADDRESS, href: OFFICE_NAV_LINK,
    });
  } finally { db.close(); await stop(); }
});

test('an online lesson whose tutor has no room never invents a link', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare('UPDATE teachers SET meet_url = NULL').run();
    const booked = await book(baseUrl, { mode: 'online' });
    const cookie = await familySession(booked.portal.link);
    const { nextLesson } = await portal(baseUrl, booked.portal.code, cookie);
    assert.equal(nextLesson.place.mode, 'online');
    assert.equal(nextLesson.place.href, null);
    assert.equal(nextLesson.place.where, null);

    // And the overview a parent of two lands on says the same thing.
    await book(baseUrl, {
      name: 'דן ישראלי', mode: 'in_person',
      ...SECOND,
    }, cookie);
    const headers = { Cookie: cookie };
    const summary = await fetch(`${baseUrl}/api/frontend/parent`, { headers });
    assert.equal(summary.status, 200);
    const { overview } = await summary.json();
    const lessons = overview.children.map(child => child.nextLesson);
    assert.deepEqual(lessons.find(lesson => lesson?.date === israelDay(FIRST.start))?.place, nextLesson.place);
    assert.equal(lessons.find(lesson => lesson?.date === israelDay(SECOND.start))?.place.mode, 'in_person');
    const page = await fetch(`${baseUrl}/app/parent`, { headers });
    assert.equal(page.status, 200);
    const rendered = (await page.text()).replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    assert.doesNotMatch(rendered, /href="https:\/\/meet\.google\.com/);
    assert.ok(rendered.includes(OFFICE_ADDRESS));
  } finally { db.close(); await stop(); }
});

test("a child's own payload carries the place and no payment data", async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare('UPDATE teachers SET meet_url = ? WHERE id = 1').run(ROOM);
    const booked = await book(baseUrl, { mode: 'online' });
    const parent = await familySession(booked.portal.link);
    const share = await (await fetch(`${baseUrl}/api/student-link`, {
      method: 'POST', headers: { ...JSON_HEADERS, Cookie: parent }, body: JSON.stringify({ code: booked.portal.code }),
    })).json();
    const redeemed = await redeemFamilyLink(share.link, parent);
    const child = redeemed.headers.getSetCookie().find(c => c.startsWith('maab_family=')).split(';')[0];

    const data = await portal(baseUrl, booked.portal.code, child, 'student');
    assert.equal(data.nextLesson.place.href, ROOM, 'the child can join their own lesson');
    for (const key of ['balance', 'charges']) assert.ok(!(key in data), `a child payload must not carry ${key}`);
    assert.doesNotMatch(JSON.stringify(data.nextLesson), /agorot|amount|paid|owed/i);
  } finally { db.close(); await stop(); }
});
