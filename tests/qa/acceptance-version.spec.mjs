// U6: a report binds to the exact deck version the tutor confirmed. When the
// private draft changes after the page was opened, the stale confirmation is
// refused and nothing is filed; the refreshed version can then be confirmed.
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { familySession } from '../characterization/harness.mjs';
import { nativeLesson } from '../characterization/report-native-fixture.mjs';

test('learning: a report confirmed against a stale deck version is refused, the current one files once', async ({ browser }, info) => {
  const lesson = await nativeLesson();
  // This spec runs its own server, so it repeats the shared fixture's runtime check.
  if (process.env.MEABECLICK_TEST_RUNTIME === 'next') {
    expect(await (await fetch(lesson.baseUrl + '/')).text(), 'Next.js runtime').toContain('/_next/static/');
  }
  const contexts = [];
  const errors = [];
  const open = async cookie => {
    const context = await browser.newContext({ viewport: info.project.use.viewport, locale: 'he-IL', reducedMotion: 'reduce' });
    contexts.push(context);
    await context.route(url => !url.href.startsWith(lesson.baseUrl), route => route.fulfill({ status: 200, contentType: 'text/plain', body: '' }));
    const [name, ...value] = cookie.split('=');
    await context.addCookies([{ name, value: value.join('='), url: lesson.baseUrl, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    return page;
  };
  const filed = () => lesson.db.prepare('SELECT count(*) AS n FROM lesson_reports WHERE booking_id = ?').get(lesson.bookingId).n;
  try {
    const page = await open(lesson.cookie);
    const report = `${lesson.baseUrl}/app/report/${lesson.bookingId}`;
    await page.goto(report);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('main')).toContainText('גרסה 5');
    await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();

    // The private draft is edited after the tutor reviewed version 5.
    const deck = JSON.parse(readFileSync(lesson.slidesPath, 'utf8'));
    writeFileSync(lesson.slidesPath, JSON.stringify({ ...deck, version: '6', modifiedTime: '2026-07-02T10:00:00Z' }));
    const refused = page.waitForResponse(response => new URL(response.url()).pathname === '/api/reports' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'שליחת הדיווח' }).click();
    expect((await refused).status()).toBe(409);
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(report);
    expect(filed()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await info.attach('stale-version-refused', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

    await page.reload();
    await expect(page.getByRole('main')).toContainText('גרסה 6');
    await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    const accepted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/reports' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'שליחת הדיווח' }).click();
    expect((await accepted).status()).toBe(200);
    await page.waitForURL(/\/app\/plan\//);
    expect(filed()).toBe(1);

    // The report page stays tutor-only.
    const issued = await fetch(`${lesson.baseUrl}/api/students/${lesson.booked.portal.code}/link`, {
      method: 'POST', headers: { Cookie: lesson.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'account' }),
    });
    expect(issued.status).toBe(200);
    const family = await open(await familySession((await issued.json()).link));
    await family.goto(report);
    await expect(family).not.toHaveURL(report);
    await expect(family.getByText('גרסה 6')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await Promise.allSettled(contexts.map(context => context.close()));
    await lesson.cleanup();
  }
});
