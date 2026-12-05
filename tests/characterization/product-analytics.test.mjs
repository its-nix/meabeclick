import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { startServer } from './harness.mjs';

test('the analytics collector requires consent and forwards only approved event fields', async () => {
  const website = '930a77dd-bd9c-4857-b564-f62956a4ef82';
  const forwarded = [];
  const upstream = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    forwarded.push({ headers: request.headers, payload: JSON.parse(Buffer.concat(chunks)) });
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const app = await startServer({ env: {
    PRODUCT_ANALYTICS_WEBSITE_ID: website,
    PRODUCT_ANALYTICS_INTERNAL_URL: `http://127.0.0.1:${upstream.address().port}`,
  } });

  try {
    const payload = {
      website, url: '/booking', name: 'booking_submitted', id: 'private-account-id',
      referrer: 'https://example.invalid/private-token', data: { email: 'private@example.invalid' },
    };
    const submit = (type, fields, consent = '', kind = 'send', referrer) => fetch(`${app.baseUrl}/product-analytics/api/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', Cookie: consent,
        ...(referrer ? { Referer: referrer } : {}) },
      body: JSON.stringify({ type, payload: fields }),
    });
    const choice = 'maab_analytics_v1=events';
    assert.equal((await submit('event', payload)).status, 404);
    assert.equal((await submit('identify', payload, choice)).status, 400);
    assert.equal((await submit('event', { ...payload, url: '/booking?private=1' }, choice)).status, 400);
    assert.equal((await submit('event', { ...payload, website: 'other' }, choice)).status, 400);
    assert.equal((await submit('record', { website, events: [{}] }, choice, 'record')).status, 204);
    const replay = 'maab_analytics_v1=replay';
    for (const event of [
      { type: 4, data: { href: `${app.baseUrl}/?synthetic=private` } },
      { type: 5, data: { payload: { url: `${app.baseUrl}/#synthetic-private` } } },
    ]) {
      assert.equal((await submit('record', { website, events: [event] }, replay, 'record', `${app.baseUrl}/`)).status, 400);
    }
    assert.equal(forwarded.length, 0);

    assert.equal((await submit('event', payload, choice)).status, 200);
    assert.equal(forwarded.length, 1);
    assert.deepEqual(forwarded[0].payload, {
      type: 'event',
      payload: { website, url: '/booking', hostname: '127.0.0.1', title: '/booking', referrer: '', name: 'booking_submitted' },
    });
    assert.equal(forwarded[0].headers.cookie, undefined);

    const burst = await Promise.all(Array.from({ length: 100 }, () => submit('identify', payload, choice)));
    assert.ok(burst.some(response => response.status === 429), 'collector rejects bursts before forwarding');
    assert.equal(forwarded.length, 1);
  } finally {
    await app.stop();
    await new Promise(resolve => upstream.close(resolve));
  }
});
