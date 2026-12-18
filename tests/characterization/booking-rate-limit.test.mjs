// tests/characterization/booking-rate-limit.test.mjs
//
// One client may send at most 20 booking requests an hour unless signed in as
// a tutor (src/lib/server/access-rate-limit.ts). Refused requests count too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, login } from './harness.mjs';

const book = (baseUrl, cookie) => fetch(`${baseUrl}/api/book`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: '{}',
});

test('the 21st booking request in an hour from one client is refused with 429', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    for (let n = 0; n < 20; n++) assert.equal((await book(baseUrl)).status, 400);
    const limited = await book(baseUrl);
    assert.equal(limited.status, 429);
    assert.match((await limited.json()).error, /נסו שוב בעוד שעה/);
  } finally { await stop(); }
});

test('a signed-in tutor is not limited', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const cookie = await login(baseUrl);
    for (let n = 0; n < 25; n++) assert.equal((await book(baseUrl, cookie)).status, 400);
  } finally { await stop(); }
});
