import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, login } from './harness.mjs';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'owner-route-test-')), 'test.db');
registerHooks({
  resolve(specifier, context, next) {
    for (const [prefix, root] of [['$server/', '../../src/lib/server/'], ['$lib/', '../../src/lib/']]) {
      if (specifier.startsWith(prefix)) return next(new URL(root + specifier.slice(prefix.length), import.meta.url).href, context);
    }
    return next(specifier, context);
  },
});

// Non-owner login activates in the next stack layer. Supply the same authenticated
// locals the hook will produce there, directly to the real route handlers.
const routes = [
  ['api/calendar-failures', 'GET'],
  ['api/calendar-failures/[id]/resolve', 'POST'],
  ['api/central-drive', 'GET'], ['api/central-drive', 'POST'],
  ['api/enrollments/[id]', 'PATCH'],
  ['api/learning-feedback', 'GET'], ['api/learning-feedback', 'POST'],
  ['api/learning-pilot', 'POST'], ['api/payments/all', 'GET'],
  ['app/native-review-activities', 'GET'],
  ['app/metrics', 'load'], ['app/marketing', 'load'],
  ['app/library/connection', 'load'], ['app/library/connection', 'connect'],
  ['app/library/connection', 'verify'],
];

// Page loaders now live in src/lib/server/page-data/; app/metrics is still a page route.
const pageData = {
  'app/metrics': '../../src/routes/app/metrics/+page.server.ts',
  'app/marketing': '../../src/lib/server/page-data/marketing.ts',
  'app/library/connection': '../../src/lib/server/page-data/library-connection.ts',
};

test('owner-only handlers reject an authenticated tutor before reading request data or invoking services', async t => {
  const { handle } = await import('../../src/lib/server/db.ts');
  const changes = handle().prepare('SELECT total_changes() AS count');
  for (const [path, action] of routes) {
    await t.test(path + ' ' + action, async subtest => {
      const page = ['load', 'connect', 'verify'].includes(action);
      const mod = await import(page ? pageData[path] : '../../src/routes/' + path + '/+server.ts');
      const handler = mod[action] ?? mod.connectionActions[action];
      const event = new Proxy({ locals: { tutor: { teacherId: 2, role: 'tutor' }, authenticated: true } }, {
        get(target, key) {
          assert.equal(key, 'locals', 'accessed event.' + String(key) + ' before denying tutor');
          return target.locals;
        },
      });
      const before = changes.get().count;
      subtest.after(() => assert.equal(changes.get().count, before, path + ' wrote to the database'));
      let response;
      try { response = await handler(event); }
      catch (error) {
        assert.equal(error.status, 403);
        assert.equal(error.body.message, 'forbidden');
        return;
      }
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: 'forbidden' });
    });
  }
});

test('a signed-in owner reads administrative data and resolves a calendar failure', async t => {
  const server = await startServer();
  t.after(server.stop);
  const cookie = await login(server.baseUrl);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(server.dbPath, { timeout: 5000 });
  t.after(() => db.close());
  const { lastInsertRowid: id } = db.prepare(
    "INSERT INTO calendar_failures(name,start,message,at) VALUES ('QA','2030-01-01','Owner-only fixture','2030-01-01')"
  ).run();
  const request = (path, method = 'GET') => fetch(server.baseUrl + path, {
    method, redirect: 'manual', headers: { Cookie: cookie, Origin: server.baseUrl },
  });
  for (const path of ['/api/central-drive', '/api/learning-feedback', '/api/payments/all',
    '/app/metrics', '/app/marketing', '/app/library/connection']) {
    assert.equal((await request(path)).status, 200, path);
  }
  const failures = await (await request('/api/calendar-failures')).json();
  assert.ok(failures.failures.some(f => f.id === Number(id) && f.message === 'Owner-only fixture'));
  const resolved = await request('/api/calendar-failures/' + id + '/resolve', 'POST');
  assert.equal(resolved.status, 200);
  assert.deepEqual(await resolved.json(), { resolved: true });
  assert.equal(db.prepare('SELECT resolved FROM calendar_failures WHERE id=?').get(id).resolved, 1);
});
