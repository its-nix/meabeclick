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
    const mobile = viewport.width === 390;
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce', hasTouch: mobile, colorScheme: 'dark' });
    // Chromium does not expose Blob beacon bodies to Playwright. Exercise
    // the shared client's keepalive fallback so the funnel payload is visible.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'sendBeacon', { value: undefined });
      if (window === window.top) localStorage.setItem('meabeclick.analytics.v1', `replay:${Date.now() + 60_000}`);
    });
    await context.addCookies([{ url: base, name: 'maab_analytics_v1', value: 'replay' }]);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    const optionalRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (new URL(request.url()).pathname.startsWith('/product-analytics/')) optionalRequests.push(request.url());
    });

    const visitResponse = eventResponse(page, 'landing_visit');
    await page.goto(`${base}/?utm_source=next-public-check`);
    const visit = await visitResponse;
    assert.equal(visit.status(), 204);
    const visitBody = visit.request().postDataJSON();
    assert.equal(visitBody.utm.source, 'next-public-check');
    assert.match(visitBody.visitorId, /^[\da-f-]{36}$/i);
    assert.equal(await page.locator('html').getAttribute('lang'), 'he');
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light', 'new visits use light mode even with a dark OS');
    assert.equal(await page.title(), 'מאה בקליק — שיעורים פרטיים במתמטיקה');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
    assert.ok(await page.locator('#hero img').first().evaluate(image => image.complete && image.naturalWidth > 0));
    if (evidence) await page.screenshot({ path: join(evidence, `homepage-${viewport.width}.png`) });

    if (mobile) {
      const canvas = page.locator('.notebook-background canvas');
      await canvas.waitFor();
      await page.waitForLoadState('networkidle');
      const warped = page.locator('.notebook-background[data-warp]');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.touchscreen.tap(5, 135);
      const inkAt = x => page.waitForFunction((x) => {
        const surface = document.querySelector('.notebook-background canvas');
        const scale = surface.width / surface.clientWidth;
        const ctx = surface.getContext('2d');
        const alpha = col => ctx.getImageData(Math.round(col * scale), Math.round(132 * scale), 1, 1).data[3];
        return alpha(x) ? [alpha(x), alpha(220)] : false;
      }, x);
      await inkAt(12);
      const [near, far] = await (await inkAt(84)).jsonValue();
      assert.ok(near <= 32 && far === 0, 'the ripple stays faint and local');
      const noInk = surface => !surface.getContext('2d').getImageData(0, 115, 150, 35).data.some(
        (value, index) => index % 4 === 3 && value > 0,
      );
      await page.waitForFunction(noInk, await canvas.elementHandle());
      await page.mouse.move(5, 135);
      await page.mouse.down();
      await page.mouse.move(70, 135);
      await page.mouse.up();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await canvas.evaluate(noInk), 'a drag leaves the grid still');
      await page.evaluate(() => scrollTo(0, 360));
      await warped.waitFor({ state: 'attached' });
      const hasInk = await canvas.evaluate(surface => surface.getContext('2d').getImageData(0, 0, 72, 72).data.some(
        (value, index) => index % 4 === 3 && value > 0,
      ));
      assert.ok(hasInk, 'the scrolled grid paints bent lines');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await warped.waitFor({ state: 'detached' });
      await page.touchscreen.tap(5, 135);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await canvas.evaluate(noInk), 'reduced motion suppresses tap ripples');
      await page.emulateMedia({ forcedColors: 'active' });
      await canvas.waitFor({ state: 'hidden' });
      await page.emulateMedia({ forcedColors: 'none' });
      await page.evaluate(() => scrollTo(0, 0));
    }

    const menuButton = page.getByRole('button', { name: 'פתיחת תפריט' });
    const menu = page.getByRole('dialog', { name: 'תפריט', exact: true });
    assert.equal(await page.getByRole('switch', { name: 'מצב כהה' }).count(), 0, 'the switch is inside the closed menu');
    await menuButton.focus();
    await page.keyboard.press('Enter');
    const theme = menu.getByRole('switch', { name: 'מצב כהה' });
    await theme.focus();
    await page.keyboard.press('Space');
    assert.equal(await theme.getAttribute('aria-checked'), 'true');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#191919');
    await page.reload();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.equal(await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), 'rgb(25, 25, 25)');
    if (evidence) await page.screenshot({ path: join(evidence, `dark-${viewport.width}.png`) });
    await menuButton.click();
    assert.equal(await theme.getAttribute('aria-checked'), 'true');
    await theme.click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    assert.ok(await menuButton.evaluate(button => button === document.activeElement));

    const orbit = page.locator('#hero [data-orbit]');
    await orbit.scrollIntoViewIfNeeded();
    const orbitIcons = await orbit.locator('img').all();
    assert.equal(orbitIcons.length, 3);
    for (const icon of orbitIcons) {
      assert.ok(await icon.evaluate(async image => {
        await image.decode();
        return image.naturalWidth > 0 && getComputedStyle(image).animationName === 'none';
      }), 'reduced motion keeps the 3D artwork still');
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const pause = page.getByRole('button', { name: 'השהיית תנועת האיורים' });
    await pause.focus();
    await page.keyboard.press('Space');
    const resume = page.getByRole('button', { name: 'הפעלת תנועת האיורים' });
    await resume.waitFor();
    await orbitIcons[0].evaluate(async image => { await image.getAnimations()[0].ready; });
    const offset = () => orbitIcons[0].evaluate(image => getComputedStyle(image).offsetDistance);
    const pausedPosition = await offset();
    await orbitIcons[0].evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await offset(), pausedPosition);
    await resume.click();
    await page.waitForFunction(previous => getComputedStyle(document.querySelector('[data-orbit] img')).offsetDistance !== previous, pausedPosition);
    if (evidence) await page.screenshot({ path: join(evidence, `orbit-${viewport.width}.png`) });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => scrollTo(0, 0));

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
    const contact = page.locator('#signup-button').getByRole('link', { name: /וואטסאפ/ });
    assert.match(await contact.getAttribute('href'), /^https:\/\/wa\.me\//);
    assert.equal(await contact.innerText(), '');
    const backToTop = page.getByRole('link', { name: 'חזרה לראש' });
    await backToTop.waitFor();
    assert.equal(await page.locator('#signup-button').getByRole('link', { name: 'חזרה לראש' }).count(), 0);
    assert.ok((await backToTop.boundingBox()).y < (await booking.boundingBox()).y);
    assert.equal(await booking.getAttribute('href'), '/booking');
    // Keep the page alive until Playwright has observed the keepalive request.
    await booking.evaluate(link => link.addEventListener('click', event => event.preventDefault(), { once: true }));
    const clickResponse = eventResponse(page, 'cta_click', 'booking');
    await booking.click();
    assert.equal((await clickResponse).request().postDataJSON().visitorId, visitBody.visitorId);

    await page.goto(base);
    const subjects = page.locator('#subjects');
    await subjects.scrollIntoViewIfNeeded();
    const subjectIcons = subjects.locator('img');
    assert.equal(await subjectIcons.count(), 7);
    for (const icon of await subjectIcons.all()) {
      await icon.scrollIntoViewIfNeeded();
      assert.ok(await icon.evaluate(async image => { await image.decode(); return image.naturalWidth > 0; }));
    }
    await page.locator('#features-showcase').scrollIntoViewIfNeeded();
    if (evidence) await page.screenshot({ path: join(evidence, `learning-${viewport.width}.png`) });
    await page.getByRole('link', { name: 'להתנסות בחידון לדוגמה' }).click();
    assert.equal(new URL(page.url()).pathname, '/sample-game');
    const firstQuestion = page.locator('[data-round="0"]');
    await firstQuestion.locator('[data-choice="0"]').click();
    await firstQuestion.locator('[data-task-action="attempt"]').click();
    await firstQuestion.locator('[data-task-feedback][data-result="correct"]').waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, `sample-${viewport.width}.png`) });

    await page.goto(base);
    for (const [name, slug] of [['תקנון', 'terms'], ['מדיניות פרטיות', 'privacy']]) {
      await page.getByRole('navigation', { name: 'מסמכים משפטיים' }).getByRole('link', { name, exact: true }).click();
      assert.equal(new URL(page.url()).pathname, `/${slug}`);
      const migrated = await page.locator('main').innerText();
      assert.ok(migrated.includes('ניקול ניסימוב'));
      if (slug === 'terms' && process.env.LEGACY_PUBLIC_URL) {
        await page.goto(`${process.env.LEGACY_PUBLIC_URL}/${slug}`);
        const legacy = await page.locator('main').innerText();
        const normalize = text => text.replace(/\s+/g, ' ').trim();
        assert.equal(normalize(migrated), normalize(legacy), `legal copy at /${slug}`);
      }
      await page.goto(base);
    }

    if (mobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const sticky = page.locator('#signup-button');
      await sticky.waitFor();
      const [footer, bar] = await Promise.all([page.locator('#footer').boundingBox(), sticky.boundingBox()]);
      assert.ok(footer && bar && footer.y + footer.height <= bar.y, 'the booking bar leaves the footer visible at 320px');
    }
    assert.equal(await page.getByRole('button', { name: 'הגדרות מדידת שימוש' }).count(), 0);
    assert.deepEqual(optionalRequests, [], 'the previous optional consent no longer activates measurement');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Public Next.js journey passed at ${viewport.width}×${viewport.height}`);
  }
} finally {
  await browser.close();
}
