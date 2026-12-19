import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import { expect } from '@playwright/test';
import { familySession, login, startServer } from '../characterization/harness.mjs';
import { tutorCookie } from '../characterization/tutor-scope-fixture.mjs';
import { israelDay } from '../../frontend/lib/shared/dates.ts';
import { bookableSlot } from '../booking-slot.mjs';

assert.equal(process.env.MEABECLICK_TEST_RUNTIME, 'next');
const app = await startServer();
const db = new DatabaseSync(app.dbPath);
// The app commits payments in another process while these assertions read them.
db.exec('PRAGMA busy_timeout=5000');
let browser;
try {
  const { baseUrl } = app;
  const book = (name, email, day) => fetch(baseUrl + '/api/book', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name, email, phone: '0501234567',
      subject: 'מתמטיקה', level: 'כיתה ח', mode: 'online', durationMin: 45,
      ...bookableSlot({ day, hour: 10, minutes: 45 }),
    }),
  });
  const booked = await book('Finance Fixture', 'finance-fixture@example.test', 1);
  assert.equal(booked.status, 200);
  const { portal } = await booked.json();
  const cancellation = await book('Cancelled Fixture', 'finance-cancelled@example.test', 2);
  assert.equal(cancellation.status, 200);
  const cancelledCode = (await cancellation.json()).portal.code;
  const past = days => new Date(Date.now() - days * 86400000).toISOString();
  const studentId = code => db.prepare('SELECT id FROM students_v2 WHERE code = ?').get(code).id;
  db.prepare('UPDATE payments SET date = ?, claimed_at = ? WHERE student_id = ?')
    .run(israelDay(past(42)), past(8), studentId(portal.code));
  db.prepare("UPDATE bookings_v2 SET status = 'cancelled' WHERE student_id = ?").run(studentId(cancelledCode));
  db.prepare("UPDATE payments SET status = 'paid', date = ?, paid_at = NULL WHERE student_id = ?")
    .run(israelDay(past(1)), studentId(cancelledCode));
  const family = await familySession(portal.link);
  const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined) });
  const newRole = async cookie => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const [name, value] = cookie.split('=');
    await context.addCookies([{ name, value, url: baseUrl }]);
    return context.newPage();
  };
  const page = await newRole(await login(baseUrl));
  await page.goto(baseUrl + '/app/dashboard');
  await page.getByText('מעקב תשלומים', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'גבייה לפי חודש' })).toBeVisible();
  await expect(page.getByText('לפי תאריך החיוב בקירוב')).toBeVisible();
  await expect(page.getByText('שולם על שיעור שבוטל')).toBeVisible();
  await expect(page.getByText('דיווח שממתין מעל 7 ימים')).toBeVisible();
  const changeAmount = db.prepare("UPDATE payments SET amount_agorot = ? WHERE student_id = ? AND status = 'owed'");
  const financeCard = page.locator('details').filter({ has: page.getByRole('heading', { name: 'מעקב תשלומים' }) });
  const ageing = financeCard.getByRole('term').filter({ hasText: '31–60 יום' }).locator('..');
  await expect(ageing).toContainText('120');
  await expect(financeCard.locator('summary')).toContainText('120');
  changeAmount.run(15000, studentId(portal.code));
  // This normal dashboard action refreshes its server payload in place.
  await page.getByRole('button', { name: 'הוספת תלמיד/ה', exact: true }).click();
  const newStudent = page.getByRole('dialog');
  await newStudent.locator('#ns-name').fill('Refresh Fixture');
  await newStudent.getByRole('button', { name: 'הוספת תלמיד/ה', exact: true }).click();
  await expect(newStudent).toHaveCount(0);
  await expect(ageing).toContainText('150');
  await expect(financeCard.locator('summary')).toContainText('150');
  await expect(financeCard.getByRole('listitem').filter({ hasText: 'לתשלום עכשיו' })).toContainText('150');
  const followup = page.getByRole('listitem').filter({ hasText: 'דיווח שממתין מעל 7 ימים' });
  await followup.getByRole('link', { name: 'Finance Fixture' }).click();
  await page.waitForURL('**/app/students/' + portal.code + '?tab=payments');

  await page.getByText('הוספת חיוב עבור שיעור', { exact: true }).click();
  const addition = page.locator('form').filter({ has: page.getByRole('button', { name: 'שמירת חיוב' }) });
  await addition.getByRole('spinbutton', { name: 'סכום בשקלים' }).fill('123.45');
  await addition.getByLabel('מצב תשלום').selectOption('paid');
  await addition.getByLabel('אמצעי תשלום (רשות)').selectOption('cash');
  await expect(addition.getByLabel('הערה פנימית על התשלום (רשות)')).toHaveAttribute('maxlength', '200');
  await addition.getByLabel('הערה פנימית על התשלום (רשות)').fill('SYNTHETIC-ADD-NOTE');
  await addition.getByRole('button', { name: 'שמירת חיוב' }).click();

  const settlements = () => db.prepare(`SELECT p.paid_method, e.note FROM payment_events e
    JOIN payments p ON p.id = e.payment_id WHERE e.to_status = 'paid' ORDER BY e.id`).all().map(row => ({ ...row }));
  await expect.poll(settlements).toEqual([{ paid_method: 'cash', note: 'SYNTHETIC-ADD-NOTE' }]);
  await expect(addition.getByLabel('מצב תשלום')).toHaveValue('owed');
  await addition.getByRole('spinbutton', { name: 'סכום בשקלים' }).fill('123.45');
  await addition.getByLabel('מצב תשלום').selectOption('paid');
  await addition.getByLabel('אמצעי תשלום (רשות)').selectOption('bit');
  await addition.getByLabel('הערה פנימית על התשלום (רשות)').fill('SYNTHETIC-DUPLICATE-NOTE');
  await addition.getByRole('button', { name: 'שמירת חיוב' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'החיוב הזה כבר נרשם' })).toBeVisible();
  await expect(addition.getByLabel('הערה פנימית על התשלום (רשות)')).toHaveValue('SYNTHETIC-DUPLICATE-NOTE');
  assert.deepEqual(settlements(), [{ paid_method: 'cash', note: 'SYNTHETIC-ADD-NOTE' }]);

  await page.getByText('אישור עם פרטים', { exact: true }).click();
  const confirmation = page.locator('form').filter({ has: page.getByRole('button', { name: 'אישור תשלום', exact: true }) });
  await confirmation.getByLabel('אמצעי תשלום (רשות)').selectOption('transfer');
  await confirmation.getByLabel('הערה פנימית על התשלום (רשות)').fill('SYNTHETIC-MARK-NOTE');
  changeAmount.run(17500, studentId(portal.code));
  await page.route('**/api/payments?student=*', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await confirmation.getByRole('button', { name: 'אישור תשלום', exact: true }).click();
  const refusal = page.getByRole('alert').filter({ hasText: 'סכום החיוב השתנה' });
  await expect(refusal).toBeVisible();
  await expect(confirmation.getByRole('button', { name: 'אישור תשלום', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'לנסות שוב', exact: true }).click();
  await expect(confirmation.locator('../..')).toContainText('175');
  await expect(refusal).toBeVisible();
  await confirmation.getByRole('button', { name: 'אישור תשלום', exact: true }).click();
  await expect.poll(settlements).toEqual([
    { paid_method: 'cash', note: 'SYNTHETIC-ADD-NOTE' },
    { paid_method: 'transfer', note: 'SYNTHETIC-MARK-NOTE' },
  ]);

  const parent = await fetch(`${baseUrl}/api/portal/${portal.code}?kind=parent`, { headers: { Cookie: family } });
  assert.equal(parent.status, 200);
  assert.doesNotMatch(await parent.text(), /SYNTHETIC-(ADD|MARK)-NOTE|paid_method/);
  const tutor = await newRole(tutorCookie(2));
  await tutor.goto(baseUrl + '/app/dashboard');
  await expect(tutor.getByRole('heading', { name: 'לוח בקרה', exact: true })).toBeVisible();
  await expect(tutor.getByText('גבייה לפי חודש')).toHaveCount(0);
  assert.equal((await tutor.request.get(baseUrl + '/api/payments/all')).status(), 403);
  console.log('Next owner reconciliation and both manual payment flows verified.');
} finally {
  await browser?.close();
  db.close();
  await app.stop();
}
