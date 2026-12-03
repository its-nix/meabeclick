// Synthetic weekly booking journey through the real /booking UI, desktop and
// phone: duration, weeks, slot, tutor preview, intake, submit. Then a
// returning family (retained and cleared intake) and a known email that is
// not signed in (held, not booked). Only the availability feed is stubbed;
// preview, booking and the database are the real server. Build first.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, familySession } from '../characterization/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright-core');
const evidenceDir = process.env.EVIDENCE_DIR ?? join(tmpdir(), 'meabeclick-booking-weekly-journey');
await mkdir(evidenceDir, { recursive: true });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const DESKTOP_FAMILY = 'weekly.desktop@example.com';
const PHONE_FAMILY = 'weekly.phone@example.com';
const LEARNER = 'נועה בדיקה';

const slot = iso => {
  const start = new Date(iso);
  const end = new Date(start.getTime() + 90 * 60_000);
  return { dateLabel: `יום לבדיקה, ${iso.slice(0, 10)}`, timeLabel: '10:00', start: start.toISOString(), end: end.toISOString() };
};

const server = await startServer({ fakeGoogle: true, fakeMail: true });
let browser;
const errors = [];
let offered = [];
const dbRead = () => new DatabaseSync(server.dbPath, { readOnly: true });
const familyRows = (db, sql, email) => db.prepare(sql).all(email);

async function newPage(context) {
  await context.route('**/*', route => new URL(route.request().url()).origin === server.baseUrl ? route.continue() : route.abort());
  await context.route('**/api/availability?*', route => route.fulfill({ json: {
    calendarConnected: true, calendarFailures: 0, slots: offered,
  } }));
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  return page;
}

async function assertFrequencyReachable(page, viewport) {
  await page.setViewportSize(viewport);
  await page.goto(`${server.baseUrl}/booking`);
  const frequency = page.getByLabel('תדירות השיעורים');
  const reachable = await frequency.evaluate(async select => {
    await document.fonts.ready;
    const bounds = select.getBoundingClientRect();
    window.scrollBy(0, Math.max(0, bounds.bottom - innerHeight + 8));
    const { left, top, width, height } = select.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2) === select;
  });
  assert.ok(reachable, `frequency selector accepts taps at ${viewport.width}×${viewport.height}`);
}

async function chooseSeries(page, weeks, when) {
  offered = [slot(when)];
  await page.goto(`${server.baseUrl}/booking`);
  await page.locator('.dur-card', { hasText: '90 דקות' }).click();
  await page.selectOption('#booking-weeks', String(weeks));
  await page.getByRole('button', { name: /^המשך עם/ }).click();
  await page.locator('.slot', { hasText: '10:00' }).first().click();
  await page.getByRole('dialog').waitFor();
}

async function guestDetails(page, { name, email }) {
  const dialog = page.getByRole('dialog');
  await dialog.locator('.who-card', { hasText: 'הילד/ה שלי' }).click();
  await dialog.locator('#inp-name').fill(name);
  await dialog.locator('#inp-level').selectOption('כיתה י');
  await dialog.locator('.who-card', { hasText: 'אונליין' }).click();
  // Hold the pane's deferred focus until the user has already entered email
  // and moved to phone. This deterministically exercises slow-frame ordering.
  await dialog.locator('.sheet-foot .btn-primary').evaluate(button => {
    button.addEventListener('click', () => {
      const original = window.requestAnimationFrame;
      const pending = [];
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
  assert.equal(await page.locator('#inp-phone').evaluate(input => document.activeElement === input), true,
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
  const response = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/book')
    .then(result => ({ result }), error => ({ error }));
  try {
    await dialog.locator('.sheet-foot .btn-primary').click();
    const outcome = await response;
    if (outcome.error) throw outcome.error;
    assert.equal(outcome.result.status(), 200, `booking failed: ${await outcome.result.text()}`);
    await page.locator('#confirmation-title').waitFor();
  } catch (error) {
    await page.screenshot({ path: join(evidenceDir, 'submit-failure.png') });
    console.error('Synthetic booking failure state:', await dialog.innerText());
    throw error;
  }
}

function assertDocumentFits(page, width) {
  return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    .then(fits => assert.ok(fits, `booking overflow at ${width}`));
}

async function guestWeekly(browserContext, { viewport, label, email, weeks, when }) {
  const page = await newPage(browserContext);
  await page.setViewportSize(viewport);
  await chooseSeries(page, weeks, when);
  const dialog = await guestDetails(page, { name: LEARNER, email });
  await dialog.locator('.sheet-foot .btn-primary').waitFor();
  await assertDocumentFits(page, viewport.width);
  const tutor = await assignmentText(dialog);
  assert.ok(tutor.length > 0, 'a tutor is previewed before submit');
  await page.screenshot({ path: join(evidenceDir, `${label}-review.png`) });
  assert.match(await dialog.locator('.sheet-foot .btn-primary').textContent(), /אישור הזמנה · ₪645/);
  await submit(page, dialog);
  assert.equal(await page.locator('#confirmation-title').textContent(), 'השיעורים נקבעו!');
  const summary = await page.locator('.bk-summary').textContent();
  assert.match(summary, /₪215 לשיעור · ₪645 ל-3 שיעורים/);
  await page.screenshot({ path: join(evidenceDir, `${label}-success.png`) });
  return { page, tutor };
}

async function returningWeekly(browserContext, { weeks, when, edit }) {
  const page = await newPage(browserContext);
  await chooseSeries(page, weeks, when);
  const dialog = page.getByRole('dialog');
  await dialog.locator('.pick-card', { hasText: LEARNER }).click();
  await dialog.locator('.who-card', { hasText: 'אונליין' }).click();
  await dialog.locator('.sheet-foot .btn-primary').click();
  const tutor = await assignmentText(dialog);
  assert.equal(await dialog.locator('.sheet-assignment span').textContent(), 'המורה הקבוע/ה שלכם');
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
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, headless: true, args: ['--no-sandbox'] });
  const desktop = await browser.newContext({ viewport: DESKTOP, reducedMotion: 'reduce' });
  const phone = await browser.newContext({ viewport: PHONE, reducedMotion: 'reduce', isMobile: true, hasTouch: true });

  const frequencyPage = await newPage(phone);
  await assertFrequencyReachable(frequencyPage, PHONE);
  await assertFrequencyReachable(frequencyPage, { width: 320, height: 568 });
  const frequency = frequencyPage.getByLabel('תדירות השיעורים');
  assert.deepEqual(await frequency.locator('option').evaluateAll(options => options.map(option => option.value)), ['1', '2', '3']);
  await frequencyPage.evaluate(() => document.fonts.ready);
  await frequency.selectOption('3');
  for (const minutes of [45, 90, 135]) {
    await frequencyPage.getByRole('radio', { name: new RegExp(`\\b${minutes} דקות`) }).click();
    const { viewportHeight, pageHeight } = await frequencyPage.evaluate(() => ({
      viewportHeight: innerHeight, pageHeight: document.scrollingElement.scrollHeight,
    }));
    assert.equal(pageHeight, viewportHeight, `the ${minutes}-minute series fits at 320×568 without scrolling`);
  }
  await frequencyPage.evaluate(() => {
    sessionStorage.setItem('maab-booking-google-draft', JSON.stringify({ at: Date.now(), plan: 90, weeks: 12 }));
  });
  await frequencyPage.goto(`${server.baseUrl}/booking?resume=1`);
  await frequencyPage.waitForURL(`${server.baseUrl}/booking`);
  assert.equal(await frequency.inputValue(), '1', 'an older draft above the cap returns to frequency selection');
  await frequencyPage.close();

  const desktopRun = await guestWeekly(desktop, {
    viewport: DESKTOP, label: 'desktop-guest', email: DESKTOP_FAMILY, weeks: 3, when: '2099-03-22T10:00:00+02:00',
  });
  const phoneRun = await guestWeekly(phone, {
    viewport: PHONE, label: 'phone-guest', email: PHONE_FAMILY, weeks: 3, when: '2099-04-19T10:00:00+03:00',
  });

  let db = dbRead();
  const desktopBookings = familyRows(db, `SELECT b.id, b.start, b.series_id, b.teacher_id FROM bookings_v2 b
    JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id WHERE a.email = ? ORDER BY b.start`, DESKTOP_FAMILY);
  assert.deepEqual(desktopBookings.map(r => r.start), [
    '2099-03-22T08:00:00.000Z', '2099-03-29T07:00:00.000Z', '2099-04-05T07:00:00.000Z',
  ]);
  assert.equal(new Set(desktopBookings.map(r => r.series_id)).size, 1, 'one series');
  const phoneBookings = familyRows(db, `SELECT b.id, b.start, b.series_id FROM bookings_v2 b
    JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id WHERE a.email = ? ORDER BY b.start`, PHONE_FAMILY);
  assert.equal(phoneBookings.length, 3);
  const payments = familyRows(db, `SELECT p.booking_id, p.amount_agorot, p.status FROM payments p
    JOIN bookings_v2 b ON b.id = p.booking_id JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id
    WHERE a.email = ? ORDER BY p.booking_id`, DESKTOP_FAMILY);
  assert.deepEqual(payments.map(p => [p.amount_agorot, p.status]), Array(3).fill([21500, 'owed']));
  const snapshots = familyRows(db, `SELECT s.intake_json FROM booking_intake_snapshots s
    JOIN bookings_v2 b ON b.id = s.booking_id JOIN students_v2 st ON st.id = b.student_id JOIN accounts a ON a.id = st.account_id
    WHERE a.email = ? ORDER BY s.booking_id`, DESKTOP_FAMILY).map(r => JSON.parse(r.intake_json));
  assert.deepEqual(snapshots.map(s => [s.schoolTopics, s.goals]), Array(3).fill(['משוואות ריבועיות', 'הכנה למבחן']));
  db.close();

  const link = await desktopRun.page.locator('.handoff-primary').getAttribute('href');
  assert.ok(link, 'the new family receives a portal link on the confirmation');
  const cookie = await familySession(link);
  const [cookieName, cookieValue] = cookie.split('=');
  const family = await browser.newContext({ viewport: DESKTOP, reducedMotion: 'reduce' });
  await family.addCookies([{ name: cookieName, value: cookieValue, url: server.baseUrl, httpOnly: true, sameSite: 'Lax' }]);

  const retained = await returningWeekly(family, { weeks: 2, when: '2099-05-17T10:00:00+03:00', edit: false });
  assert.equal(retained.tutor, desktopRun.tutor, 'a returning family keeps its tutor');
  assert.equal(await retained.page.locator('#confirmation-title').textContent(), 'השיעורים נקבעו!');
  db = dbRead();
  const kept = familyRows(db, `SELECT s.intake_json FROM booking_intake_snapshots s
    JOIN bookings_v2 b ON b.id = s.booking_id JOIN students_v2 st ON st.id = b.student_id JOIN accounts a ON a.id = st.account_id
    WHERE a.email = ? ORDER BY s.booking_id`, DESKTOP_FAMILY).map(r => JSON.parse(r.intake_json));
  assert.deepEqual(kept.slice(3).map(s => [s.schoolTopics, s.goals]), Array(2).fill(['משוואות ריבועיות', 'הכנה למבחן']));
  db.close();

  const cleared = await returningWeekly(family, { weeks: 2, when: '2099-06-07T10:00:00+03:00', edit: true });
  assert.equal(await cleared.page.locator('#confirmation-title').textContent(), 'השיעורים נקבעו!');
  db = dbRead();
  const changed = familyRows(db, `SELECT s.intake_json FROM booking_intake_snapshots s
    JOIN bookings_v2 b ON b.id = s.booking_id JOIN students_v2 st ON st.id = b.student_id JOIN accounts a ON a.id = st.account_id
    WHERE a.email = ? ORDER BY s.booking_id`, DESKTOP_FAMILY).map(r => JSON.parse(r.intake_json));
  assert.deepEqual(changed.slice(0, 5).map(s => [s.schoolTopics, s.goals]), [
    ...Array(3).fill(['משוואות ריבועיות', 'הכנה למבחן']), ...Array(2).fill(['משוואות ריבועיות', 'הכנה למבחן']),
  ], 'earlier lessons keep the intake they were booked with');
  assert.deepEqual(changed.slice(5).map(s => [s.schoolTopics, s.goals]), Array(2).fill([null, 'שיפור הציון']));
  db.close();

  const signedOut = await browser.newContext({ viewport: DESKTOP, reducedMotion: 'reduce' });
  const held = await newPage(signedOut);
  const before = dbRead();
  const bookingsBefore = before.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n;
  before.close();
  await chooseSeries(held, 2, '2099-06-28T10:00:00+03:00');
  // Keep the advisory preview pending through checkout. The real booking API
  // must still check availability and create the confirmation hold.
  await held.route('**/api/booking-preview', () => {});
  const pendingPreview = held.waitForRequest(req => new URL(req.url()).pathname === '/api/booking-preview');
  const heldDialog = await guestDetails(held, { name: LEARNER, email: DESKTOP_FAMILY });
  await pendingPreview;
  assert.match(await heldDialog.locator('.sheet-assignment').textContent(), /בודקים מי פנוי/);
  assert.ok(await heldDialog.locator('.sheet-foot .btn-primary').isEnabled());
  await submit(held, heldDialog);
  assert.match(await held.locator('#confirmation-title').textContent(), /כמעט סיימנו: אשרו במייל/);
  db = dbRead();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, bookingsBefore, 'nothing is booked until confirmed');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pending_bookings WHERE status = 'pending'").get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM booking_hold_slots').get().n, 2);
  db.close();

  const calendarWrites = server.googleRequests().filter(r => r.method === 'POST' && /\/calendar\/v3\/calendars\/[^/]+\/events$/.test(new URL(r.url).pathname));
  assert.equal(calendarWrites.length, 3 + 3 + 2 + 2, 'every confirmed occurrence reaches the tutor calendar');

  assert.deepEqual(errors, [], 'no uncaught page errors');
  console.log(JSON.stringify({ desktop: 'PASS', phone: 'PASS', returning: 'PASS', heldKnownEmail: 'PASS',
    tutorsPreviewed: { desktop: desktopRun.tutor, phone: phoneRun.tutor }, evidenceDir }));
} finally {
  try { await browser?.close(); } finally { await server.stop(); }
}
