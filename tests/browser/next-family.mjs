import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import { startServer, familySession, login } from '../characterization/harness.mjs';
import { startNextBrowserFrontend } from './next-browser-frontend.mjs';
import { bookableSlot } from '../booking-slot.mjs';

// Build both applications before running node tests/browser/next-family.mjs.
// Each run starts a disposable SQLite backend, with no external credentials.
function api(base, path, body, cookie) {
  return fetch(`${base}/api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

const server = await startServer({ env: { STUDENT_ASSISTANT_ENABLED: 'true' } });
const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined);
const evidence = process.env.NEXT_FAMILY_EVIDENCE_DIR;
let browser;
let frontend;
let proxy;
let db;
try {
  frontend = await startNextBrowserFrontend(server.baseUrl, process.env.NEXT_BROWSER_MODE);
  const book = async (name, day, cookie) => {
    const response = await api(server.baseUrl, 'book', {
      name, email: 'next-family@example.test', phone: '0501234567', subject: 'מתמטיקה', level: 'כיתה ט',
      durationMin: 90, mode: 'online', ...bookableSlot({ day, minutes: 90 }),
    }, cookie);
    assert.equal(response.status, 200);
    return response.json();
  };
  const firstName = 'נועה אלכסנדרה מאיה לביא פרידמן לדוגמה';
  const first = await book(firstName, 1);
  const parent = await familySession(first.portal.link);
  const second = await book('איתי לדוגמה', 2, parent);
  const invitation = await api(server.baseUrl, 'student-link', { code: first.portal.code }, parent);
  assert.ok(invitation.ok);
  const student = await familySession((await invitation.json()).link);
  db = new DatabaseSync(server.dbPath);
  const id = db.prepare('SELECT id FROM students_v2 WHERE code = ?').get(first.portal.code).id;
  const homework = db.prepare('INSERT INTO homework (student_id, task, assigned_at) VALUES (?, ?, CURRENT_TIMESTAMP) RETURNING id')
    .get(id, 'פתרו את המשוואה x + 7 = 12');
  const charge = db.prepare('SELECT id, booking_id FROM payments WHERE student_id = ?').get(id);
  const nextRoutes = new Set(['/app/parent', '/app/student', '/app/student/games', `/app/plan/${first.portal.code}`]);
  proxy = createServer((incoming, outgoing) => {
    const { pathname } = new URL(incoming.url, server.baseUrl);
    const useNext = (incoming.method === 'GET' || incoming.method === 'HEAD')
      && (nextRoutes.has(pathname) || pathname.startsWith('/_next/'));
    const upstream = request(new URL(incoming.url, useNext ? frontend.base : server.baseUrl), {
      method: incoming.method, headers: incoming.headers,
    }, response => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error', error => outgoing.writeHead(502).end(error.message));
    incoming.pipe(upstream);
  });
  await new Promise((resolve, reject) => proxy.once('error', reject).listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${proxy.address().port}`;
  const errors = [];
  const browserDiagnostics = [];
  browser = await chromium.launch({ executablePath });
  if (evidence) mkdirSync(evidence, { recursive: true });

  async function withRole(cookie, viewport) {
    const mobile = viewport.width === 390;
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce', isMobile: mobile, hasTouch: mobile });
    const [name, ...value] = cookie.split('=');
    await context.addCookies([{ name, value: value.join('='), url: base, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') browserDiagnostics.push(message.text());
    });
    page.setDefaultTimeout(10_000);
    return { context, page };
  }

  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const viewport = { width, height };
    const parentRole = await withRole(parent, viewport);
    const studentRole = await withRole(student, viewport);

    const parentPage = parentRole.page;
    await parentPage.goto(`${base}/app/parent`);
    await parentPage.getByRole('heading', { level: 1, name: 'התלמידים שלי' }).waitFor();
    await parentPage.getByRole('link', { name: `פתיחת הדף של ${firstName}` }).click();
    await parentPage.getByRole('heading', { level: 1, name: firstName }).waitFor();
    assert.equal(await parentPage.locator('html').getAttribute('dir'), 'rtl');
    assert.equal(await parentPage.evaluate(() => document.documentElement.scrollWidth), width);
    if (evidence) await parentPage.screenshot({ path: join(evidence, `parent-${width}.png`) });
    if (width === 390) {
      await parentPage.setViewportSize({ width: 320, height: 568 });
      const invitation = parentPage.getByRole('link', { name: `פתיחת הדף ש${firstName} רואה` });
      assert.equal(await invitation.evaluate(link => getComputedStyle(link).whiteSpace), 'normal');
      assert.equal(await parentPage.evaluate(() => document.documentElement.scrollWidth), 320);
      await parentPage.setViewportSize({ width, height });
    }
    await parentPage.getByRole('link', { name: 'התקדמות', exact: true }).click();
    await parentPage.getByRole('heading', { name: 'יומן שיעורים' }).waitFor();
    await parentPage.getByRole('link', { name: 'תשלומים', exact: true }).click();
    await parentPage.getByRole('heading', { name: 'תשלומים', exact: true }).waitFor();
    assert.match(await parentPage.getByRole('link', { name: 'תשלום ב־PayBox' }).getAttribute('href'), /^https:\/\/links.payboxapp.com\//);
    if (evidence) await parentPage.screenshot({ path: join(evidence, `parent-payments-${width}.png`) });
    await parentPage.waitForLoadState('networkidle');
    const switcher = parentPage.getByRole('combobox', { name: 'בחירת תלמיד/ה' });
    assert.equal(await switcher.locator('option').count(), 3);
    await switcher.selectOption(second.portal.code);
    try {
      await parentPage.getByRole('heading', { level: 1, name: 'איתי לדוגמה' }).waitFor();
    } catch (error) {
      throw new Error(`Child switch failed on ${parentPage.url()}: ${JSON.stringify({ errors, browserDiagnostics, headings: await parentPage.getByRole('heading', { level: 1 }).allTextContents(), firstCode: first.portal.code, secondCode: second.portal.code })}`, { cause: error });
    }
    await parentPage.goBack();
    await parentPage.getByRole('heading', { name: 'תשלומים', exact: true }).waitFor();

    const studentPage = studentRole.page;
    await studentPage.goto(`${base}/app/student?s=${second.portal.code}`);
    await studentPage.getByRole('heading', { level: 1, name: 'היום שלי' }).waitFor();
    assert.equal(new URL(studentPage.url()).searchParams.get('s'), first.portal.code);
    assert.equal(await studentPage.getByRole('link', { name: 'תשלומים', exact: true }).count(), 0);
    assert.equal(await studentPage.getByRole('button', { name: 'שינוי מועד', exact: true }).count(), 0);
    assert.equal(await studentPage.evaluate(() => document.documentElement.scrollWidth), width);
    if (evidence) await studentPage.screenshot({ path: join(evidence, `student-${width}.png`) });
    await studentPage.getByRole('link', { name: 'שיעורי בית', exact: true }).click();
    await studentPage.getByRole('heading', { level: 1, name: 'שיעורי הבית שלי' }).waitFor();
    await studentPage.getByText('x + 7 = 12').waitFor();
    if (width === 390) {
      await studentPage.getByRole('button', { name: /סיימתי/ }).click();
      await studentPage.getByText('הוגש — ממתין לבדיקה').waitFor();
      assert.ok(db.prepare('SELECT submitted_at FROM homework WHERE id = ?').get(homework.id).submitted_at);
    }
    if (evidence) await studentPage.screenshot({ path: join(evidence, `student-homework-${width}.png`) });
    await studentPage.getByRole('link', { name: 'משחקים', exact: true }).click();
    await studentPage.getByRole('heading', { level: 1, name: 'המשחקים שלי' }).waitFor();
    assert.equal(await studentPage.getByRole('link', { name: 'חזרה לדף שלי', exact: true }).count(), 0);
    const ask = studentPage.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('button', { name: 'עזרה', exact: true });
    await ask.focus();
    await studentPage.keyboard.press('Enter');
    const dialog = studentPage.getByRole('dialog', { name: 'עזרה בלמידה' });
    await dialog.waitFor();
    await dialog.getByRole('textbox', { name: 'השאלה שלכם לעוזר' }).fill('איך פותרים את המשוואה?');
    await dialog.getByRole('button', { name: 'שליחה' }).click();
    await dialog.getByText('העוזר לא זמין כרגע.').waitFor();
    assert.match(await dialog.getByRole('link', { name: 'שליחה למורה בוואטסאפ' }).getAttribute('href'), /^https:\/\/wa.me\//);
    if (evidence) await studentPage.screenshot({ path: join(evidence, `student-ask-${width}.png`) });
    if (width === 390) {
      await studentPage.route('**/api/ask', async route => {
        assert.equal(route.request().postDataJSON().question, 'איך פותרים את המשוואה?');
        await route.fulfill({ json: { answer: 'נחסר 7 משני האגפים.' } });
      }, { times: 1 });
      await dialog.getByRole('button', { name: 'לנסות שוב' }).click();
      await dialog.getByText('נחסר 7 משני האגפים.', { exact: true }).waitFor();
    }
    await studentPage.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await studentPage.waitForFunction(() => document.activeElement?.closest('nav')?.getAttribute('aria-label') === 'ניווט ראשי' && document.activeElement?.textContent === 'עזרה');
    await studentPage.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('link', { name: 'בית', exact: true }).click();
    await studentPage.getByRole('heading', { level: 1, name: 'היום שלי' }).waitFor();
    await studentPage.goto(`${base}/app/parent`);
    assert.equal(new URL(studentPage.url()).pathname, '/app/student');

    if (width === 390) {
      await parentPage.getByRole('button', { name: 'שילמתי', exact: true }).click();
      await parentPage.getByText('ממתין לאישור', { exact: true }).waitFor();
      assert.ok(db.prepare('SELECT claimed_at FROM payments WHERE id = ?').get(charge.id).claimed_at);
      await parentPage.getByRole('link', { name: 'בית', exact: true }).click();
      await parentPage.getByRole('button', { name: 'הזמנה בוואטסאפ' }).click();
      await parentPage.getByRole('link', { name: 'שליחה בוואטסאפ' }).waitFor();
      const priorStart = db.prepare('SELECT start FROM bookings_v2 WHERE id = ?').get(charge.booking_id).start;
      await parentPage.getByRole('button', { name: 'שינוי מועד', exact: true }).click();
      const picker = parentPage.getByRole('group', { name: 'בחירת מועד חדש' });
      await picker.getByRole('button', { name: /בשעה/ }).first().click();
      await picker.getByRole('button', { name: 'אישור מועד חדש' }).click();
      await parentPage.getByText('השיעור הועבר', { exact: false }).waitFor();
      assert.notEqual(db.prepare('SELECT start FROM bookings_v2 WHERE id = ?').get(charge.booking_id).start, priorStart);
      await parentPage.getByRole('button', { name: 'ביטול השיעור', exact: true }).click();
      const cancel = parentPage.getByRole('dialog', { name: 'לבטל את השיעור?' });
      await cancel.getByRole('button', { name: 'כן, לבטל את השיעור' }).click();
      await parentPage.getByText('השיעור בוטל.', { exact: false }).waitFor();
      assert.equal(db.prepare('SELECT status FROM bookings_v2 WHERE id = ?').get(charge.booking_id).status, 'cancelled');
    }
    await parentRole.context.close();
    await studentRole.context.close();
    console.log(`Next.js family journeys passed at ${width}×${height}`);
  }
  const tutorRole = await withRole(await login(server.baseUrl), { width: 390, height: 844 });
  const tutor = tutorRole.page;
  await tutor.goto(`${base}/app/plan/${first.portal.code}`);
  await tutor.getByRole('heading', { level: 1, name: firstName }).waitFor();
  const chooser = tutor.getByRole('combobox', { name: 'תבנית' });
  await chooser.selectOption('math-5u');
  await tutor.getByLabel('מטרה', { exact: true }).fill('לפתור משוואות');
  await tutor.getByRole('button', { name: 'יצירת תכנית' }).click();
  await tutor.getByRole('heading', { name: 'מפת למידה' }).waitFor();
  await tutor.getByRole('button', { name: 'עריכה', exact: true }).click();
  await tutor.getByLabel('מטרה', { exact: true }).fill('לתרגל פתרון בעיות מילוליות');
  await tutor.getByRole('button', { name: 'שמירה', exact: true }).click();
  await tutor.getByText('לתרגל פתרון בעיות מילוליות', { exact: true }).waitFor();
  const tree = tutor.getByRole('region', { name: 'מפת למידה' });
  await tree.locator('details > summary').first().click();
  await tree.locator('details details > summary').first().click();
  await tree.getByRole('button', { name: /עדכון סטטוס עבור/ }).first().click();
  const skill = tutor.getByRole('dialog');
  await skill.waitFor();
  await skill.getByRole('combobox', { name: 'סטטוס', exact: true }).selectOption('guided');
  await skill.getByRole('textbox', { name: 'הערה', exact: true }).fill('ניסיון מודרך');
  await skill.getByRole('button', { name: 'שמירת סטטוס' }).click();
  await skill.getByText('ניסיון מודרך', { exact: true }).waitFor();
  await tutor.keyboard.press('Escape');
  assert.equal(await tutor.evaluate(() => document.documentElement.scrollWidth), 390);
  await tutorRole.context.close();
  console.log('Next.js learning plan creation, editing, and status history passed.');

  assert.deepEqual(errors, []);
  assert.deepEqual(browserDiagnostics.filter(error => !error.includes('favicon') && !error.includes('/_next/hmr') && !error.includes('503 (Service Unavailable)')), []);
} finally {
  db?.close();
  if (browser) await browser.close();
  if (proxy) await new Promise(resolve => proxy.close(resolve));
  await frontend?.stop();
  await server.stop();
}
