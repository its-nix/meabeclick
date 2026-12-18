// Run against a dedicated Umami test website with both sampling rates set to 1.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { familySession, startServer } from '../characterization/harness.mjs';
import { startNextBrowserFrontend } from './next-browser-frontend.mjs';
import { startFakeProductAnalytics } from './fake-product-analytics.mjs';
import { bookableSlot } from '../booking-slot.mjs';

const fake = process.env.PRODUCT_ANALYTICS_FAKE === '1' ? await startFakeProductAnalytics() : undefined;
const website = fake ? '930a77dd-bd9c-4857-b564-f62956a4ef82' : process.env.PRODUCT_ANALYTICS_TEST_WEBSITE_ID;
const umami = fake?.url ?? process.env.PRODUCT_ANALYTICS_TEST_URL;
assert.ok(website && umami, 'Set the dedicated test website ID and private Umami URL');
const app = await startServer({ env: {
  PRODUCT_ANALYTICS_WEBSITE_ID: website, PRODUCT_ANALYTICS_INTERNAL_URL: umami,
}, fakeGoogle: true, fakeMail: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined });
const nextRoutes = new Set(['/', '/booking', '/confirm-booking', '/onboarding', '/app/parent', '/privacy']);
const isNext = !!process.env.NEXT_PRODUCT_ANALYTICS || process.env.MEABECLICK_TEST_RUNTIME === 'next';
let frontend;
const sentinel = 'synthetic-private@example.invalid';
const payloads = [];
const responses = [];

function sentinelPaths(value, sentinel, path = []) {
  if (typeof value === 'string' && value.includes(sentinel)) return [path.join('.')];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => sentinelPaths(child, sentinel, [...path, key]));
}

try {
  frontend = process.env.NEXT_PRODUCT_ANALYTICS ? await startNextBrowserFrontend(app.baseUrl) : undefined;
  const nextPages = context => frontend && context.route('**/*', route => frontend.handle(route, path => nextRoutes.has(path)));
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
  await nextPages(context);

  const page = await context.newPage();
  context.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/product-analytics/')) payloads.push(request.postDataJSON());
  });
  context.on('response', response => {
    if (response.request().method() === 'POST' && response.url().includes('/product-analytics/')) {
      responses.push([new URL(response.url()).pathname, response.status()]);
      if (response.status() >= 400) {
        const { type, payload } = response.request().postDataJSON() ?? {};
        const events = payload?.events;
        console.error('Collector response', response.status(), type, Array.isArray(events) ? events.length : undefined);
      }
    }
  });
  await page.goto(app.baseUrl);
  assert.equal(responses.length, 0, 'no collector script before opt-in');
  for (const [property, value] of [['doNotTrack', '1'], ['globalPrivacyControl', true]]) {
    const optedOut = await browser.newContext();
    await nextPages(optedOut);
    await optedOut.addInitScript(({ property, value }) => {
      Object.defineProperty(navigator, property, { value });
      localStorage.setItem('meabeclick.analytics.v1', `replay:${Date.now() + 60_000}`);
    }, { property, value });
    const protectedPage = await optedOut.newPage();
    let collected = false;
    protectedPage.on('request', request => { collected ||= request.url().includes('/product-analytics/'); });
    await protectedPage.goto(app.baseUrl, { waitUntil: 'networkidle' });
    assert.equal(collected, false, property + ' overrides saved consent');
    await optedOut.close();
  }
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
  const hero = page.locator(isNext ? '#hero a[href="/booking"]' : '.hero-book');
  assert.notEqual(await hero.getAttribute('data-ux-rage'), null);
  await hero.evaluate(element => element.addEventListener('click', event => event.preventDefault()));
  const rage = page.waitForRequest(request => request.url().endsWith('/api/send') &&
    request.postDataJSON()?.payload.name === 'rage_click');
  for (let click = 0; click < 3; click++) await hero.click();
  await rage;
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
  await page.locator('#site-menu').getByRole('button', { name: isNext ? 'סגירת תפריט' : 'סגירה', exact: true }).click();
  // Let the recorder sample both a click and scrolling on the public page.
  await page.locator('h1').first().click();
  const heatmap = page.waitForResponse(response => response.request().postDataJSON()?.type === 'heatmap', { timeout: 15_000 });
  await page.mouse.wheel(0, 350);
  await heatmap;
  const rejected = await page.evaluate(async () => {
    const setting = localStorage.getItem('meabeclick.analytics.v1');
    localStorage.removeItem('meabeclick.analytics.v1');
    const optedOut = await fetch('/product-analytics/api/record', { method: 'POST' });
    localStorage.setItem('meabeclick.analytics.v1', setting);
    history.replaceState(history.state, '', '/#private-analytics-fragment');
    const urlChanged = await fetch('/product-analytics/api/record', { method: 'POST' });
    history.replaceState(history.state, '', '/');
    return [optedOut.status, urlChanged.status];
  });
  assert.deepEqual(rejected, [204, 204], 'recorder transport rejects withdrawal and changed URL');
  const navigation = page.waitForNavigation({ url: '**/booking' });
  await page.locator(isNext ? '#hero a[href="/booking"]' : '.hero-book').click();
  await navigation;
  assert.equal(await page.locator('script[src*="recorder.js"]').count(), 0);

  let starts = bookableSlot({ day: 1, hour: 10, minutes: 90 }).start;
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
  // The sheet moves focus to the email field a frame after this step opens; text typed before that can be lost.
  await guest.locator('#inp-email:focus').waitFor();
  await guest.locator('#inp-email').fill(sentinel);
  await guest.locator('#inp-phone').fill('0501234567');
  const firstBooking = await book(guest);
  assert.equal(firstBooking.accountCreated, true);
  const share = await context.request.post(`${app.baseUrl}/api/student-link`, { data: { code: firstBooking.portal.code } });
  const child = await familySession((await share.json()).link);
  const [childName, childCookie] = child.split('=');
  const childContext = await browser.newContext();
  await nextPages(childContext);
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

  starts = bookableSlot({ day: 2, hour: 10, minutes: 90 }).start;
  await page.goto(`${app.baseUrl}/booking`);
  const returning = await chooseSlot();
  await returning.locator('.pick-card', { hasText: 'נועה בדיקה' }).click();
  await returning.locator('.who-card', { hasText: 'אונליין' }).click();
  await returning.locator('.sheet-foot .btn-primary').click();
  assert.equal((await book(returning)).repeatBooking, true);

  await page.goto(`${app.baseUrl}/app/parent`);
  await page.waitForFunction(() => window.umami?.getSession().cache);
  await page.getByRole(isNext ? 'link' : 'button', { name: 'תשלומים', exact: true }).click();
  await page.waitForFunction(() => window.umami?.getSession().cache);
  const claim = page.getByRole('button', { name: 'שילמתי' }).first();
  await claim.click();
  await page.getByText('ממתין לאישור', { exact: true }).first().waitFor();
  for (const name of ['registration_completed', 'booking_submitted', 'booking_completed',
    'repeat_booking_completed', 'feedback_booking_difficult', 'payment_viewed', 'payment_claim_submitted']) {
    assert.ok(payloads.some(data => data.payload.name === name), name);
  }

  if (isNext) {
    const seen = name => payloads.filter(data => data.payload.name === name).length;
    const beforeFallback = seen('booking_completed');
    const beforeRegistration = seen('registration_completed');
    starts = bookableSlot({ day: 3, hour: 10, minutes: 90 }).start;
    await page.goto(app.baseUrl + '/booking');
    const fallback = await chooseSlot();
    await fallback.locator('.pick-card', { hasText: 'נועה בדיקה' }).click();
    await fallback.locator('.who-card', { hasText: 'אונליין' }).click();
    await fallback.locator('.sheet-foot .btn-primary').click();
    await page.route('**/api/book', route => route.fulfill({
      json: { fallback: true, pending: true, accountCreated: true },
    }), { times: 1 });
    await book(fallback);
    await page.getByRole('heading', { name: 'היה לכם קל להזמין?' }).waitFor();
    await page.waitForLoadState('networkidle');
    assert.equal(seen('booking_completed'), beforeFallback + 1);
    assert.equal(seen('registration_completed'), beforeRegistration + 1);

    const hold = await fetch(app.baseUrl + '/api/book', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'תלמידת אישור בדיקה', subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567',
        email: sentinel, durationMin: 90, ...bookableSlot({ day: 3, hour: 14, minutes: 90 }),
      }),
    });
    assert.equal((await hold.json()).awaitingConfirmation, true);
    const email = app.mail().find(message => message.to === sentinel && message.text.includes('/confirm-booking?t='));
    const link = email?.text.match(/https?:\/\/[^\s]+\/confirm-booking\?t=[^\s]+/)?.[0];
    assert.ok(link, 'the fixture sent the confirmation link');
    const stale = await context.newPage();
    for (const tab of [page, stale]) {
      await tab.goto(link);
      await tab.waitForFunction(() => window.umami?.getSession().cache);
    }
    const beforeConfirmation = seen('booking_completed');
    for (const [index, tab] of [page, stale].entries()) {
      const result = tab.waitForResponse(response => response.url().endsWith('/api/book'));
      await tab.getByRole('button', { name: isNext ? 'כן, לאשר את השיעור' : 'כן, זה אנחנו — לאשר', exact: true }).click();
      assert.equal(Boolean((await result).headers()['x-booking-replayed']), index === 1);
      await tab.waitForURL(/\/portal|\/booking\/questions\/|\/app\/(?:parent|student)/);
    }
    assert.equal(seen('booking_completed'), beforeConfirmation + 1, 'a stale confirmation does not duplicate completion');
    await stale.close();
    await page.goto(app.baseUrl + '/app/parent');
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
  for (const [value, source] of [[sentinel, 'synthetic email'], ['נועה בדיקה', 'student name'],
    ['0501234567', 'phone'], ['privacy_canary', 'query parameter'], ['private-synthetic-student-slug', 'student link'],
    ['private-analytics-fragment', 'URL fragment']]) {
    const matchingTypes = payloads.flatMap(payload => sentinelPaths(payload, value).map(path => `${payload.type}:${path}`));
    assert.deepEqual(matchingTypes, [], `${source} excluded from collector requests`);
  }
  console.log(JSON.stringify({ requestTypes: [...new Set(payloads.map(data => data.type))], responses: responses.length }));
} finally {
  await browser.close();
  await frontend?.stop();
  await app.stop();
  await fake?.stop();
}
