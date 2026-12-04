import { expect, test } from '@playwright/test';

const origin = 'https://meabeclick.com';

test('homepage offers booking and protected dashboards require a session', async ({ request }) => {
  const home = await request.get(origin, { maxRedirects: 0 });
  expect(home.status()).toBe(200);
  expect(await home.text()).toMatch(/href="\/booking(?:[?#"][^>]*|")/);
  for (const path of ['/app/dashboard', '/app/student', '/app/parent']) {
    const page = await request.get(origin + path, { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(page.status());
    expect(new URL(page.headers().location!, origin).origin).toBe(origin);
  }
});

test('availability serves well-formed slots and reports a working calendar', async ({ request }) => {
  const response = await request.get(origin + '/api/availability?duration=90', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  const result = await response.json();
  expect(Array.isArray(result.slots)).toBe(true);
  if (result.message === 'no_days') {
    expect(result.slots).toHaveLength(0);
  } else {
    expect(result.calendarConnected).toBe(true);
    expect(result.calendars).toBeGreaterThan(0);
    expect(result.calendarFailures).toBe(0);
    for (const slot of result.slots) {
      expect(typeof slot.start).toBe('string');
      expect(Number.isFinite(Date.parse(slot.start))).toBe(true);
    }
  }
});
