// The health route answers whether the database answers, and says nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { healthz } from '../../../frontend/lib/server/health.ts';

test('healthz answers ok while the database answers', async () => {
  const db = openDatabase(':memory:');
  const res = healthz(() => db);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('healthz answers 503 when the database throws', async () => {
  const res = healthz(() => { throw new Error('x'); });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false });
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('the health route only delegates and skips the page policy', async () => {
  const { readFileSync } = await import('node:fs');
  const route = readFileSync('frontend/app/healthz/route.ts', 'utf8');
  assert.ok(route.trim().split('\n').length <= 6);
  assert.match(route, /export const GET = \(\) => healthz\(database\)/);
  const src = readFileSync('frontend/proxy.ts', 'utf8');
  const matcher = new RegExp(`^${JSON.parse(src.match(/matcher:\s*\[(".*")\]/)[1])}$`);
  assert.equal(matcher.test('/healthz'), false);
});
