import { test, expect } from '@playwright/test';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Mount the shared fieldset in a native form so FormData uses real browser controls.
test('public-booking: saved intake clear choices survive collapsing and can be undone', async ({ page }) => {
  const bundle = await build({
    configFile: false, logLevel: 'error',
    plugins: [svelte()],
    build: { write: false, lib: { entry: 'tests/qa/fixtures/intake-form.mjs', name: 'IntakeFixture', formats: ['iife'] } },
  });
  await page.setContent('<form><button type="submit">Save</button></form>');
  await page.locator('form').evaluate(form => {
    form.onsubmit = event => {
      event.preventDefault();
      form.dataset.clears = JSON.stringify(new FormData(form).getAll('intake_clear'));
    };
  });
  await page.addScriptTag({ content: [bundle].flat()[0].output.find(item => item.type === 'chunk').code });
  const toggle = page.locator('button[aria-expanded]');
  const clears = page.getByRole('checkbox');
  await expect(page.getByRole('textbox', { name: /קישורים לחומרים/ })).toHaveCount(0);
  await toggle.click();
  await clears.nth(0).check();
  await toggle.click();
  const submit = page.getByRole('button', { name: 'Save' });
  await submit.click();
  await expect(page.locator('form')).toHaveAttribute('data-clears', '["exam"]');
  await toggle.click();
  await expect(clears.nth(0)).toBeChecked();
  await clears.nth(0).uncheck();
  await toggle.click();
  await submit.click();
  await expect(page.locator('form')).toHaveAttribute('data-clears', '[]');
});
