import { chromium } from 'playwright-core';
import { startNextBrowserFrontend } from './next-browser-frontend.mjs';

export const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : chromium.executablePath()),
  headless: true,
});
export const pageErrors = [];
let nextShutdown;

export async function openTutor(lesson, viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  await context.route('https://fonts.googleapis.com/**', route => route.abort());
  if (process.env.NEXT_REPORT) {
    await nextShutdown;
    const frontend = await startNextBrowserFrontend(lesson.baseUrl);
    // Every tutor page comes from Next; the backend keeps only the API. The
    // retired Svelte dashboard, report and plan pages are gone.
    await context.route('**/*', route => frontend.handle(route, pathname => pathname.startsWith('/app/')));
    context.once('close', () => { nextShutdown = frontend.stop(); });
  }
  const [name, ...value] = lesson.cookie.split('=');
  await context.addCookies([{ name, value: value.join('='), url: lesson.baseUrl, httpOnly: true, sameSite: 'Lax' }]);
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  return { context, page };
}

export const isFiling = request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/reports';

/** Cache the response before releasing it to the page, which can immediately
 * navigate cross-runtime and discard Chromium's network response buffer. */
export async function fileReport(page, button) {
  let result;
  await page.route('**/api/reports', async route => {
    const response = await route.fetch();
    result = { ok: response.ok(), body: await response.text(), request: route.request().postDataJSON() };
    await route.fulfill({ response });
  }, { times: 1 });
  await Promise.all([page.waitForResponse(response => isFiling(response.request())), button.click()]);
  return result;
}

/** Counts the report POSTs the page sends, so "one confirmation" is checked on the wire. */
export function countFilings(page) {
  const seen = { n: 0 };
  page.on('request', request => { if (isFiling(request)) seen.n++; });
  return seen;
}

export async function openReport(page, lesson) {
  await page.goto(`${lesson.baseUrl}/app/report/${lesson.bookingId}`);
  await page.getByRole('heading', { level: 1 }).waitFor();
}

export const submitButton = page => page.getByRole('button', { name: 'שליחת הדיווח' });
