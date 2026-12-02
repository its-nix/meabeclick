import { test, expect } from './fixtures.mjs';

test('learning: the student can ask, retry and contact the tutor from the chat', async ({ qa }, info) => {
  const phone = info.project.name.endsWith('phone');
  const page = await qa.page('student', { colorScheme: 'dark', hasTouch: phone });
  if (phone) await page.setViewportSize({ width: 390, height: 700 });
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
  await page.goto(`/app/student?s=${qa.learner.code}&v=ask`);
  const log = page.getByRole('log', { name: 'שיחה עם העוזר' });
  const composer = page.getByRole('form', { name: 'כתיבת שאלה' });
  const input = composer.getByRole('textbox');
  const send = composer.getByRole('button', { name: 'שליחה', exact: true });
  const contact = page.getByRole('link', { name: 'למורה בוואטסאפ', exact: true });
  await expect(contact).toBeVisible();
  await expect(contact).toHaveCSS('border-top-style', 'none');
  const contactUrl = new URL(await contact.getAttribute('href'));
  expect(contactUrl.hostname).toBe('wa.me');
  expect(contactUrl.searchParams.get('text')).toBe('היי! יש לי שאלה על החומר:');
  await expect(input).toHaveCSS('direction', 'rtl');
  await expect(send).toBeDisabled();
  await expect(page.locator('header').getByRole('link', { name: 'מאה בקליק', exact: true })).toBeVisible();
  const documentOverflow = () => page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
  await expect.poll(documentOverflow).toBe(0);
  await expect.poll(() => log.evaluate(element => element.scrollHeight - element.clientHeight)).toBe(0);
  await qa.evidence(page, 'chat-empty');

  await input.fill(question);
  await input.press('Enter');
  await expect(log).toContainText('העוזר מכין תשובה…');
  await expect(page.getByRole('navigation', { name: 'ניווט ראשי' })).toBeHidden();
  await input.fill('מה השלב הבא?');
  await input.press('Enter');
  expect(requests).toHaveLength(1);
  finishAnswer();
  await expect(log.locator('[dir="ltr"]')).toContainText('2x = 8');
  await expect(input).toHaveValue('מה השלב הבא?');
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
  await expect.poll(documentOverflow).toBe(0);
  await expect(send).toBeInViewport({ ratio: 1 });
  await qa.evidence(page, 'chat-conversation');
});
