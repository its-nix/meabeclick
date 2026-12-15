// Browser acceptance for U2 (two visitors race for one slot) and U4 (a tutor
// missing a setting is not bookable until the owner completes it in the UI).
import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';

const alertText = page => page.getByRole('alert').filter({ hasText: /\S/ });
const minutes = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// Drives /booking as a new family up to (not including) the final confirm.
async function prepareBooking(page, { name, email, time, plan }) {
  await page.goto('/booking');
  if (plan) await page.getByRole('radio', { name: plan }).click();
  await page.getByRole('button', { name: /^המשך עם/ }).click();
  const slots = page.locator('.slot').filter({ visible: true });
  await expect(slots.first()).toBeVisible();
  const label = time ?? (await slots.first().innerText()).trim();
  const day = await page.getByRole('tabpanel').getByRole('heading', { level: 3 }).innerText();
  await slots.filter({ hasText: label }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'הילד/ה שלי', exact: true }).click();
  await dialog.getByLabel('שם התלמיד/ה').fill(name);
  await dialog.getByLabel('כיתה או רמה').selectOption('כיתה ט');
  await dialog.getByRole('button', { name: /^אונליין/ }).click();
  await dialog.getByRole('button', { name: 'המשך', exact: true }).click();
  // The sheet moves focus to the email field a frame after this step opens; text typed before that can be lost.
  await expect(dialog.getByLabel('מייל')).toBeFocused();
  await dialog.getByLabel('מייל').fill(email);
  await dialog.getByLabel('טלפון').fill('0501234567');
  return { label, day, dialog, confirm: dialog.getByRole('button', { name: /^קביעת השיעור/ }) };
}

test.describe('same-slot race', () => {
  // The fake Google records calendar writes, so duplicate events are visible.
  test.use({ learningConnection: true });

  test('public-booking: two visitors confirm the same slot at once and exactly one is booked', async ({ qa }) => {
    const [a, b] = [await qa.page('anonymous'), await qa.page('anonymous')];
    const first = await prepareBooking(a, { name: 'מרוץ ראשון', email: 'race-a@example.test' });
    const second = await prepareBooking(b, { name: 'מרוץ שני', email: 'race-b@example.test', time: first.label });
    await expect(second.dialog.getByRole('heading')).toBeVisible();
    // Both sheets name the same hour before the race.
    expect(await b.locator('.sheet-when').innerText()).toBe(await a.locator('.sheet-when').innerText());
    await Promise.all([first.confirm.click(), second.confirm.click()]);

    // One page reaches the success screen; the other keeps its sheet with a Hebrew "taken" alert.
    const booked = p => p.getByRole('heading', { level: 1, name: 'השיעור נקבע!' });
    const settled = p => booked(p).or(alertText(p));
    await Promise.all([expect(settled(a)).toBeVisible(), expect(settled(b)).toBeVisible()]);
    const [winner, loser] = await booked(a).isVisible() ? [a, b] : [b, a];
    await expect(booked(winner)).toBeVisible();
    await expect(alertText(loser)).toHaveText('השעה הזאת כבר לא פנויה. בחרו שעה אחרת.');
    await qa.evidence(loser, 'race-loser-slot-taken');

    const start = qa.row(`SELECT start FROM bookings_v2 b JOIN students_v2 s ON s.id = b.student_id
      WHERE s.name IN ('מרוץ ראשון', 'מרוץ שני')`).start;
    const at = Date.parse(start);
    const sameSlot = () => qa.row(`SELECT count(*) n, min(id) id FROM bookings_v2
      WHERE status != 'cancelled' AND abs(strftime('%s', start) - ?) < 1`, at / 1000);
    expect(sameSlot().n, 'one booking for the contested slot').toBe(1);
    expect(qa.row('SELECT count(*) n FROM payments WHERE booking_id = ?', sameSlot().id).n, 'one charge').toBe(1);
    expect(qa.row("SELECT count(*) n FROM students_v2 WHERE name IN ('מרוץ ראשון', 'מרוץ שני')").n, 'loser left no learner').toBe(1);
    const events = () => qa.googleRequests().filter(r => r.method === 'POST' && r.url.includes('/calendar/v3/calendars/')
      && Date.parse(JSON.parse(r.body).start?.dateTime) === at);
    expect(events(), 'one calendar event for the contested slot').toHaveLength(1);

    // The loser can recover: the taken hour is gone from the reloaded picker, another one books.
    await loser.getByRole('button', { name: 'סגירה', exact: true }).click();
    const slots = loser.locator('.slot').filter({ visible: true });
    await expect(slots.first()).toBeVisible();
    if (await loser.getByRole('tabpanel').getByRole('heading', { level: 3 }).innerText() === first.day) {
      await expect(slots.filter({ hasText: new RegExp(`^${first.label}$`) })).toHaveCount(0);
    }
    const open = await qa.request('/api/availability?duration=90', { cookie: '' });
    expect((await open.json()).slots.map(slot => Date.parse(slot.start))).not.toContain(at);
    // A new hour reopens the sheet on its first pane with the answers kept.
    await slots.first().click();
    await loser.getByRole('dialog').getByRole('button', { name: 'המשך', exact: true }).click();
    await loser.getByRole('button', { name: /^קביעת השיעור/ }).click();
    await expect(loser.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    expect(sameSlot().n, 'still one booking for the contested slot').toBe(1);
    expect(events()).toHaveLength(1);
    await expect(loser.locator('html')).toHaveAttribute('dir', 'rtl');
    await qa.evidence(loser, 'race-loser-rebooked');
  });
});

test('workspace: tutor missing a lesson calendar is not bookable until the owner adds one', async ({ qa }) => {
  // Tutor 1 teaches mornings; tutor 2 teaches afternoons and has a busy feed but no lesson calendar.
  const week = (from, to) => JSON.stringify(Object.fromEntries([0, 1, 2, 3, 4, 5].map(day => [day, [from, to]])));
  const db = new DatabaseSync(qa.dbPath);
  try {
    db.prepare('UPDATE teachers SET teaching_hours = ? WHERE id = 1').run(week('09:00', '12:00'));
    db.prepare(`UPDATE teachers SET teaching_hours = ?, calendar_id = NULL,
      busy_ics = (SELECT busy_ics FROM teachers WHERE id = 1) WHERE id = 2`).run(week('15:00', '17:00'));
  } finally { db.close(); }
  const name = qa.row('SELECT name FROM teachers WHERE id = 2').name;
  const afternoon = async () => {
    const response = await qa.request('/api/availability?duration=45', { cookie: '' });
    expect(response.status).toBe(200);
    return (await response.json()).slots.filter(slot => minutes(slot.timeLabel) >= minutes('15:00'));
  };
  const visibleTimes = async () => {
    const visitor = await qa.page('anonymous');
    await prepareSlots(visitor);
    return { visitor, times: (await visitor.locator('.slot').filter({ visible: true }).allInnerTexts()).map(t => t.trim()) };
  };
  async function prepareSlots(visitor) {
    await visitor.goto('/booking');
    await visitor.getByRole('radio', { name: /45 דקות/ }).click();
    await visitor.getByRole('button', { name: /^המשך עם/ }).click();
    await expect(visitor.locator('.slot').filter({ visible: true }).first()).toBeVisible();
  }

  const page = await qa.page('tutor');
  await page.goto('/app/dashboard');
  await page.getByText('מורים ויומנים', { exact: true }).click();
  const row = page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'הגדרות הזמנה' }) });
  await expect(row.getByText('עוד אי אפשר לקבוע שיעורים: אין יומן שיעורים', { exact: true })).toBeVisible();
  await qa.evidence(page, 'tutor-not-accepting');
  expect(await afternoon(), 'no afternoon slots before setup').toEqual([]);
  const before = await visibleTimes();
  for (const time of before.times) expect(minutes(time), time).toBeLessThan(minutes('12:00'));

  // The owner completes the missing setting through the tutor UI.
  await row.getByRole('button', { name: 'הגדרות הזמנה', exact: true }).click();
  await row.getByLabel('יומן השיעורים (מזהה היומן ב-Google)').fill('second-tutor@example.test');
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/teachers/2' && r.request().method() === 'PATCH');
  await row.getByRole('button', { name: 'שמירה', exact: true }).click();
  expect((await saved).status()).toBe(200);
  // The save refreshes the dashboard; reloading mid-refresh aborts it and WebKit reports an error.
  await expect(row.getByText('אפשר לקבוע שיעורים', { exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await page.getByText('מורים ויומנים', { exact: true }).click();
  await expect(row.getByText('אפשר לקבוע שיעורים', { exact: true })).toBeVisible();
  await expect(row.getByText(/עוד אי אפשר לקבוע שיעורים/)).toHaveCount(0);
  expect(qa.row('SELECT calendar_id FROM teachers WHERE id = 2').calendar_id).toBe('second-tutor@example.test');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await qa.evidence(page, 'tutor-accepting');

  // Public booking now offers tutor 2's afternoon hours.
  expect((await afternoon()).length, 'afternoon slots after setup').toBeGreaterThan(0);
  const after = await visibleTimes();
  expect(after.times.some(time => minutes(time) >= minutes('15:00')), after.times.join(',')).toBe(true);
  await qa.evidence(after.visitor, 'booking-offers-new-tutor');
  expect(await alertText(after.visitor).count()).toBe(0);
});
