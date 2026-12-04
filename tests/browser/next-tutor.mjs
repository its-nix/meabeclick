import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { expect } from '@playwright/test';

const base = process.env.NEXT_PREVIEW_URL;
if (!base) throw new Error('Set NEXT_PREVIEW_URL to an isolated preview with synthetic data');
const evidence = process.env.NEXT_TUTOR_EVIDENCE_DIR;
if (evidence) mkdirSync(evidence, { recursive: true });
const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined);
const browser = await chromium.launch({ executablePath });

try {
  const anonymous = await browser.newContext();
  for (const path of ['/app/dashboard', '/app/students/preview-fixture?tab=payments']) {
    const response = await anonymous.request.get(base + path, { maxRedirects: 0 });
    assert.equal(response.status(), 307);
    assert.equal(new URL(response.headers().location, base).searchParams.get('next'), path);
  }
  await anonymous.close();

  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const login = await context.request.post(`${base}/api/login`, { data: { password: 'test-password' } });
    assert.equal(login.status(), 200);
    const dataResponse = await context.request.get(`${base}/api/frontend/dashboard`);
    assert.equal(dataResponse.status(), 200);
    assert.match(dataResponse.headers()['cache-control'], /private.*no-store/);

    await page.goto(`${base}/app/dashboard`);
    await page.getByRole('heading', { level: 1, name: 'לוח בקרה' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (evidence) await page.screenshot({ path: join(evidence, `tutor-dashboard-${width}.png`) });
    const search = page.getByRole('searchbox', { name: 'חיפוש תלמידים' });
    await search.fill('אין תלמיד בשם הזה');
    await page.getByText('לא נמצאו תלמידים בחיפוש הזה.', { exact: true }).waitFor();
    await search.clear();

    const create = page.getByRole('button', { name: 'תלמיד/ה חדש/ה' });
    await create.click();
    const dialog = page.getByRole('dialog', { name: 'הוספת תלמיד/ה' });
    await dialog.waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width);
    const input = dialog.getByRole('textbox', { name: /שם התלמיד/ });
    await expect(input).toBeFocused();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await expect(create).toBeFocused();

    const name = `תלמיד בדיקת נקסט ${width}`;
    await create.click();
    await dialog.getByRole('button', { name: 'הוספת תלמיד/ה', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    await input.fill(name);
    await dialog.getByRole('textbox', { name: 'מקצוע' }).fill('מתמטיקה');
    await dialog.getByRole('button', { name: 'הוספת תלמיד/ה', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const rosterLink = page.locator('.roster-table').getByRole('link', { name, exact: true });
    await rosterLink.click();
    await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
    const record = new URL(page.url()).pathname;
    if (evidence) await page.screenshot({ path: join(evidence, `student-record-${width}.png`) });
    assert.equal((await page.request.get(`${base}/app/students/preview-fixture`)).status(), 404);

    const tabs = page.getByRole('navigation', { name: 'תיק התלמיד/ה' });
    await tabs.getByRole('link', { name: 'שיעורי בית', exact: true }).click();
    await page.getByText('הוספת שיעורי בית', { exact: true }).click();
    const task = 'לתרגל שלוש משוואות';
    await page.getByRole('textbox', { name: 'משימה', exact: true }).fill(task);
    await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await page.getByRole('checkbox', { name: `סימון הגשה: ${task}` }).click();
    await page.getByRole('button', { name: '✓ יפה מאוד', exact: true }).click();
    await page.getByText('נבדק — יפה מאוד', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('נבדק — יפה מאוד', { exact: true }).waitFor();

    await tabs.getByRole('link', { name: 'תשלומים', exact: true }).click();
    await page.getByText('הוספת חיוב עבור שיעור', { exact: true }).click();
    await page.getByRole('spinbutton', { name: 'סכום בשקלים', exact: true }).fill('120');
    await page.getByRole('button', { name: 'שמירת חיוב', exact: true }).click();
    await page.getByRole('button', { name: 'סימון כשולם', exact: true }).click();
    await page.getByRole('button', { name: 'סימון כלא שולם', exact: true }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'סימון כלא שולם', exact: true }).waitFor();

    await tabs.getByRole('link', { name: 'סקירה', exact: true }).click();
    const note = page.getByRole('textbox', { name: 'הערה שרק ההורים יכולים לקרוא', exact: true });
    await note.fill('הערת התקדמות סינתטית');
    await page.getByRole('button', { name: 'שמירה', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'נשמר.' }).waitFor();
    await page.reload();
    assert.equal(await note.inputValue(), 'הערת התקדמות סינתטית');

    await page.getByRole('button', { name: 'כניסה לתלמיד/ה בלבד', exact: true }).click();
    await page.getByRole('button', { name: 'הכנת כניסה חדשה', exact: true }).click();
    await page.getByRole('button', { name: 'הצגת הקישור', exact: true }).click();
    assert.match(await page.getByRole('textbox', { name: 'קישור לכניסה', exact: true }).inputValue(), /\/enter#/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole('button', { name: 'יציאה מהחשבון', exact: true }).click();
    await page.waitForURL(`${base}/`);
    const after = await page.request.get(base + record, { maxRedirects: 0 });
    assert.equal(after.status(), 307);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Next tutor dashboard, homework, ledger and student access passed at ${width}px`);
  }
} finally {
  await browser.close();
}
