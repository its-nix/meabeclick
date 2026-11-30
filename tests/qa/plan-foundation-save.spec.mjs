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
  const picker = page.getByRole('button', { name: 'הוספת יכולת קדם לחיזוק עבור ' + target.title });
  const edit = page.getByRole('button', { name: 'עדכון סטטוס עבור ' + target.title });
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
  await picker.click();
  await page.getByRole('group', { name: 'יכולות קדם עבור ' + target.title }).getByRole('button').first().click();
  await received.promise;
  try {
    await expect(picker).toBeDisabled();
    await expect(edit).toBeDisabled();
    await picker.evaluate(button => button.click());
    await edit.evaluate(button => button.click());
    expect(requests).toBe(1);
  } finally {
    pending.resolve();
  }
  await expect(picker).toHaveCount(0);
  await expect(edit).toBeEnabled();
  await page.reload();
  await expect(edit).toBeVisible();
  await expect(picker).toHaveCount(0);
});
