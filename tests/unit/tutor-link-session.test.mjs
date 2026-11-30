import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(),'link-role-')),'test.sqlite');

test('credential issuance rechecks the signed owner after reading the request', async () => {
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

test('demotion during a JSON upload revokes roster and ledger write access', async () => {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    for (const [prefix,path] of [['$server/','../../src/lib/server/'],['$lib/','../../src/lib/']]) {
      if (specifier.startsWith(prefix)) return next(new URL(path + specifier.slice(prefix.length),import.meta.url).href,context);
    }
    return next(specifier,context);
  } });
  try {
    const { handle } = await import('../../src/lib/server/db.ts');
    const { validToken,makeToken } = await import('../../src/lib/server/auth.ts');
    const db = handle();
    const E = await import('../../src/lib/server/entities.ts');
    const account = E.createAccount({name:'upload',credential:'upload'});
    E.createStudent({code:'upload',name:'upload',accountId:account.id,credential:'upload'});
    const inputs = [
      ['students','POST',{name:'foreign',subject:'Math'}],
      ['students/[code]','PATCH',{notes:'foreign'}],
      ['students/import-local','POST',{entries:[{code:'upload',notes:'foreign'}]}],
      ['payments','POST',{studentCode:'upload',amountAgorot:300,date:'2027-01-01'}],
      ['payments/mark','POST',{ids:[1],status:'void'}],
      ['payments/claim','DELETE',{ids:[1]}],
    ];
    for (const [route,method,body] of inputs) {
      db.exec("UPDATE teachers SET role='owner' WHERE id=1");
      const tutor = validToken(makeToken(1));
      const handler = (await import('../../src/routes/api/' + route + '/+server.ts'))[method];
      const request = new Request('http://localhost',{method,headers:{'Content-Type':'application/json'},
        duplex:'half',body:new ReadableStream({pull(controller) {
          db.exec("UPDATE teachers SET role='tutor' WHERE id=1");
          controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
          controller.close();
        }})});
      const result = await handler({request,params:{code:'upload'},locals:{tutor}});
      assert.equal(result.status,401,route);
    }
  } finally { hooks.deregister(); }
});
