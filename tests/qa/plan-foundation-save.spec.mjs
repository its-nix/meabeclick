import { test, expect } from './fixtures.mjs';

test('tutor-profile: a pending foundation save prevents overlapping plan edits', async ({ qa }) => {
  const create = await qa.request('/api/plans', { method: 'POST', json: {
    code: qa.sibling, subject: 'מתמטיקה', templateId: 'math-9', goal: 'חיזוק',
  } });
  expect(create.status).toBe(200);
  const { plan, tree } = await create.json();
  const skills = tree.flatMap(topic => topic.branches.flatMap(branch => branch.skills));
  const target = skills.find(skill => skill.key === 'alg.expr.distrib');
  const path = `/api/plans/${plan.id}/events`;
  const status = await qa.request(path, { method: 'POST', json: {
    type: 'status', nodeId: target.id, status: 'needs_review',
  } });
  expect(status.status).toBe(200);
  const page = await qa.page('tutor');
  await page.goto(`/app/plan/${qa.sibling}?filter=needs_review`);
  const edit = page.getByRole('button', { name: 'עדכון סטטוס עבור ' + target.title });
  const dialog = page.getByRole('dialog', { name: target.title });
  const foundations = dialog.getByRole('group', { name: 'יכולות קדם עבור ' + target.title });
  const saveStatus = dialog.getByRole('button', { name: /^(שמירת סטטוס|שומרים…)$/ });
  const pending = Promise.withResolvers();
  const received = Promise.withResolvers();
  let requests = 0;
  await page.route('**' + path, async route => {
    requests++;
    if (requests === 1) {
      received.resolve();
      await pending.promise;
    }
    await route.continue();
  });
  await edit.click();
  await expect(dialog).toBeVisible();
  const picker = foundations.getByRole('button').first();
  const pickerName = await picker.getAttribute('aria-label');
  expect(pickerName).toMatch(/^הוספה לתכנית: ./);
  const chosen = foundations.getByRole('button', { name: pickerName, exact: true });
  await chosen.click();
  await received.promise;
  try {
    // Every other plan edit in the open skill waits for the pending foundation save.
    await expect(chosen).toBeDisabled();
    await expect(saveStatus).toBeDisabled();
    const controls = dialog.locator('button:not([aria-label="סגירה"]), select, textarea');
    expect(await controls.count()).toBeGreaterThan(3);
    for (const control of await controls.all()) await expect(control).toBeDisabled();
    await chosen.evaluate(button => button.click());
    await saveStatus.evaluate(button => button.click());
    expect(requests).toBe(1);
  } finally {
    pending.resolve();
  }
  await expect(dialog.getByRole('status')).toHaveText('השינויים נשמרו.');
  await expect(chosen).toHaveCount(0);
  await expect(saveStatus).toBeEnabled();
  expect(requests).toBe(1);
  await page.reload();
  await edit.click();
  await expect(dialog).toBeVisible();
  await expect(saveStatus).toBeEnabled();
  await expect(chosen).toHaveCount(0);
});
