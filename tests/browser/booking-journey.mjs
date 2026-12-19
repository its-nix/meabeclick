// Synthetic single-lesson booking journey through the real /booking UI, desktop and
// phone: duration, slot, tutor preview, intake, submit. Then a
// returning family (retained and cleared intake) and a known email that is
// not signed in (held, not booked). Only the availability feed is stubbed;
// preview, booking and the database are the real server. Questionnaire checks
// use the harness’s unavailable engine and its deterministic fallback. Build first.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, familySession } from '../characterization/harness.mjs';
import { startNextBrowserFrontend } from './next-browser-frontend.mjs';
import { bookableSlot } from '../booking-slot.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright-core');
const evidenceDir = process.env.EVIDENCE_DIR ?? join(tmpdir(), 'meabeclick-booking-journey');
await mkdir(evidenceDir, { recursive: true });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const DESKTOP_FAMILY = 'booking.desktop@example.com';
const PHONE_FAMILY = 'booking.phone@example.com';
const LEARNER = 'נועה בדיקה';
// The desktop booking's hour, inside the booking window (the other bookings pick their own).
const DESKTOP_WHEN = bookableSlot({ day: 1, hour: 10, minutes: 90 }).start;

const slot = iso => {
  const start = new Date(iso);
  const end = new Date(start.getTime() + 90 * 60_000);
  const timeLabel = start.toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return { dateLabel: `יום לבדיקה, ${iso.slice(0, 10)}`, timeLabel, start: start.toISOString(), end: end.toISOString() };
};

const server = await startServer({ fakeGoogle: true, fakeMail: true });
const nextMode = process.env.NEXT_BOOKING;
let nextServer;

function isNextBookingPath(pathname) {
  return pathname === '/booking' || pathname === '/confirm-booking'
    || /^\/booking\/questions\/\d+$/.test(pathname);
}
let browser;
const errors = [];
let offered = [];
const dbRead = () => new DatabaseSync(server.dbPath, { readOnly: true, timeout: 2000 });
const familyRows = (db, sql, email) => db.prepare(sql).all(email);

async function newPage(context) {
  await context.route('**/*', route => new URL(route.request().url()).origin === server.baseUrl ? route.continue() : route.abort());
  if (nextServer) await context.route('**/*', route => nextServer.handle(route, isNextBookingPath));
  await context.route('**/api/availability?*', route => route.fulfill({ json: {
    calendarConnected: true, calendarFailures: 0, slots: offered,
  } }));
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  return page;
}

async function chooseLesson(page, when) {
  offered = [slot(when)];
  await page.goto(`${server.baseUrl}/booking`);
  await page.locator('.dur-card', { hasText: '90 דקות' }).click();
  await page.getByRole('button', { name: /^המשך עם/ }).click();
  await page.locator('.slot', { hasText: offered[0].timeLabel }).first().click();
  await page.getByRole('dialog').waitFor();
}

async function guestDetails(page, { name, email }) {
  const dialog = page.getByRole('dialog');
  await dialog.locator('.who-card', { hasText: 'הילד/ה שלי' }).click();
  await dialog.locator('#inp-name').fill(name);
  await dialog.locator('#inp-level').selectOption('כיתה י');
  await dialog.locator('.who-card', { hasText: 'אונליין' }).click();
  // Replay the reviewed slow-frame regression from the original closure stack.
  await dialog.locator('.sheet-foot .btn-primary').evaluate(button => {
    button.addEventListener('click', () => {
      const original = window.requestAnimationFrame, pending = [];
      window.requestAnimationFrame = callback => { pending.push(callback); return 0; };
      window.releaseContactFocus = () => {
        window.requestAnimationFrame = original;
        for (const callback of pending) callback(performance.now());
      };
    }, { once: true, capture: true });
  });
  await dialog.locator('.sheet-foot .btn-primary').click();
  await dialog.locator('#inp-email').fill(email);
  await dialog.locator('#inp-phone').focus();
  await page.evaluate(() => window.releaseContactFocus());
  assert.equal(await dialog.locator('#inp-phone').evaluate(input => document.activeElement === input), true,
    'deferred pane focus must not steal the phone field');
  await page.keyboard.type('0501234567');
  assert.equal(await dialog.locator('#inp-phone').inputValue(), '0501234567');
  assert.equal(await dialog.locator('#inp-email').inputValue(), email);
  await dialog.locator('#intake-school-topics').fill('משוואות ריבועיות');
  await dialog.locator('#intake-goals').fill('הכנה למבחן');
  return dialog;
}

async function assignmentText(dialog) {
  await dialog.locator('.sheet-assignment b').waitFor();
  return (await dialog.locator('.sheet-assignment b').textContent()).trim();
}

async function submit(page, dialog) {
  const response = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/book');
  await dialog.locator('.sheet-foot .btn-primary').click();
  const result = await response;
  assert.equal(result.status(), 200, `booking failed: ${await result.text()}`);
  await page.locator('#confirmation-title').waitFor();
}

function assertDocumentFits(page, width) {
  return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    .then(fits => assert.ok(fits, `booking overflow at ${width}`));
}

async function guestLesson(browserContext, { viewport, label, email, when }) {
  const page = await newPage(browserContext);
  await page.setViewportSize(viewport);
  await chooseLesson(page, when);
  const dialog = await guestDetails(page, { name: LEARNER, email });
  await dialog.locator('.sheet-foot .btn-primary').waitFor();
  await assertDocumentFits(page, viewport.width);
  const tutor = await assignmentText(dialog);
  assert.ok(tutor.length > 0, 'a tutor is previewed before submit');
  await page.screenshot({ path: join(evidenceDir, `${label}-review.png`) });
  assert.match(await dialog.locator('.sheet-foot .btn-primary').textContent(), nextMode ? /קביעת השיעור · ₪215/ : /אישור הזמנה · ₪215/);
  await submit(page, dialog);
  assert.equal(await page.locator('#confirmation-title').textContent(), 'השיעור נקבע!');
  await page.getByRole('heading', { name: 'דקה להכנת השיעור שלכם' }).waitFor();
  await page.getByRole('button', { name: 'המשך לשאלות קצרות', exact: true }).click();
  const questions = page.locator('textarea[id^="diagnostic-"]');
  await questions.nth(1).waitFor();
  assert.equal(await questions.count(), 2);
  await questions.nth(0).fill('לא בטוח/ה לגבי הצעד הבא');
  await questions.nth(1).fill('להבין את דרך הפתרון');
  await page.getByRole('button', { name: 'שמירת התשובות', exact: true }).click();
  await page.getByText('התשובות נשמרו לשיעור הזה. תודה!', { exact: true }).waitFor();
  await assertDocumentFits(page, viewport.width);
  const summary = await page.locator('.bk-summary').textContent();
  assert.match(summary, /₪215/);
  await page.screenshot({ path: join(evidenceDir, `${label}-success.png`) });
  return { page, tutor };
}

async function returningLesson(browserContext, { when, edit }) {
  const page = await newPage(browserContext);
  await chooseLesson(page, when);
  const dialog = page.getByRole('dialog');
  await dialog.locator('.pick-card', { hasText: LEARNER }).click();
  await dialog.locator('.who-card', { hasText: 'אונליין' }).click();
  const bookings = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/book') bookings.push(request);
  });
  await dialog.locator('.sheet-foot .btn-primary').click();
  const tutor = await assignmentText(dialog);
  assert.equal(bookings.length, 0, 'continuing to the review pane never submits the booking');
  assert.equal(await dialog.locator('.sheet-assignment span').textContent(), nextMode ? 'ממשיכים עם' : 'המורה הקבוע/ה שלכם');
  const intake = dialog.locator('.intake-fieldset');
  assert.match(await intake.locator('.recap-text').textContent(), /משוואות ריבועיות/);
  if (edit) {
    await intake.locator('.linkish').click();
    await dialog.locator('#intake-school-topics').fill('');
    await dialog.locator('#intake-goals').fill('שיפור הציון');
  }
  await submit(page, dialog);
  return { page, tutor };
}

try {
  if (nextMode) nextServer = await startNextBrowserFrontend(server.baseUrl);
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, headless: true, args: ['--no-sandbox'] });
  const desktop = await browser.newContext({ viewport: DESKTOP, reducedMotion: 'reduce' });
  const phone = await browser.newContext({ viewport: PHONE, reducedMotion: 'reduce', isMobile: true, hasTouch: true });

  const planPage = await newPage(phone);
  await planPage.setViewportSize({ width: 320, height: 568 });
  await planPage.goto(`${server.baseUrl}/booking`);
  assert.equal(await planPage.getByLabel('תדירות השיעורים').count(), 0);
  await planPage.evaluate(() => document.fonts.ready);
  for (const minutes of [45, 90, 135]) {
    await planPage.getByRole('radio', { name: new RegExp(`\\b${minutes} דקות`) }).click();
    const fits = await planPage.evaluate(() => document.scrollingElement.scrollHeight === innerHeight);
    assert.ok(fits, `the ${minutes}-minute lesson fits at 320×568 without scrolling`);
  }
  await planPage.evaluate(() => {
    sessionStorage.setItem('maab-booking-google-draft', JSON.stringify({ at: Date.now(), plan: 90, weeks: 3 }));
  });
  await planPage.goto(`${server.baseUrl}/booking?resume=1`);
  await planPage.waitForURL(`${server.baseUrl}/booking`);
  assert.equal(await planPage.getByRole('radio').count(), 3, 'old series drafts return to lesson selection');
  await planPage.close();

  const desktopRun = await guestLesson(desktop, {
    viewport: DESKTOP, label: 'desktop-guest', email: DESKTOP_FAMILY, when: DESKTOP_WHEN,
  });
  const phoneRun = await guestLesson(phone, {
    viewport: PHONE, label: 'phone-guest', email: PHONE_FAMILY, when: bookableSlot({ day: 1, hour: 14, minutes: 90 }).start,
  });

  let db = dbRead();
  const desktopBookings = familyRows(db, `SELECT b.id, b.start, b.series_id, b.teacher_id FROM bookings_v2 b
    JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id WHERE a.email = ? ORDER BY b.start`, DESKTOP_FAMILY);
  assert.deepEqual(desktopBookings.map(r => r.start), [
    DESKTOP_WHEN,
  ]);
  assert.equal(desktopBookings[0].series_id, null);
  const phoneBookings = familyRows(db, `SELECT b.id, b.start, b.series_id FROM bookings_v2 b
    JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id WHERE a.email = ? ORDER BY b.start`, PHONE_FAMILY);
  assert.equal(phoneBookings.length, 1);
  for (const booking of [desktopBookings[0], phoneBookings[0]]) {
    const saved = db.prepare('SELECT answers_json FROM booking_questionnaires WHERE booking_id=?').get(booking.id);
    assert.deepEqual(JSON.parse(saved.answers_json), { q1: 'לא בטוח/ה לגבי הצעד הבא', q2: 'להבין את דרך הפתרון' });
  }
  const payments = familyRows(db, `SELECT p.booking_id, p.amount_agorot, p.status FROM payments p
    JOIN bookings_v2 b ON b.id = p.booking_id JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id
    WHERE a.email = ? ORDER BY p.booking_id`, DESKTOP_FAMILY);
  assert.deepEqual(payments.map(p => [p.amount_agorot, p.status]), [[21500, 'owed']]);
  const snapshots = familyRows(db, `SELECT s.intake_json FROM booking_intake_snapshots s
    JOIN bookings_v2 b ON b.id = s.booking_id JOIN students_v2 st ON st.id = b.student_id JOIN accounts a ON a.id = st.account_id
    WHERE a.email = ? ORDER BY s.booking_id`, DESKTOP_FAMILY).map(r => JSON.parse(r.intake_json));
  assert.deepEqual(snapshots.map(s => [s.schoolTopics, s.goals]), [['משוואות ריבועיות', 'הכנה למבחן']]);
  db.close();

  const link = await desktopRun.page.locator('.handoff-primary').getAttribute('href');
  assert.ok(link, 'the new family receives a portal link on the confirmation');
  const cookie = await familySession(link);
  const [cookieName, cookieValue] = cookie.split('=');
  const family = await browser.newContext({ viewport: DESKTOP, reducedMotion: 'reduce' });
  await family.addCookies([{ name: cookieName, value: cookieValue, url: server.baseUrl, httpOnly: true, sameSite: 'Lax' }]);

  const retained = await returningLesson(family, { when: bookableSlot({ day: 2, hour: 10, minutes: 90 }).start, edit: false });
  assert.equal(retained.tutor, desktopRun.tutor, 'a returning family keeps its tutor');
  assert.equal(await retained.page.locator('#confirmation-title').textContent(), 'השיעור נקבע!');
  db = dbRead();
  const kept = familyRows(db, `SELECT s.intake_json FROM booking_intake_snapshots s
    JOIN bookings_v2 b ON b.id = s.booking_id JOIN students_v2 st ON st.id = b.student_id JOIN accounts a ON a.id = st.account_id
    WHERE a.email = ? ORDER BY s.booking_id`, DESKTOP_FAMILY).map(r => JSON.parse(r.intake_json));
  assert.deepEqual(kept.slice(1).map(s => [s.schoolTopics, s.goals]), [['משוואות ריבועיות', 'הכנה למבחן']]);
  db.close();

  const cleared = await returningLesson(family, { when: bookableSlot({ day: 3, hour: 10, minutes: 90 }).start, edit: true });
  assert.equal(await cleared.page.locator('#confirmation-title').textContent(), 'השיעור נקבע!');
  db = dbRead();
  const changed = familyRows(db, `SELECT s.intake_json FROM booking_intake_snapshots s
    JOIN bookings_v2 b ON b.id = s.booking_id JOIN students_v2 st ON st.id = b.student_id JOIN accounts a ON a.id = st.account_id
    WHERE a.email = ? ORDER BY s.booking_id`, DESKTOP_FAMILY).map(r => JSON.parse(r.intake_json));
  assert.deepEqual(changed.slice(0, 2).map(s => [s.schoolTopics, s.goals]), [
    ...[['משוואות ריבועיות', 'הכנה למבחן']], ...[['משוואות ריבועיות', 'הכנה למבחן']],
  ], 'earlier lessons keep the intake they were booked with');
  assert.deepEqual(changed.slice(2).map(s => [s.schoolTopics, s.goals]), [[null, 'שיפור הציון']]);
  db.close();

  const signedOut = await browser.newContext({ viewport: DESKTOP, reducedMotion: 'reduce' });
  const held = await newPage(signedOut);
  const before = dbRead();
  const bookingsBefore = before.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n;
  before.close();
  await chooseLesson(held, bookableSlot({ day: 2, hour: 14, minutes: 90 }).start);
  // Keep the advisory preview pending through checkout. The real booking API
  // must still check availability and create the confirmation hold.
  await held.route('**/api/booking-preview', () => {});
  const pendingPreview = held.waitForRequest(req => new URL(req.url()).pathname === '/api/booking-preview');
  const heldDialog = await guestDetails(held, { name: LEARNER, email: DESKTOP_FAMILY });
  await pendingPreview;
  assert.match(await heldDialog.locator('.sheet-assignment').textContent(), /בודקים מי פנוי/);
  assert.ok(await heldDialog.locator('.sheet-foot .btn-primary').isEnabled());
  await submit(held, heldDialog);
  assert.match(await held.locator('#confirmation-title').textContent(), nextMode ? /נשאר רק לאשר במייל/ : /כמעט סיימנו: אשרו במייל/);
  db = dbRead();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, bookingsBefore, 'nothing is booked until confirmed');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pending_bookings WHERE status = 'pending'").get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM booking_hold_slots').get().n, 1);
  db.close();

  const calendarWrites = server.googleRequests().filter(r => r.method === 'POST' && /\/calendar\/v3\/calendars\/[^/]+\/events$/.test(new URL(r.url).pathname));
  assert.equal(calendarWrites.length, 4, 'every confirmed lesson reaches the tutor calendar');

  if (nextMode) {
    const confirmation = server.mail().find(message => message.to === DESKTOP_FAMILY && message.text.includes('/confirm-booking?t='));
    assert.ok(confirmation, 'the known account receives a confirmation link');
    const link = confirmation.text.match(/https?:\/\/[^\s]+\/confirm-booking\?t=[^\s]+/)[0];
    const response = await held.goto(link);
    assert.equal(response.headers()['referrer-policy'], 'no-referrer');
    await held.getByRole('heading', { name: 'לאשר את השיעור?' }).waitFor();
    db = dbRead();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, bookingsBefore, 'opening the confirmation page never books');
    db.close();
    await held.getByRole('button', { name: 'כן, לאשר את השיעור' }).click();
    await held.waitForURL(/\/booking\/questions\/\d+$/);
    await held.getByRole('heading', { name: 'דקה להכנת השיעור שלכם' }).waitFor();
    await held.getByRole('button', { name: 'המשך לשאלות קצרות' }).waitFor();
    db = dbRead();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, bookingsBefore + 1);
    db.close();
  }

  if (nextMode) {
    // A client over the booking limit (src/lib/server/booking-rate-limit.ts)
    // sees the server's message in the form, which stays open.
    const limitedContext = await browser.newContext({ viewport: DESKTOP, reducedMotion: 'reduce' });
    const limited = await newPage(limitedContext);
    await chooseLesson(limited, '2099-07-05T10:00:00+03:00');
    const limitedDialog = await guestDetails(limited, { name: LEARNER, email: 'booking.limited@example.com' });
    const limitMessage = 'שלחתם הרבה בקשות בזמן קצר. נסו שוב בעוד כמה דקות, או כתבו לנו בוואטסאפ.';
    await limited.route('**/api/book', route => route.fulfill({ status: 429, json: { error: limitMessage } }));
    await limitedDialog.locator('.sheet-foot .btn-primary').click();
    await limitedDialog.getByRole('alert').filter({ hasText: limitMessage }).waitFor();
    assert.equal(await limited.locator('#confirmation-title').count(), 0, 'a limited request is not a booking');
    await limitedContext.close();
  }

  assert.deepEqual(errors, [], 'no uncaught page errors');
  console.log(JSON.stringify({ desktop: 'PASS', phone: 'PASS', returning: 'PASS', heldKnownEmail: 'PASS', rateLimited: nextMode ? 'PASS' : 'SKIPPED',
    tutorsPreviewed: { desktop: desktopRun.tutor, phone: phoneRun.tutor }, evidenceDir }));
} finally {
  try { await browser?.close(); } finally {
    await nextServer?.stop();
    await server.stop();
  }
}
