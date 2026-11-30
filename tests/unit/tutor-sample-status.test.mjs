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
  } finally {
    sample.syntheticOnly = original;
    hooks.deregister();
  }
});
