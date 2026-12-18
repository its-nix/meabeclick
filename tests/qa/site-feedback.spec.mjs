import { test, expect } from './fixtures.mjs';

// The public feedback form, through the unified runtime. The harness leaves
// GITHUB_FEEDBACK_TOKEN unset, so a message is stored and not filed anywhere.
const message = page => page.getByLabel('ההודעה', { exact: true });
const sendButton = page => page.getByRole('button', { name: 'שליחת המשוב' });

test('site-feedback: a visitor follows the footer link, sends a message, and it is stored with no contact details', async ({ qa }) => {
  const page = await qa.page('anonymous');
  await page.goto('/privacy');
  await page.getByRole('navigation', { name: 'קישורים' }).getByRole('link', { name: 'משוב', exact: true }).click();
  await expect(page).toHaveURL(/\/feedback$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // The warning about personal details is visible before anything is typed.
  await expect(page.getByText('מספרי טלפון').first()).toBeVisible();
  await expect(sendButton(page)).toBeDisabled();

  await message(page).fill('הכפתור לא עובד בדף ההזמנה');
  await expect(sendButton(page)).toBeEnabled();
  await sendButton(page).click();
  await expect(page.getByRole('status')).toContainText('תודה! קיבלנו את ההודעה.');
  await expect(message(page)).toHaveValue('');
  await qa.evidence(page, 'feedback-sent');

  const saved = qa.row(`SELECT message, page, sent_at, attempts FROM site_feedback WHERE message = ?`, 'הכפתור לא עובד בדף ההזמנה');
  expect(saved, 'the message is stored').toBeTruthy();
  expect(saved.page).toBeNull();
  expect(saved.sent_at, 'no token, so nothing is filed').toBeNull();
  const columns = qa.row(`SELECT group_concat(name) AS names FROM pragma_table_info('site_feedback')`).names;
  expect(columns, 'nothing that identifies the visitor is stored').not.toMatch(/ip|name|phone|email|session|cookie/i);
});

test('site-feedback: the page a visitor came from is prefilled for a site path only, and a hidden bot field drops the message', async ({ qa }) => {
  const page = await qa.page('anonymous');
  await page.goto('/feedback?from=/booking');
  await expect(page.getByLabel(/באיזה עמוד/)).toHaveValue('/booking');
  await message(page).fill('הודעה עם עמוד');
  await sendButton(page).click();
  await expect(page.getByRole('status')).toContainText('תודה!');
  expect(qa.row(`SELECT page FROM site_feedback WHERE message = ?`, 'הודעה עם עמוד').page).toBe('/booking');

  await page.goto('/feedback?from=https://evil.example/x');
  await expect(page.getByLabel(/באיזה עמוד/)).toHaveValue('');

  // A bot fills the hidden field: answered like a success, nothing stored.
  const bot = await qa.request('/api/feedback', { method: 'POST', json: { message: 'ספאם של בוט', hp_field: 'http://spam.example' } });
  expect(bot.status).toBe(200);
  expect(qa.row(`SELECT count(*) AS n FROM site_feedback WHERE message = ?`, 'ספאם של בוט').n).toBe(0);
});

test('site-feedback: a refused or failed send keeps the visitor\'s text and over-limit text is never cut', async ({ qa }) => {
  const page = await qa.page('anonymous');
  await page.goto('/feedback');
  const draft = message(page);
  for (const [label, handler, text] of [
    ['429', route => route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"too many"}' }), 'ההודעה נשארה כאן'],
    ['500', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' }), 'היא נשארה כאן'],
    ['network', route => route.abort('failed'), 'היא נשארה כאן'],
  ]) {
    await page.route('**/api/feedback', handler);
    await draft.fill(`טיוטה ${label}`);
    await sendButton(page).click();
    await expect(page.getByRole('status')).toContainText(text);
    await expect(draft).toHaveValue(`טיוטה ${label}`);
    await page.unroute('**/api/feedback');
  }
  expect(qa.row(`SELECT count(*) AS n FROM site_feedback WHERE message LIKE 'טיוטה%'`).n, 'nothing reached the database').toBe(0);

  await draft.fill('א'.repeat(2000));
  await draft.press('ControlOrMeta+Home');
  await draft.pressSequentially('ב');
  // 2001 letters, all kept: the old text is intact and the new letter is in it.
  await expect.poll(async () => (await draft.inputValue()).length).toBe(2001);
  const kept = await draft.inputValue();
  expect(kept.split('א').length - 1, 'every original letter is still there').toBe(2000);
  expect(kept.split('ב').length - 1, 'the new letter is there').toBe(1);
  await expect(sendButton(page)).toBeDisabled();
  await expect(page.getByText('ההודעה ארוכה מדי')).toBeVisible();
  await draft.press('Backspace');
  await expect(sendButton(page)).toBeEnabled();
  await qa.evidence(page, 'feedback-limit');
});
