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
    const waitForRippleSurface = () => page.waitForFunction(() => {
      const surface = document.querySelector('.notebook-background canvas');
      return surface.width === Math.ceil(surface.clientWidth * Math.min(window.devicePixelRatio || 1, 2));
    });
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
    const hero = page.locator('#hero');
    await hero.getByText('מלמדים את מה שקשה ומתרגלים בין השיעורים.', { exact: true }).waitFor();
    assert.equal(await hero.getByRole('link', { name: 'כניסה לדף האישי' }).getAttribute('href'), '/portal');
    const tutorPhotos = hero.locator('[aria-labelledby="public-tutors-label"] img');
    assert.ok(await tutorPhotos.count() > 0);
    assert.ok(await tutorPhotos.evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)));
    const iconImages = hero.locator('[data-math-hero] img');
    assert.equal(await iconImages.count(), 5);
    assert.ok(await iconImages.evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)));
    if (evidence) await page.screenshot({ path: join(evidence, `homepage-${viewport.width}.png`) });

    if (mobile) {
      const canvas = page.locator('.notebook-background canvas');
      await canvas.waitFor();
      await page.waitForLoadState('networkidle');
      const warped = page.locator('.notebook-background[data-warp]');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await waitForRippleSurface();
      await canvas.evaluate(surface => {
        window.ripplePixels = new Promise(resolve => {
          window.addEventListener('meabeclick:notebook-ripple', ({ detail }) => {
            const scale = surface.width / surface.clientWidth;
            const ctx = surface.getContext('2d');
            const areas = [[12, 36, 60], [276, 300, 324]];
            const painted = areas.map(() => false);
            function sample() {
              for (const [index, area] of areas.entries()) {
                painted[index] ||= area.some(x => ctx.getImageData(Math.round(x * scale), Math.round(132 * scale), 1, 1).data[3] > 10);
              }
              if (painted.every(Boolean) || performance.now() > detail.started + detail.duration + 80) resolve(painted);
              else requestAnimationFrame(sample);
            }
            requestAnimationFrame(sample);
          }, { once: true });
        });
      });
      await page.touchscreen.tap(5, 135);
      assert.deepEqual(await page.evaluate(() => Promise.race([
        window.ripplePixels,
        new Promise(resolve => setTimeout(() => resolve(null), 1500)),
      ])), [true, true], 'the ripple reaches both nearby and distant squares');
      const noInk = surface => !surface.getContext('2d').getImageData(0, 0, surface.width, surface.height).data.some(
        (value, index) => index % 4 === 3 && value > 0,
      );
      await page.waitForFunction(noInk, await canvas.elementHandle(), { polling: 80 });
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

    const mathHero = page.locator('#hero [data-math-hero]');
    await page.evaluate(() => scrollTo(0, 0));
    const mathIcons = mathHero.locator('[data-ripple-icon]');
    assert.equal(await mathIcons.count(), 6);
    assert.equal(await mathHero.locator('button, video').count(), 0);
    assert.equal(await mathHero.evaluate(element => getComputedStyle(element).pointerEvents), 'none');
    const heroBounds = await mathHero.boundingBox();
    for (const name of ['בדקו מועד לשיעור', 'כניסה לדף האישי']) {
      const link = page.locator('#hero').getByRole('link', { name, exact: true });
      const { x, y, width, height } = await link.boundingBox();
      assert.ok(y >= heroBounds.y && y + height <= heroBounds.y + heroBounds.height);
      assert.ok(await link.evaluate((element, center) => element.contains(document.elementFromPoint(...center)), [x + width / 2, y + height / 2]));
    }
    assert.equal(await mathHero.evaluate(element => element.getAnimations({ subtree: true }).length), 0);
    await page.waitForLoadState('networkidle');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await waitForRippleSurface();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const die = await mathHero.locator('[data-ripple-icon="game-die"]').boundingBox();
    const heroPoint = { x: die.x + die.width / 2 + 24, y: die.y + die.height / 2 };
    const ripple = page.waitForFunction(() => {
      const impulses = [...document.querySelectorAll('[data-math-hero] [data-ripple-impulse]')];
      return impulses.some(icon => {
        const transform = getComputedStyle(icon).transform;
        if (transform === 'none') return false;
        const offset = new DOMMatrixReadOnly(transform);
        return Math.hypot(offset.m41, offset.m42) > 1 && Math.abs(offset.m12) > 0.015;
      });
    });
    await Promise.all([ripple, mobile ? page.touchscreen.tap(heroPoint.x, heroPoint.y) : page.mouse.click(heroPoint.x, heroPoint.y)]);
    if (evidence) await page.screenshot({ path: join(evidence, `math-hero-${viewport.width}.png`) });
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
    await page.getByRole('dialog').getByRole('link', { name: 'מחירים', exact: true }).click();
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

    const dock = page.getByRole('group', { name: 'פעולות מהירות' });
    const booking = dock.getByRole('link', { name: 'בדקו מועד לשיעור' });
    const contact = dock.getByRole('link', { name: 'וואטסאפ', exact: true });
    assert.match(await contact.getAttribute('href'), /^https:\/\/wa\.me\//);
    assert.equal(await contact.innerText(), '');
    const backToTop = dock.getByRole('link', { name: 'חזרה לראש' });
    await backToTop.waitFor();
    assert.equal(await page.locator('#signup-button a').count(), 1);
    const [contactBox, bookingBox, topBox] = await Promise.all([contact.boundingBox(), booking.boundingBox(), backToTop.boundingBox()]);
    const bookingCenterY = bookingBox.y + bookingBox.height / 2;
    for (const box of [contactBox, topBox]) assert.ok(Math.abs(box.y + box.height / 2 - bookingCenterY) < 1);
    assert.ok(topBox.x + topBox.width < bookingBox.x && bookingBox.x + bookingBox.width < contactBox.x);
    for (const control of [contact, booking, backToTop, menuButton, tutor]) {
      assert.ok(await control.evaluate(element =>
        parseFloat(getComputedStyle(element).borderTopLeftRadius) >= element.getBoundingClientRect().height / 2
      ));
    }
    assert.equal(await booking.getAttribute('href'), '/booking');
    // Keep the page alive until Playwright has observed the keepalive request.
    await booking.evaluate(link => link.addEventListener('click', event => event.preventDefault(), { once: true }));
    const clickResponse = eventResponse(page, 'cta_click', 'booking');
    await booking.click();
    assert.equal((await clickResponse).request().postDataJSON().visitorId, visitBody.visitorId);
    await backToTop.click();
    await booking.waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).hash, '#hero');

    await page.goto(base);
    const carousels = ['features-showcase', 'subjects', 'testimonials'];
    for (const [i, id] of carousels.entries()) {
      const section = page.locator(`#${id}`);
      const carousel = section.locator('[data-carousel]');
      const tray = carousel.locator('[data-carousel-viewport]');
      const slides = carousel.locator('[data-carousel-slide]');
      assert.equal(await slides.count(), [3, 7, 5][i]);
      await tray.scrollIntoViewIfNeeded();
      if (mobile) {
        const bounds = await tray.boundingBox();
        assert.ok(bounds && bounds.x === 0 && bounds.width === viewport.width, `${id} is edge to edge on phones`);
        assert.equal((await slides.first().boundingBox())?.width, viewport.width);
      }
      assert.equal(await carousel.getByRole('button').count(), 0);
      await tray.focus();
      await page.keyboard.press('ArrowLeft');
      await page.locator(`#${id} [data-carousel-index="1"]`).waitFor();
      await page.keyboard.press('ArrowRight');
      await page.locator(`#${id} [data-carousel-index="0"]`).waitFor();
    }
    // Fresh navigation restores autoplay after the keyboard interaction tests.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(base);
    async function verifyCarouselMovement(id) {
      const selector = `#${id} [data-carousel-viewport] > div`;
      const track = page.locator(selector);
      const x = await track.evaluate(element => element.getBoundingClientRect().x);
      await page.waitForFunction(({ selector, x }) => {
        const track = document.querySelector(selector);
        return track && Math.abs(track.getBoundingClientRect().x - x) > 12;
      }, { selector, x }, { timeout: 3500 });
    }
    for (const id of carousels) {
      const carousel = page.locator(`#${id} [data-carousel]`);
      const tray = carousel.locator('[data-carousel-viewport]');
      await tray.scrollIntoViewIfNeeded();
      await page.locator(`#${id} [data-carousel-playing="true"]`).waitFor();
      await verifyCarouselMovement(id);
      if (mobile && id === 'features-showcase') {
        const touch = await context.newCDPSession(page);
        const swipe = async (axis, offsets) => {
          const box = await tray.boundingBox();
          const x = Math.round(box.x + box.width * 0.3);
          const y = Math.round(Math.min(box.y + box.height * 0.6, viewport.height - 140));
          await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          for (const offset of offsets) {
            const point = axis === 'x' ? { x: x + offset, y } : { x, y: y + offset };
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
          }
          await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        };
        const scrollBefore = await page.evaluate(() => scrollY);
        await swipe('y', [-20, -55, -115]);
        await page.waitForFunction(before => scrollY > before + 10, scrollBefore);
        await tray.scrollIntoViewIfNeeded();
        await page.locator('#features-showcase [data-carousel-playing="true"]').waitFor();
        await verifyCarouselMovement(id);
        await swipe('x', [25, 65, 110, 165]);
        await touch.detach();
      } else {
        const box = await tray.boundingBox();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        if (mobile) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
      }
      await page.locator(`#${id} [data-carousel-playing="false"]`).waitFor();
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('#hero a[href="/sample-game"]').count(), 0);
    const subjects = page.locator('#subjects');
    await subjects.scrollIntoViewIfNeeded();
    const subjectIcons = subjects.locator('img');
    assert.equal(await subjectIcons.count(), 7);
    for (const icon of await subjectIcons.all()) {
      assert.ok(await icon.evaluate(async image => {
        image.loading = 'eager';
        await image.decode();
        return image.naturalWidth > 0;
      }));
    }
    await page.locator('#features-showcase').scrollIntoViewIfNeeded();
    if (evidence) await page.screenshot({ path: join(evidence, `learning-${viewport.width}.png`) });
    await page.locator('#features-showcase').getByRole('link', { name: 'לפתוח את החידון' }).click();
    assert.equal(new URL(page.url()).pathname, '/sample-game');
    const firstQuestion = page.locator('[data-round="0"]');
    await firstQuestion.locator('[data-choice="0"]').click();
    await firstQuestion.locator('[data-task-action="attempt"]').click();
    await firstQuestion.locator('[data-task-feedback][data-result="correct"]').waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, `sample-${viewport.width}.png`) });
    assert.equal(await page.getByRole('switch', { name: 'מצב כהה' }).count(), 0, 'the sample game has no theme switch');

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
      assert.equal(await page.getByRole('switch', { name: 'מצב כהה' }).count(), 0, `/${slug} has no theme switch`);
      await page.goto(base);
    }
    // Pages without the switch still follow a saved dark choice.
    await context.addCookies([{ name: 'mbc_theme', value: 'dark', url: base }]);
    for (const path of ['/terms', '/privacy', '/booking', '/sample-game']) {
      await page.goto(base + path);
      await page.locator('h1').first().waitFor();
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark', `${path} follows the saved theme`);
      assert.equal(await page.getByRole('switch', { name: 'מצב כהה' }).count(), 0, `${path} has no theme switch`);
    }
    await context.clearCookies();
    await page.goto(base);

    if (mobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await dock.waitFor();
      const [footer, bar] = await Promise.all([page.locator('#footer').boundingBox(), dock.boundingBox()]);
      assert.ok(footer && bar && footer.y + footer.height <= bar.y, 'the booking bar leaves the footer visible at 320px');
      const narrowButtons = await dock.getByRole('link').evaluateAll(links => links.map(link => {
        const box = link.getBoundingClientRect();
        return { left: box.left, right: box.right, centerY: box.y + box.height / 2 };
      }));
      assert.equal(narrowButtons.length, 3);
      assert.ok(narrowButtons.every(box =>
        box.left >= 0 && box.right <= 320 && Math.abs(box.centerY - narrowButtons[0].centerY) < 1
      ), 'all three dock buttons fit on one line at 320px');

      await page.setViewportSize({ width: 320, height: 400 });
      await page.goto(base);
      // Open and close the menu to confirm hydration while still above the hero actions.
      const siteMenu = page.getByRole('dialog', { name: 'תפריט', exact: true });
      await page.getByRole('button', { name: 'פתיחת תפריט' }).click();
      await siteMenu.waitFor();
      await page.keyboard.press('Escape');
      await siteMenu.waitFor({ state: 'hidden' });
      assert.ok(await page.locator('#hero-actions').evaluate(actions =>
        actions.getBoundingClientRect().top >= innerHeight
      ), 'the hero actions start below the short viewport');
      assert.equal(await dock.count(), 0);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await dock.waitFor();
    }
    assert.equal(await page.getByRole('button', { name: 'הגדרות מדידת שימוש' }).count(), 0);
    assert.deepEqual(optionalRequests, [], 'the previous optional consent no longer activates measurement');
    assert.deepEqual(errors, []);
    if (!mobile) {
      for (const width of [320, 390, 768, 1024, 1280]) {
        await page.setViewportSize({ width, height: viewport.height });
        assert.ok(await hero.evaluate(section => {
          const copy = section.querySelectorAll('h1, h1 span, h1 + p, h1 + p strong, #hero-actions a, a[href="/portal"]');
          const lines = [...copy].flatMap(element => [...element.childNodes]
            .filter(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim())
            .flatMap(node => {
              const range = new Range();
              range.selectNode(node);
              return [...range.getClientRects()];
            }));
          const stage = section.querySelector('[data-math-hero]');
          const icons = [...stage.querySelectorAll('[data-ripple-icon]')];
          const centers = icons.map(icon => {
            const { x, y, width, height } = icon.getBoundingClientRect();
            return { x: x + width / 2, y: y + height / 2 };
          }).sort((a, b) => a.y - b.y);
          const stageBounds = stage.getBoundingClientRect();
          const samePosition = (a, b) => Math.abs(a - b) <= 1;
          const paired = [0, 2, 4].every(index =>
            samePosition(centers[index].y, centers[index + 1].y) &&
            samePosition(centers[index].x + centers[index + 1].x, stageBounds.left + stageBounds.right)
          );
          const balanced = paired &&
            samePosition(centers[0].y + centers[4].y, 2 * centers[2].y) &&
            Math.abs(centers[2].x - centers[3].x) > Math.abs(centers[0].x - centers[1].x) &&
            Math.abs(centers[2].x - centers[3].x) > Math.abs(centers[4].x - centers[5].x);
          return balanced && icons.every(icon => {
            const bounds = icon.firstElementChild.firstElementChild.getBoundingClientRect();
            return getComputedStyle(icon).opacity === '1' &&
              lines.every(line => bounds.right <= line.left || bounds.left >= line.right ||
              bounds.bottom <= line.top || bounds.top >= line.bottom);
          });
        }), `Six full-color icons form a balanced ring around unobstructed hero copy at ${width}px`);
      }
    }

    await context.close();
    console.log(`Public Next.js journey passed at ${viewport.width}×${viewport.height}`);
  }
} finally {
  await browser.close();
}
