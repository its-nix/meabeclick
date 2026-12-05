import { expect, test } from '@playwright/test';

const origin = 'https://meabeclick.com';

test('homepage offers booking and protected dashboards require a session', async ({ request }) => {
  const home = await request.get(origin, { maxRedirects: 0 });
  expect(home.status()).toBe(200);
  expect(await home.text()).toMatch(/href="\/booking(?:[?#"][^>]*|")/);
  const booking = await request.get(origin + '/booking', { maxRedirects: 0 });
  expect(booking.status()).toBe(200);
  for (const [path, signIn] of [
    ['/app/dashboard', '/login'],
    ['/app/student', '/portal'],
    ['/app/parent', '/portal'],
  ]) {
    const page = await request.get(origin + path, { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(page.status());
    const destination = new URL(page.headers().location!, origin);
    expect(destination.origin).toBe(origin);
    expect(destination.pathname).toBe(signIn);
  }
});

test('availability serves well-formed slots and reports a working calendar', async ({ request }) => {
  const response = await request.get(origin + '/api/availability?duration=90', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  const result = await response.json();
  expect(Array.isArray(result.slots)).toBe(true);
  expect(result.calendarConnected).toBe(true);
  expect(result.calendars).toBeGreaterThan(0);
  expect(result.calendarFailures).toBe(0);
  for (const slot of result.slots) {
    expect(typeof slot.start).toBe('string');
    expect(Number.isFinite(Date.parse(slot.start))).toBe(true);
  }
});
