import { expect, test } from '@playwright/test';

const origin = 'https://meabeclick.com';

test('the home page offers booking and the booking page answers', async ({ request }) => {
  const home = await request.get(origin, { maxRedirects: 0 });
  expect(home.status()).toBe(200);
  expect(await home.text()).toMatch(/href="\/book(?:[?#"][^>]*|")/);
  const book = await request.get(origin + '/book', { maxRedirects: 0 });
  expect(book.status()).toBe(200);
});

test('the old booking link goes to the new booking page', async ({ request }) => {
  const old = await request.get(origin + '/booking', { maxRedirects: 0 });
  expect(old.status()).toBe(308);
  expect(new URL(old.headers().location!, origin).pathname).toBe('/book');
});

test('the tutor and student pages require a session', async ({ request }) => {
  for (const path of ['/tutor', '/student']) {
    const page = await request.get(origin + path, { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(page.status());
    const destination = new URL(page.headers().location!, origin);
    expect(destination.origin).toBe(origin);
    expect(destination.pathname).toBe('/signin');
  }
});

test('the health check answers', async ({ request }) => {
  const health = await request.get(origin + '/healthz', { maxRedirects: 0 });
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ ok: true });
});
