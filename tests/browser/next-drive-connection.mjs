import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startServer, login } from '../characterization/harness.mjs';
import { startNextBrowserFrontend } from './next-browser-frontend.mjs';

// Build both applications before running this browser test. Google calls use a fake provider.
const directory = await mkdtemp(join(tmpdir(), 'next-drive-smoke-'));
const workspacePath = join(directory, 'workspace.json');
const learningFolderId = 'learning12345';
const connectionPath = '/app/library/connection';
let server;
let frontend;
let browser;
let proxy;

try {
  await writeFile(workspacePath, JSON.stringify({
    version: 1, ownerEmail: 'owner@example.com', projectFolderId: 'project12345', learningFolderId,
    spreadsheetId: 'spreadsheet12345', templatesFolderId: 'templates12345', libraryFolderId: 'library12345',
    studentsFolderId: 'students12345', reviewFolderId: 'review12345',
    studentProfileTemplateId: 'profile12345', lessonBriefTemplateId: 'brief12345',
  }));
  proxy = createServer((incoming, outgoing) => {
    const { pathname } = new URL(incoming.url, origin);
    const isFrontend = pathname === connectionPath || pathname.startsWith('/_next/');
    const upstream = request(new URL(incoming.url, isFrontend ? frontend.base : server.baseUrl), {
      method: incoming.method, headers: incoming.headers,
    }, response => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error', error => outgoing.writeHead(502).end(error.message));
    incoming.pipe(upstream);
  });
  await new Promise((resolve, reject) => proxy.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  server = await startServer({ fakeGoogle: true, env: {
    ORIGIN: origin, SITE_URL: origin,
    LEARNING_GOOGLE_CLIENT_ID: 'synthetic-learning-client', LEARNING_GOOGLE_CLIENT_SECRET: 'synthetic-learning-secret',
    LEARNING_GOOGLE_WORKSPACE_FILE: workspacePath, LEARNING_GOOGLE_TOKEN_KEY: 'ab'.repeat(32),
  } });
  frontend = await startNextBrowserFrontend(server.baseUrl);
  const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined);
  browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const cookie = await login(origin);
  const [name, ...value] = cookie.split('=');
  await context.addCookies([{ name, value: value.join('='), url: origin, httpOnly: true, sameSite: 'Lax' }]);

  let consent;
  await context.route('https://accounts.google.com/**', route => {
    consent = new URL(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Fake consent</h1>' });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10_000);
  const connectionUrl = origin + connectionPath;
  const original = await page.goto(connectionUrl, { waitUntil: 'networkidle' });
  assert.match(await original.text(), /\/_next\/static/);
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  const suspendedResponse = Promise.withResolvers();
  await page.route('**/api/frontend/library/connection?action=connect', async route => {
    await suspendedResponse.promise;
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'שגיאה לדוגמה' }) });
  }, { times: 1 });
  const connect = page.getByRole('button', { name: 'חיבור עם Google' });
  await connect.click();
  try {
    const pending = page.getByRole('button', { name: 'מתחברים ל־Google…' });
    await pending.waitFor();
    assert.equal(await pending.isDisabled(), true);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await connect.waitFor();
    assert.equal(await connect.isEnabled(), true, 'the restored controls unlock before any response');
  } finally {
    suspendedResponse.resolve();
  }
  await page.getByRole('alert').getByText('שגיאה לדוגמה').waitFor();
  assert.equal(page.url(), connectionUrl);

  const [consentResponse] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('?action=connect')),
    connect.click(),
  ]);
  assert.equal(consentResponse.status(), 200);
  await page.getByRole('heading', { name: 'Fake consent' }).waitFor();
  assert.equal(consent.origin, 'https://accounts.google.com');
  await page.goBack();
  assert.equal(page.url(), connectionUrl);
  await connect.click();
  await page.getByRole('heading', { name: 'Fake consent' }).waitFor();

  const callback = new URL('/auth/google/callback', origin);
  callback.search = new URLSearchParams({
    state: consent.searchParams.get('state'), code: 'learning.synthetic-code', picked_file_ids: learningFolderId,
  });
  await page.goto(callback.href, { waitUntil: 'networkidle' });
  const verified = page.getByRole('heading', { name: 'מרחב הלמידה עבר בדיקה' });
  await verified.waitFor();
  const [verifyResponse] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('?action=verify')),
    page.waitForEvent('load'),
    page.getByRole('button', { name: 'בדיקת החיבור עכשיו' }).click(),
  ]);
  assert.equal(verifyResponse.status(), 200);
  assert.equal(page.url(), connectionUrl);
  await verified.waitFor();
  assert.deepEqual(errors, []);
  console.log('Next.js Drive mobile verification passed.');
} finally {
  await browser?.close();
  if (proxy) await new Promise(resolve => proxy.close(resolve));
  await frontend?.stop();
  await server?.stop();
  await rm(directory, { recursive: true, force: true });
}
