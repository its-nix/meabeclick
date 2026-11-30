import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sample from '../../src/lib/server/native-learning/review-sample.json' with { type: 'json' };

test('an invalid synthetic sample is unavailable to an owner', async () => {
  process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'sample-status-')), 'test.sqlite');
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier.startsWith('$server/')) return next(new URL('../../src/lib/server/' + specifier.slice(8), import.meta.url).href, context);
    return next(specifier, context);
  } });
  const original = sample.syntheticOnly;
  try {
    sample.syntheticOnly = false;
    const { POST } = await import('../../src/routes/api/native-activities/[bookingId]/+server.ts');
    const res = await POST({ params: { bookingId: 'sample' }, locals: { tutor: { role: 'owner', teacherId: 1 } },
      request: new Request('http://localhost', { method: 'POST', body: '{}' }) });
    assert.equal(res.status, 503);
    const unreadable = () => new Request('http://localhost', { method: 'POST', duplex: 'half',
      body: new ReadableStream({ start(controller) { controller.error(new Error('disconnected')); } }) });
    const locals = { tutor: { role: 'owner', teacherId: 1 } };
    assert.equal((await POST({ params: { bookingId: 'sample' }, locals, request: unreadable() })).status, 503);
    assert.equal((await POST({ params: { bookingId: '987' }, locals, request: unreadable() })).status, 404);
    sample.syntheticOnly = original;
    assert.equal((await POST({ params: { bookingId: 'sample' }, locals, request: unreadable() })).status, 400);
    const results = await import('../../src/routes/api/students/[code]/native-results/+server.ts');
    const E = await import('../../src/lib/server/entities.ts');
    const account = E.createAccount({ name: 'test', credential: 'test' });
    const student = E.createStudent({ code: 'visible', name: 'visible', accountId: account.id, credential: 'test' });
    for (const [code, status] of [[student.code,400],['missing',404]]) {
      assert.equal((await results.POST({ params: { code }, locals, request: unreadable() })).status,status);
    }
  } finally {
    sample.syntheticOnly = original;
    hooks.deregister();
  }
});
