import { test, expect } from './fixtures.mjs';

test.use({ studentAssistant: true });

test.describe('assistant deferred', () => {
  test.use({ studentAssistant: false });
  test('learning: the student pages hide the deferred assistant', async ({ qa }) => {
    const page = await qa.page('student');
    const launcher = page.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('button', { name: 'עזרה', exact: true });
    await page.route('**/api/family', route => route.request().method() === 'DELETE'
      ? route.fulfill({ status: 503 }) : route.fallback());
    const expectHidden = async () => {
      // Confirm client handlers work before testing a launcher mounted by an effect.
      const signOut = page.getByRole('button', { name: 'יציאה', exact: true, includeHidden: true });
      await expect(async () => {
        await signOut.dispatchEvent('click');
        await expect(page.getByText('לא הצלחנו לצאת. נסו שוב.')).toBeAttached({ timeout: 750 });
      }).toPass({ timeout: 8000 });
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
  await checkNextAssistant(qa, page);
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
