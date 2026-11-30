import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('credential issuance rechecks the signed owner after reading the request', async () => {
  process.env.DB_PATH = join(mkdtempSync(join(tmpdir(),'link-role-')),'test.sqlite');
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier.startsWith('$server/')) return next(new URL('../../src/lib/server/' + specifier.slice(8),import.meta.url).href,context);
    return next(specifier,context);
  } });
  try {
    const E = await import('../../src/lib/server/entities.ts');
    const { handle } = await import('../../src/lib/server/db.ts');
    const { POST } = await import('../../src/routes/api/students/[code]/link/+server.ts');
    const { validToken,makeToken } = await import('../../src/lib/server/auth.ts');
    const tutor = validToken(makeToken(E.ownerTeacher().id));
    const account = E.createAccount({name:'learner',credential:'learner'});
    E.createStudent({code:'scope',name:'scope',accountId:account.id,credential:'scope'});
    const request = new Request('http://localhost',{method:'POST',headers:{'Content-Type':'application/json'},
      duplex:'half',body:new ReadableStream({pull(controller) {
        handle().prepare("UPDATE teachers SET role='tutor' WHERE id=?").run(tutor.teacherId);
        controller.enqueue(new TextEncoder().encode('{"scope":"account"}'));
        controller.close();
      }})});
    const result = await POST({request,params:{code:'scope'},locals:{tutor}});
    assert.equal(result.status,401);
    assert.equal(handle().prepare('SELECT count(*) AS n FROM access_credentials').get().n,0);
  } finally { hooks.deregister(); }
});
