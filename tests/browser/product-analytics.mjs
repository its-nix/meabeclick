// Run against a dedicated Umami test website with both sampling rates set to 1.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { familySession, startServer } from '../characterization/harness.mjs';

const website = process.env.PRODUCT_ANALYTICS_TEST_WEBSITE_ID;
const umami = process.env.PRODUCT_ANALYTICS_TEST_URL;
assert.ok(website && umami, 'Set the dedicated test website ID and private Umami URL');
const app = await startServer({ env: {
  PRODUCT_ANALYTICS_WEBSITE_ID: website, PRODUCT_ANALYTICS_INTERNAL_URL: umami,
}, fakeGoogle: true, fakeMail: true });
const browser = await chromium.launch();
const sentinel = 'synthetic-private@example.invalid';
const payloads = [];
const responses = [];

try {
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
  });
  await context.route('**/product-analytics/**', async route => {
    const incoming = route.request();
    if (incoming.method() === 'POST') return route.continue();
    const upstream = new URL(umami.replace(/\/$/, '') + new URL(incoming.url()).pathname.slice('/product-analytics'.length));
    const reply = await route.fetch({ url: upstream.href, headers: {
      'content-type': incoming.headers()['content-type'] ?? 'application/json',
      'user-agent': incoming.headers()['user-agent'],
      'sec-fetch-site': 'same-origin',
      ...(incoming.headers()['x-umami-cache'] ? { 'x-umami-cache': incoming.headers()['x-umami-cache'] } : {}),
    } });
    responses.push([upstream.pathname, reply.status()]);
    if (!reply.ok()) console.error('Collector rejected request', upstream.pathname, reply.status(), await reply.text());
    await route.fulfill({ response: reply });
  });

  const page = await context.newPage();
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/product-analytics/')) payloads.push(request.postDataJSON());
  });
  page.on('response', response => {
    if (response.request().method() === 'POST' && response.url().includes('/product-analytics/')) {
      responses.push([new URL(response.url()).pathname, response.status()]);
    }
  });
  await page.goto(app.baseUrl);
  assert.equal(responses.length, 0, 'no collector script before opt-in');
  const configure = () => page.getByRole('button', { name: 'הגדרות מדידת שימוש' }).click();
  const save = () => page.getByRole('button', { name: 'שמירה', exact: true }).click();
  const allow = async (choice) => {
    await configure();
    await page.getByRole('radio', { name: choice }).check();
    await page.getByRole('checkbox').check();
    await save();
    await page.waitForFunction(() => window.umami?.getSession().cache, null, { timeout: 8000 }).catch(error => {
      console.error('Collector requests', responses);
      throw error;
    });
  };

  await allow('מדידת פעולות ותקלות');
  assert.equal(responses.some(([path]) => path === '/recorder.js'), false);
  await page.goto(`${app.baseUrl}/booking?privacy_canary=${sentinel}`);
  await page.waitForFunction(() => window.umami?.getSession().cache);
  const capturedError = page.waitForResponse(response => response.url().endsWith('/api/send') &&
    response.request().postDataJSON()?.type === 'error');
  await page.evaluate(value => { setTimeout(() => { throw new TypeError(value); }); }, sentinel);
  await capturedError;
  const error = payloads.find(data => data.type === 'error')?.payload;
  assert.equal(error?.url, '/booking');
  assert.equal(error?.message, 'TypeError');
  assert.equal(error?.stack, '');

  await page.goto(app.baseUrl);
  await page.evaluate(() => localStorage.setItem('student_slug', 'private-synthetic-student-slug'));
  await allow('מדידה וגם הקלטה מוסווית ומפת לחיצות בדף הבית');
  await page.waitForResponse(response => response.request().postDataJSON()?.type === 'record');
  await page.evaluate(value => {
    const form = document.createElement('form');
    const input = document.createElement('input');
    input.value = value;
    form.append(input);
    document.body.append(form);
  }, sentinel);
  await page.getByRole('button', { name: 'פתיחת תפריט' }).click();
  await page.locator('#site-menu [href*="private-synthetic-student-slug"]').waitFor();
  await page.locator('#site-menu').getByRole('button', { name: 'סגירה', exact: true }).click();
  // Let the recorder sample both a click and scrolling on the public page.
  await page.locator('h1').first().click();
  await page.mouse.wheel(0, 350);
  await page.waitForResponse(response => response.request().postDataJSON()?.type === 'heatmap', { timeout: 15_000 });
  const rejected = await page.evaluate(async () => {
    const setting = localStorage.getItem('meabeclick.analytics.v1');
    localStorage.removeItem('meabeclick.analytics.v1');
    const optedOut = await fetch('/product-analytics/api/record', { method: 'POST' });
    localStorage.setItem('meabeclick.analytics.v1', setting);
    history.replaceState(history.state, '', '/#private');
    const urlChanged = await fetch('/product-analytics/api/record', { method: 'POST' });
    history.replaceState(history.state, '', '/');
    return [optedOut.status, urlChanged.status];
  });
  assert.deepEqual(rejected, [204, 204], 'recorder transport rejects withdrawal and changed URL');
  const navigation = page.waitForNavigation({ url: '**/booking' });
  await page.locator('.hero-book').click();
  await navigation;
  assert.equal(await page.locator('script[src*="recorder.js"]').count(), 0);

  let starts = '2030-06-05T07:00:00.000Z';
  await context.route('**/api/availability?*', route => route.fulfill({ json: {
    calendarConnected: true, calendarFailures: 0, slots: [{
      start: starts, end: new Date(Date.parse(starts) + 90 * 60_000).toISOString(),
      dateLabel: 'יום לבדיקה', timeLabel: '10:00',
    }],
  } }));
  async function chooseSlot() {
    await page.waitForFunction(() => window.umami?.getSession().cache);
    await page.locator('.dur-card', { hasText: '90 דקות' }).click();
    await page.getByRole('button', { name: /^המשך עם/ }).click();
    await page.locator('.slot', { hasText: '10:00' }).first().click();
    return page.getByRole('dialog');
  }
  async function book(dialog) {
    const success = page.waitForResponse(response => response.url().endsWith('/api/book') &&
      response.request().method() === 'POST');
    await dialog.locator('.sheet-foot .btn-primary').click();
    const result = await success;
    assert.equal(result.status(), 200);
    await page.locator('#confirmation-title').waitFor();
    return result.json();
  }

  const guest = await chooseSlot();
  await guest.locator('.who-card', { hasText: 'הילד/ה שלי' }).click();
  await guest.locator('#inp-name').fill('נועה בדיקה');
  await guest.locator('#inp-level').selectOption('כיתה י');
  await guest.locator('.who-card', { hasText: 'אונליין' }).click();
  await guest.locator('.sheet-foot .btn-primary').click();
  await guest.locator('#inp-email').fill(sentinel);
  await guest.locator('#inp-phone').fill('0501234567');
  const firstBooking = await book(guest);
  assert.equal(firstBooking.accountCreated, true);
  const share = await context.request.post(`${app.baseUrl}/api/student-link`, { data: { code: firstBooking.portal.code } });
  const child = await familySession((await share.json()).link);
  const [childName, childCookie] = child.split('=');
  const childContext = await browser.newContext();
  await childContext.addCookies([{ name: childName, value: childCookie, url: app.baseUrl }]);
  await childContext.addInitScript(() => {
    localStorage.setItem('meabeclick.analytics.v1', `replay:${Date.now() + 60_000}`);
  });
  const childPage = await childContext.newPage();
  let childRequests = 0;
  childPage.on('request', request => { if (request.url().includes('/product-analytics/')) childRequests++; });
  await childPage.goto(app.baseUrl, { waitUntil: 'networkidle' });
  assert.equal(childRequests, 0, 'known student stays excluded even with a cached adult preference');
  assert.equal(await childPage.getByRole('button', { name: 'הגדרות מדידת שימוש' }).count(), 0);
  await childContext.close();
  await page.getByRole('button', { name: 'לא', exact: true }).click();

  starts = '2030-06-06T07:00:00.000Z';
  await page.goto(`${app.baseUrl}/booking`);
  const returning = await chooseSlot();
  await returning.locator('.pick-card', { hasText: 'נועה בדיקה' }).click();
  await returning.locator('.who-card', { hasText: 'אונליין' }).click();
  await returning.locator('.sheet-foot .btn-primary').click();
  assert.equal((await book(returning)).repeatBooking, true);

  await page.goto(`${app.baseUrl}/app/parent`);
  await page.waitForFunction(() => window.umami?.getSession().cache);
  await page.getByRole('button', { name: 'תשלומים', exact: true }).click();
  const claim = page.getByRole('button', { name: 'שילמתי' }).first();
  await claim.click();
  await page.getByText('ממתין לאישור', { exact: true }).first().waitFor();
  for (const name of ['registration_completed', 'booking_submitted', 'booking_completed',
    'repeat_booking_completed', 'feedback_booking_difficult', 'payment_viewed', 'payment_claim_submitted']) {
    assert.ok(payloads.some(data => data.payload.name === name), name);
  }

  await configure();
  await page.getByRole('radio', { name: 'ללא מדידה' }).check();
  await save();
  await page.waitForLoadState('networkidle');
  const requestsAfterWithdrawal = responses.length;
  await page.goto(app.baseUrl);
  await page.waitForLoadState('networkidle');
  assert.equal(responses.length, requestsAfterWithdrawal);

  assert.ok(responses.every(([, status]) => status === 200 || status === 204), JSON.stringify(responses));
  for (const value of [sentinel, 'נועה בדיקה', '0501234567', 'privacy_canary', 'private-synthetic-student-slug']) {
    assert.ok(!JSON.stringify(payloads).includes(value), 'no private query strings, errors or inputs sent');
  }
  console.log(JSON.stringify({ requestTypes: [...new Set(payloads.map(data => data.type))], responses: responses.length }));
} finally {
  await browser.close();
  await app.stop();
}
