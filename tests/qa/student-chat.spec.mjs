import { test, expect } from './fixtures.mjs';

test.use({ studentAssistant: true });

test.describe('assistant deferred', () => {
  test.use({ studentAssistant: false });
  test('learning: the student pages hide the deferred assistant', async ({ qa }) => {
    const page = await qa.page('student');
    const launcher = page.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('button', { name: 'עזרה', exact: true });
    const onNext = process.env.MEABECLICK_TEST_RUNTIME === 'next';
    if (onNext) {
      await page.route('**/api/family', route => route.request().method() === 'DELETE'
        ? route.fulfill({ status: 503 }) : route.fallback());
    }
    const expectHidden = async () => {
      if (onNext) {
        // Confirm client handlers work before testing a launcher mounted by an effect.
        const signOut = page.getByRole('button', { name: 'יציאה', exact: true, includeHidden: true });
        await expect(async () => {
          await signOut.dispatchEvent('click');
          await expect(page.getByText('לא הצלחנו לצאת. נסו שוב.')).toBeAttached({ timeout: 750 });
        }).toPass({ timeout: 8000 });
      }
      await expect(launcher).toHaveCount(0);
      await expect(page.getByRole('dialog', { name: 'עזרה בלמידה' })).toHaveCount(0);
    };
    await page.goto(`/app/student?s=${qa.learner.code}&v=ask`);
    await expect(page.getByRole('heading', { name: 'היום שלי', exact: true, includeHidden: true })).toBeVisible();
    await expectHidden();
    await page.goto('/app/student/games');
    await expect(page).toHaveTitle(/המשחקים שלי/);
    await expectHidden();
    const response = await qa.request('/api/ask', { cookie: qa.cookies.student, method: 'POST', json: { slug: qa.learner.code, question: 'שאלה' } });
    expect(response.status).toBe(503);
  });
});

test('learning: the student can ask, retry and contact the tutor from the chat', async ({ qa }, info) => {
  const phone = info.project.name.endsWith('phone');
  const page = await qa.page('student', { colorScheme: 'dark', hasTouch: phone });
  if (phone) await page.setViewportSize({ width: 390, height: 700 });
  if (process.env.MEABECLICK_TEST_RUNTIME === 'next') {
    await checkNextAssistant(qa, page);
    return;
  }
  const requests = [];
  const question = 'איך פותרים 2x + 3 = 11?';
  const answer = 'נחסיר 3 משני האגפים. \\(2x = 8\\)';
  const longAnswer = Array.from({ length: 36 }, (_, i) => `שלב ${i + 1}: נבדוק את שני האגפים של המשוואה.`).join('\n\n');
  let finishAnswer;
  const firstReply = new Promise(resolve => { finishAnswer = resolve; });
  await page.route('**/api/ask', async route => {
    const count = requests.push(route.request().postDataJSON());
    if (count === 1) {
      await firstReply;
      return route.fulfill({ json: { answer } });
    }
    if (count === 3) return route.fulfill({ json: { answer: 'נחלק את שני האגפים ב־2.' } });
    if (count === 5) return route.fulfill({ json: { answer: longAnswer } });
    return route.fulfill({ status: count === 2 ? 503 : 429, json: { error: 'synthetic failure' } });
  });
  // The chat's contact link must reach the learner's own tutor as the portal reports it.
  const portal = await (await page.request.get(`/api/portal/${qa.learner.code}`)).json();
  const tutorNumber = portal.tutorPhone;
  expect(portal.subject, 'the seeded subject').toBe('מתמטיקה');
  expect(tutorNumber).toMatch(/^\d+$/);

  const home = `/app/student?s=${qa.learner.code}`;
  await page.goto(home);
  await expect(page.getByRole('heading', { name: 'היום שלי', exact: true })).toBeVisible();
  const launcher = page.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('button', { name: 'עזרה', exact: true });
  const nav = page.getByRole('navigation', { name: 'ניווט ראשי' });
  const dialog = page.getByRole('dialog', { name: 'עזרה בלמידה' });
  const close = dialog.getByRole('button', { name: 'סגירת העוזר ללמידה' });
  const clearance = async () => {
    await expect(launcher).toHaveCount(1);
    await expect(launcher).toBeInViewport({ ratio: 1 });
    // The assistant is a tab inside the bar, so it can never float over the page.
    const [buttonBounds, navBounds] = await Promise.all([launcher.boundingBox(), nav.boundingBox()]);
    expect(buttonBounds.y).toBeGreaterThanOrEqual(navBounds.y);
    expect(buttonBounds.y + buttonBounds.height).toBeLessThanOrEqual(navBounds.y + navBounds.height);
  };
  await clearance();
  await launcher.focus();
  await launcher.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(close).toBeFocused();
  await expect(page).toHaveURL(qa.browserUrl + home);
  await expect(dialog).toHaveCSS('direction', 'rtl');
  const log = dialog.getByRole('log', { name: 'שיחה עם העוזר' });
  const composer = dialog.getByRole('form', { name: 'כתיבת שאלה' });
  const input = composer.getByRole('textbox');
  const send = composer.getByRole('button', { name: 'שליחה', exact: true });
  await expect(dialog).not.toContainText('התשובות ניתנות על ידי עוזר אוטומטי');
  await expect(input).not.toHaveAttribute('aria-describedby', 'chat-disclosure');
  const contact = dialog.getByRole('link', { name: 'למורה בוואטסאפ', exact: true });
  await expect(input).toBeVisible();
  await expect(contact).toBeVisible();
  const contactUrl = new URL(await contact.getAttribute('href'));
  expect(contactUrl.hostname).toBe('wa.me');
  expect(contactUrl.pathname).toBe('/' + tutorNumber);
  expect(contactUrl.searchParams.get('text')).toBe('היי! יש לי שאלה על החומר:');
  await expect(input).toHaveCSS('direction', 'rtl');
  await page.keyboard.press('Tab');
  // WebKit can skip links according to the host keyboard-navigation setting.
  if (await contact.evaluate(element => element === document.activeElement)) await page.keyboard.press('Tab');
  await expect(input).toBeFocused();
  // The open dialog hides the page from assistive technology; focus must not escape to it either.
  await nav.getByRole('button', { name: 'עזרה', exact: true, includeHidden: true }).evaluate(element => element.focus());
  await expect(input).toBeFocused();
  await expect(send).toBeDisabled();
  const popupOverflow = () => dialog.evaluate(element => element.scrollHeight - element.clientHeight);
  await expect.poll(popupOverflow).toBe(0);
  await expect.poll(() => log.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0);
  await qa.evidence(page, 'chat-empty');

  await input.fill(question);
  await input.press('Enter');
  await expect(log).toContainText('העוזר מכין תשובה…');
  await input.fill('מה השלב הבא?');
  await expect(send).toBeDisabled();
  await input.press('Enter');
  expect(requests).toHaveLength(1);
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(launcher).toBeFocused();
  await expect(page).toHaveURL(qa.browserUrl + home);
  await nav.getByRole('link', { name: 'שיעורי בית', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'שיעורי הבית שלי', exact: true })).toBeVisible();
  await clearance();
  await nav.getByRole('link', { name: 'משחקים', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'המשחקים שלי', exact: true })).toBeVisible();
  await clearance();
  const gamesLocation = page.url();
  await launcher.click();
  await expect(page).toHaveURL(gamesLocation);
  await expect(log).toContainText('העוזר מכין תשובה…');
  finishAnswer();
  // The answer's formula renders as left-to-right math inside the Hebrew reply.
  await expect(log.locator('.learning-math[dir="ltr"]')).toContainText('2x = 8');
  await expect(input).toHaveValue('מה השלב הבא?');
  await input.focus();
  await expect(input).toBeFocused();
  await expect(send).toBeEnabled();
  const sendBounds = await send.boundingBox();
  await page.mouse.move(sendBounds.x + sendBounds.width / 2, sendBounds.y + sendBounds.height / 2);
  await page.mouse.down();
  // Let focus-driven layout settle while the pointer is still held down.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.mouse.up();

  await expect(log).toContainText('העוזר לא זמין כרגע');
  const handoff = log.getByRole('link', { name: 'שליחה למורה בוואטסאפ' });
  const handoffUrl = new URL(await handoff.getAttribute('href'));
  expect(handoffUrl.pathname).toBe(contactUrl.pathname);
  expect(handoffUrl.searchParams.get('text')).toBe('היי! יש לי שאלה על מתמטיקה: מה השלב הבא?');
  const followUp = { slug: qa.learner.code, question: 'מה השלב הבא?', history: [
    { role: 'user', content: question }, { role: 'assistant', content: answer },
  ] };
  expect(requests[1]).toEqual(followUp);
  await qa.evidence(page, 'chat-failure');

  await input.fill('אפשר עוד תרגיל?');
  await log.getByRole('button', { name: 'לנסות שוב' }).click();
  await expect(log).toContainText('נחלק את שני האגפים ב־2.');
  expect(requests[2]).toEqual(followUp);
  await expect(input).toHaveValue('אפשר עוד תרגיל?');
  await send.click();
  await expect(log).toContainText('שאלתם הרבה שאלות ברצף');
  await expect(log.getByRole('button', { name: 'לנסות שוב' })).toHaveCount(1);
  await input.fill('אפשר הסבר ארוך?');
  if (phone) await send.tap();
  else await send.click();
  await expect(log).toContainText('שלב 36');
  await expect.poll(() => log.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  await expect.poll(popupOverflow).toBe(0);
  await expect(send).toBeInViewport({ ratio: 1 });
  await qa.evidence(page, 'chat-conversation');
  if (phone) {
    await input.focus();
    await page.setViewportSize({ width: 390, height: 400 });
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(send).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 390, height: 700 });

    // An overlay keyboard can shrink only the visual viewport (as on iOS).
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 400 });
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    await expect.poll(() => dialog.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThan(400);
    await expect.poll(() => send.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThan(400);
    await page.evaluate(() => {
      delete window.visualViewport.height;
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
  }
  await input.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(launcher).toBeFocused();
  await expect(page).toHaveURL(gamesLocation);
  await nav.getByRole('link', { name: 'בית', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'היום שלי', exact: true })).toBeVisible();
  await launcher.click();
  await expect(log).toContainText('שלב 36');

  await page.goto(home + '&v=ask');
  await expect(dialog).toBeVisible();
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'היום שלי', exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'שיעורי בית', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'שיעורי הבית שלי', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(qa.browserUrl + home + '&v=ask');
  await expect(dialog).toBeVisible();
  await expect(close).toBeFocused();
});

async function checkNextAssistant(qa, page) {
  const question = 'איך פותרים 2x + 3 = 11?';
  const launcher = page.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('button', { name: 'עזרה', exact: true });
  await page.goto(`/app/student?s=${qa.learner.code}`);
  await expect(launcher).toBeVisible();
  await page.getByRole('link', { name: 'משחקים', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'המשחקים שלי', exact: true })).toBeVisible();
  await launcher.click();
  const dialog = page.getByRole('dialog', { name: 'עזרה בלמידה' });
  await dialog.getByRole('textbox').fill(question);
  const request = page.waitForResponse(response => new URL(response.url()).pathname === '/api/ask');
  await dialog.getByRole('button', { name: 'שליחה', exact: true }).click();
  expect((await request).status()).toBe(503);
  await expect(dialog.getByText('העוזר לא זמין כרגע.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'שליחה למורה בוואטסאפ' })).toHaveAttribute('href', /^https:\/\/wa\.me\//);
  await page.route('**/api/ask', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ slug: qa.learner.code, question });
    await route.fulfill({ json: { answer: 'נחסיר 3 משני האגפים.' } });
  }, { times: 1 });
  await dialog.getByRole('button', { name: 'לנסות שוב' }).click();
  await expect(dialog.getByText('נחסיר 3 משני האגפים.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(launcher).toBeFocused();
}
