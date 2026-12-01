import { chromium } from 'playwright-core';

export const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : chromium.executablePath()),
  headless: true,
});
export const pageErrors = [];

export async function openTutor(lesson, viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  await context.route('https://fonts.googleapis.com/**', route => route.abort());
  const [name, ...value] = lesson.cookie.split('=');
  await context.addCookies([{ name, value: value.join('='), url: lesson.baseUrl, httpOnly: true, sameSite: 'Lax' }]);
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  return { context, page };
}

export const isFiling = request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/reports';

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
