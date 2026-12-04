import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { PLANS, formatPrice } from '../../src/lib/plans.ts';

const base = process.env.NEXT_PREVIEW_URL ?? 'http://localhost:3001';
const evidence = process.env.NEXT_PUBLIC_EVIDENCE_DIR;
const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined);
const browser = await chromium.launch({ executablePath });

if (evidence) mkdirSync(evidence, { recursive: true });

function eventResponse(page, event, target) {
  return page.waitForResponse(response => {
    const request = response.request();
    if (new URL(request.url()).pathname !== '/api/events' || request.method() !== 'POST') return false;
    const body = request.postDataJSON();
    return body?.event === event && body?.target === target;
  });
}

try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    // Chromium does not expose Blob beacon bodies to Playwright. Exercise
    // the shared client's keepalive fallback so the funnel payload is visible.
    await context.addInitScript(() => Object.defineProperty(navigator, 'sendBeacon', { value: undefined }));
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    const visitResponse = eventResponse(page, 'landing_visit');
    await page.goto(`${base}/?utm_source=next-public-check`);
    const visit = await visitResponse;
    assert.equal(visit.status(), 204);
    const visitBody = visit.request().postDataJSON();
    assert.equal(visitBody.utm.source, 'next-public-check');
    assert.match(visitBody.visitorId, /^[\da-f-]{36}$/i);
    assert.equal(await page.locator('html').getAttribute('lang'), 'he');
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
    assert.equal(await page.title(), 'מאה בקליק — שיעורים פרטיים במתמטיקה');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
    assert.ok(await page.locator('#hero img').first().evaluate(image => image.complete && image.naturalWidth > 0));
    if (evidence) await page.screenshot({ path: join(evidence, `homepage-${viewport.width}.png`) });

    const tutor = page.getByRole('button', { name: 'הכירו את ניקול', exact: true });
    await tutor.focus();
    await page.keyboard.press('Enter');
    const bio = page.getByRole('dialog', { name: /ניקול/ });
    await bio.waitFor();
    const bounds = await bio.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width);
    await page.keyboard.press('Escape');
    await bio.waitFor({ state: 'hidden' });
    assert.ok(await tutor.evaluate(button => button === document.activeElement));

    await page.getByRole('button', { name: 'פתיחת תפריט' }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'תעריף', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    for (const plan of PLANS) {
      const priceCard = page.locator('#pricing article').filter({ has: page.getByRole('heading', { name: plan.name, exact: true }) });
      const text = await priceCard.innerText();
      assert.ok(text.includes(formatPrice(plan.shekels)));
      assert.ok(text.includes(plan.duration));
    }
    const faq = page.getByText('מה משך השיעור?', { exact: false });
    await faq.click();
    for (const plan of PLANS) assert.ok((await faq.locator('..').innerText()).includes(plan.duration));

    if (evidence) {
      await page.locator('#pricing').scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(evidence, `pricing-${viewport.width}.png`) });
    }

    const booking = page.locator('#signup-button').getByRole('link', { name: 'בדקו מועד לשיעור' });
    assert.equal(await booking.getAttribute('href'), '/booking');
    // Keep the page alive until Playwright has observed the keepalive request.
    await booking.evaluate(link => link.addEventListener('click', event => event.preventDefault(), { once: true }));
    const clickResponse = eventResponse(page, 'cta_click', 'booking');
    await booking.click();
    assert.equal((await clickResponse).request().postDataJSON().visitorId, visitBody.visitorId);

    await page.goto(base);
    await page.getByRole('link', { name: 'להתנסות בחידון לדוגמה' }).click();
    assert.equal(new URL(page.url()).pathname, '/sample-game');
    const firstQuestion = page.locator('[data-round="0"]');
    await firstQuestion.locator('[data-choice="0"]').click();
    await firstQuestion.locator('[data-task-action="attempt"]').click();
    await firstQuestion.locator('[data-task-feedback][data-result="correct"]').waitFor();

    await page.goto(base);
    for (const [name, slug] of [['תקנון', 'terms'], ['מדיניות פרטיות', 'privacy']]) {
      await page.getByRole('navigation', { name: 'מסמכים משפטיים' }).getByRole('link', { name, exact: true }).click();
      assert.equal(new URL(page.url()).pathname, `/${slug}`);
      const migrated = await page.locator('main').innerText();
      assert.ok(migrated.includes('ניקול ניסימוב'));
      if (process.env.LEGACY_PUBLIC_URL) {
        await page.goto(`${process.env.LEGACY_PUBLIC_URL}/${slug}`);
        const legacy = await page.locator('main').innerText();
        const normalize = text => text.replace(/\s+/g, ' ').trim();
        assert.equal(normalize(migrated), normalize(legacy), `legal copy at /${slug}`);
      }
      await page.goto(base);
    }

    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Public Next.js journey passed at ${viewport.width}×${viewport.height}`);
  }
} finally {
  await browser.close();
}
