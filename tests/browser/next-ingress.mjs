import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { startServer } from '../characterization/harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

async function openPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

const caddyPort = await openPort();
const ingress = `http://127.0.0.1:${caddyPort}`;
const backend = await startServer({ env: {
  ORIGIN: ingress, SITE_URL: ingress,
  PRODUCT_ANALYTICS_WEBSITE_ID: '930a77dd-bd9c-4857-b564-f62956a4ef82',
} });
const work = await mkdtemp(join(tmpdir(), 'meabeclick-next-ingress-'));
const children = [];
let browser;

function launch(command, args, env = {}) {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const logs = [];
  child.stdout.on('data', chunk => logs.push(chunk.toString()));
  child.stderr.on('data', chunk => logs.push(chunk.toString()));
  return { child, logs };
}

async function ready(base, { child, logs }) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    if (await fetch(base, { redirect: 'manual' }).then(r => r.ok).catch(() => false)) return;
    await setTimeout(250);
  }
  throw new Error(`Preview server did not start.\n${logs.join('')}`);
}

try {
  const nextPort = await openPort();
  // Mirror the container's static copy. Run from a temp copy so tests can run concurrently.
  await cp('frontend/.next/standalone', join(work, 'standalone'), { recursive: true, verbatimSymlinks: true });
  await cp('frontend/.next/static', join(work, 'standalone/frontend/.next/static'), { recursive: true });
  const frontend = launch(process.execPath, [join(work, 'standalone/frontend/server.js')], {
    HOSTNAME: '127.0.0.1', PORT: String(nextPort), MEABECLICK_BACKEND_URL: backend.baseUrl,
  });
  await ready(`http://127.0.0.1:${nextPort}`, frontend);

  // Reuse the checked-in Caddy route table. Resolve production service
  // names to our ephemeral process ports solely for this local fixture.
  const routes = (await readFile(resolve('server/next-frontend.caddy'), 'utf8'))
    .replaceAll('frontend:3001', `127.0.0.1:${nextPort}`);
  const caddyfile = join(work, 'Caddyfile');
  await writeFile(caddyfile, `{
  admin off
}
${ingress} {
${routes}
  header ?Referrer-Policy strict-origin-when-cross-origin
  handle {
    reverse_proxy ${new URL(backend.baseUrl).host}
  }
}
`);
  const caddy = launch(process.env.CADDY_BIN ?? 'caddy', ['run', '--config', caddyfile, '--adapter', 'caddyfile']);
  await ready(ingress, caddy);

  const root = await fetch(ingress);
  assert.match(root.headers.get('content-security-policy'), /'nonce-[A-Za-z0-9+/=]+'/);
  assert.doesNotMatch(root.headers.get('content-security-policy'), /script-src[^;]*unsafe-inline/);
  assert.match(await root.text(), /_next\/static/);
  const legacy = await fetch(`${ingress}/?legacy=1`);
  assert.match(await legacy.text(), /_app\/immutable/);
  const guard = await fetch(`${ingress}/app/marketing?days=30`, { redirect: 'manual' });
  assert.equal(guard.status, 307);
  assert.equal(guard.headers.get('location'), '/login?next=%2Fapp%2Fmarketing%3Fdays%3D30');
  const games = await fetch(`${ingress}/app/library/games`, { redirect: 'manual' });
  assert.equal(games.status, 307, 'a signed-out visitor to the games page is sent to log in');
  assert.equal(games.headers.get('location'), '/login?next=%2Fapp%2Flibrary%2Fgames');
  const receipt = await fetch(`${ingress}/app/receipt/123`);
  assert.equal(receipt.status, 404);
  assert.match(await receipt.text(), /הדף לא נמצא/);
  assert.equal((await fetch(`${ingress}/api/me`)).status, 200);
  assert.equal((await fetch(`${ingress}/confirm-booking`)).headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await fetch(`${ingress}/images/favicon.svg`)).status, 200);
  // The feedback page is served by the Next app (not the retired UI), the footer
  // links to it, and a message is accepted with the GitHub token unset.
  const feedbackPage = await fetch(`${ingress}/feedback`);
  assert.equal(feedbackPage.status, 200);
  const feedbackHtml = await feedbackPage.text();
  assert.match(feedbackHtml, /_next\/static/);
  assert.match(feedbackHtml, /id="feedback-message"/);
  assert.match(await (await fetch(`${ingress}/privacy`)).text(), /href="\/feedback"/);
  const sentFeedback = await fetch(`${ingress}/api/feedback`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'בדיקת ingress', page: '/booking' }),
  });
  assert.equal(sentFeedback.status, 200);
  assert.deepEqual(await sentFeedback.json(), { ok: true });

  const publicJourney = launch(process.execPath, ['tests/browser/next-public.mjs'], {
    NEXT_PREVIEW_URL: ingress, LEGACY_PUBLIC_URL: backend.baseUrl,
  });
  const [publicCode] = await once(publicJourney.child, 'exit');
  assert.equal(publicCode, 0, publicJourney.logs.join(''));
  console.log(publicJourney.logs.join('').trim());

  const executablePath = process.env.CHROME_BIN ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : chromium.executablePath());
  browser = await chromium.launch({ executablePath });
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /content security policy/i.test(message.text())) failures.push(message.text()); });
    await page.goto(`${ingress}/login?next=%2Fapp%2Fmarketing%3Fdays%3D30`);
    const password = page.getByLabel('סיסמה', { exact: true });
    if (!(await password.isVisible())) await page.getByText('כניסה עם סיסמה', { exact: true }).click();
    const wrong = page.waitForResponse(response => new URL(response.url()).pathname === '/api/login');
    await password.fill('wrong-fixture-password');
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    const wrongResponse = await wrong;
    assert.equal(wrongResponse.status(), 401);
    await page.getByText('סיסמה שגויה', { exact: true }).waitFor();
    const signedIn = page.waitForResponse(response => new URL(response.url()).pathname === '/api/login');
    await password.fill('test-password');
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    const loginResponse = await signedIn;
    assert.equal(loginResponse.status(), 200);
    assert.ok((await context.cookies()).length > 0);
    await page.waitForURL(ingress + '/app/marketing?days=30', { timeout: 10_000 });

    for (const [path, title] of [
      ['/app/marketing?days=30', 'שיווק'], ['/app/metrics', 'יעדים והגדרות מדדים'],
      ['/app/library', 'מרחב ההוראה'], ['/app/library/connection', 'מרחב ההוראה ב־Google'],
      ['/app/library/games', 'כל המשחקים'],
      ['/app/tutor-setup/done', 'החיבור לא הושלם'],
    ]) {
      assert.equal((await page.goto(ingress + path)).status(), 200, path);
      await page.getByRole('heading', { level: 1, name: title }).waitFor();
      assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px overflow on ${path}`);
    }
    await page.goto(ingress + '/enter#expired-fixture');
    await page.getByText('הקישור כבר לא תקף.', { exact: false }).waitFor();
    assert.equal(new URL(page.url()).hash, '');
    assert.deepEqual(failures, []);
    await context.close();
  }
  // The feedback form, wired end to end: footer link, fill, send, thank-you. The
  // backend runs without a GitHub token (the harness drops it), so nothing is filed.
  const feedbackContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const feedback = await feedbackContext.newPage();
  feedback.setDefaultTimeout(10_000);
  await feedback.goto(ingress + '/privacy');
  await feedback.getByRole('navigation', { name: 'קישורים' }).getByRole('link', { name: 'משוב', exact: true }).click();
  await feedback.waitForURL(ingress + '/feedback');
  const send = feedback.getByRole('button', { name: 'שליחת המשוב' });
  assert.equal(await send.isDisabled(), true);
  await feedback.getByLabel('ההודעה', { exact: true }).fill('בדיקת דפדפן, בלי פרטים אישיים');
  const posted = feedback.waitForResponse(response => new URL(response.url()).pathname === '/api/feedback');
  await send.click();
  assert.equal((await posted).status(), 200);
  await feedback.getByRole('status').getByText('תודה! קיבלנו את ההודעה.').waitFor();
  assert.equal(await feedback.getByLabel('ההודעה', { exact: true }).inputValue(), '');
  // An over-limit edit is never cut: the text stays and sending is blocked.
  const limit = feedback.getByLabel('ההודעה', { exact: true });
  await limit.fill('א'.repeat(2000));
  await limit.press('ControlOrMeta+Home');
  await limit.pressSequentially('ב');
  assert.equal((await limit.inputValue()).length, 2001);
  assert.equal(await send.isDisabled(), true);
  await feedback.getByText('ההודעה ארוכה מדי', { exact: false }).waitFor();
  await limit.press('Backspace');
  assert.equal((await limit.inputValue()).length, 2000);
  assert.equal(await send.isDisabled(), false);
  await limit.fill('');

  // A refused or failed send keeps the visitor's text and says so.
  for (const [label, fulfil, text] of [
    ['429', route => route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"too many"}' }), 'ההודעה נשארה כאן'],
    ['500', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' }), 'היא נשארה כאן'],
    ['network', route => route.abort('failed'), 'היא נשארה כאן'],
  ]) {
    await feedback.route('**/api/feedback', fulfil);
    const draft = feedback.getByLabel('ההודעה', { exact: true });
    await draft.fill(`טיוטה ${label}`);
    await send.click();
    await feedback.getByRole('status').getByText(text, { exact: false }).waitFor();
    assert.equal(await draft.inputValue(), `טיוטה ${label}`, `the draft survives a ${label} answer`);
    await feedback.unroute('**/api/feedback');
  }
  await feedbackContext.close();

  const created = await fetch(ingress + '/api/book', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ingress },
    body: JSON.stringify({
      name: 'משפחה לדוגמה', email: 'next-ingress@example.test', phone: '0501234567', subject: 'מתמטיקה', level: 'כיתה ח',
      durationMin: 90, mode: 'online', ...bookableSlot({ hour: 10, minutes: 90 }),
    }),
  });
  assert.equal(created.status, 200);
  const { portal } = await created.json();
  const family = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  const invitation = await family.newPage();
  invitation.setDefaultTimeout(10_000);
  const invite = new URL(portal.link);
  await invitation.goto(ingress + invite.pathname + invite.hash);
  assert.equal(await invitation.locator('html').getAttribute('data-theme'), 'light');
  assert.equal(await invitation.getByRole('switch', { name: 'מצב כהה' }).count(), 0, 'the invitation page has no theme switch');
  await invitation.getByRole('button', { name: 'כניסה במכשיר הזה בלי Google' }).click();
  await invitation.waitForURL(ingress + '/app/parent');
  await invitation.getByRole('main').waitFor();
  assert.equal(await invitation.locator('html').getAttribute('dir'), 'rtl');
  assert.ok(await invitation.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await invitation.getByRole('switch', { name: 'מצב כהה' }).click();
  assert.equal(await invitation.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark');
  assert.equal(await invitation.getByRole('switch', { name: 'מצב כהה' }).getAttribute('aria-checked'), 'true');
  assert.equal(await invitation.getByRole('button', { name: 'הגדרות מדידת שימוש' }).count(), 0);
  await family.close();
  const tutorJourney = launch(process.execPath, ['tests/browser/next-tutor.mjs'], { NEXT_PREVIEW_URL: ingress });
  const [tutorCode] = await once(tutorJourney.child, 'exit');
  assert.equal(tutorCode, 0, tutorJourney.logs.join(''));
  console.log(tutorJourney.logs.join('').trim());
  console.log('Next standalone through Caddy, authenticated tutor routes and responsive Hebrew auth passed.');
} finally {
  await browser?.close();
  await Promise.all(children.map(child => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const force = globalThis.setTimeout(() => child.kill('SIGKILL'), 3000);
    child.once('exit', () => { clearTimeout(force); resolve(); });
    child.kill('SIGTERM');
  })));
  await backend.stop();
  await rm(work, { recursive: true, force: true });
}
