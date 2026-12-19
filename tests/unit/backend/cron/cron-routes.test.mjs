import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createCronHandlers } from '../../../../frontend/lib/server/cron/handlers.ts';
import { freshDb, lesson, now, recordingMailer } from './cron-fixture.mjs';

function deps() {
  const db = freshDb();
  lesson(db, 5);
  const { sent, mailer } = recordingMailer();
  const texts = [];
  return { sent, texts, deps: { db, mailer, whatsapp: async (t) => { texts.push(t); return true; }, backupDir: '/nonexistent', cronKey: 'right', now: () => now } };
}

const post = (key) => new Request('http://x/cron', { method: 'POST', headers: key ? { 'x-cron-key': key } : {} });

test('cron routes need the key and POST', async () => {
  for (const name of ['remindFamily', 'remindCalendar', 'opsHealth']) {
    const { sent, texts, deps: d } = deps();
    const h = createCronHandlers(d);
    for (const key of [null, 'wrong']) {
      const res = await h[name](post(key));
      assert.equal(res.status, 401, `${name} ${key}`);
      assert.deepEqual(await res.json(), { error: 'unauthorized' });
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }
    assert.equal(sent.length + texts.length, 0, `${name} sent nothing without the key`);
    assert.equal(d.db.prepare('SELECT COUNT(*) AS n FROM reminders').get().n, 0);
    const get = await h[name](new Request('http://x/cron', { headers: { 'x-cron-key': 'right' } }));
    assert.equal(get.status, 405);
    assert.equal(get.headers.get('allow'), 'POST');
  }
  const { deps: d1 } = deps();
  const r1 = await createCronHandlers(d1).remindFamily(post('right'));
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { considered: 1, sent: 1, failed: 0 });
  assert.equal(r1.headers.get('cache-control'), 'no-store');
  const { deps: d2 } = deps();
  const r2 = await createCronHandlers(d2).remindCalendar(post('right'));
  assert.equal(r2.status, 200);
  assert.deepEqual(await r2.json(), { channel: 'whatsapp', sent: 1 });
});

test('a server with no cron key lets nobody in', async () => {
  const { deps: d } = deps();
  const res = await createCronHandlers({ ...d, cronKey: undefined }).remindFamily(post('anything'));
  assert.equal(res.status, 401);
});

test('every cron route only delegates', () => {
  const names = readdirSync('frontend/app/cron');
  for (const want of ['remind-family', 'remind-calendar', 'ops-health', 'report-prompt']) assert.ok(names.includes(want), want);
  for (const name of names) {
    const src = readFileSync(`frontend/app/cron/${name}/route.ts`, 'utf8');
    assert.match(src, /export const POST/, name);
    assert.doesNotMatch(src, /export const GET|export function GET/, name);
    assert.ok(src.trim().split('\n').length <= 6, name);
  }
});
