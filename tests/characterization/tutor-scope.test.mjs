import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, assertHidden } from './tutor-scope-fixture.mjs';

test('student URLs refuse unassigned learners before reading or writing', async t => {
  const f = await fixture(t);
  const tasks = [
    ['GET', '/api/students/:code/activity'],
    ['PATCH', '/api/students/:code', { notes: 'Scoped update' }],
    ['POST', '/api/students/:code/activity', { kind: 'homework', task: 'New task' }],
    ['PATCH', '/api/students/:code/activity', { kind: 'homework', id: f.homework, submitted: false }],
    ['POST', '/api/students/:code/link', { scope: 'student' }],
    ['GET', '/api/students/:code/native-results'],
    ['POST', '/api/students/:code/native-results', { resultId: f.result, outcome: 'correct' }],
    ['GET', '/api/portal/:code?kind=parent'],
    ['PATCH', '/api/portal/:code/homework', { id: f.homework, submitted: true }],
    ['GET', '/api/payments?student=:code'],
    ['POST', '/api/payments', { studentCode: ':code', amountAgorot: 12000, date: '2027-03-15' }],
    ['POST', '/api/students/import-local', { entries: [{ code: 'scope-a', notes: 'No partial import' }, { code: ':code', notes: 'Refused' }] }],
    ['GET', '/app/students/:code'],
    ['GET', '/app/plan/:code'],
    ['POST', '/api/plans', { code: ':code', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Practice' }],
    ['DELETE', `/api/students/:code/activity?id=${f.homework}`],
  ];
  const substitute = (value, code) => value === undefined ? undefined : JSON.parse(JSON.stringify(value).replaceAll(':code', code));
  for (const [method, route, body, target = 'scope-b'] of tasks) {
    await t.test(`${method} ${route}`, async () => {
      const path = route.replace(':code', target);
      await assertHidden(f, method, path, substitute(body, target), route.replace(':code', 'missing'), substitute(body, 'missing'));
      const allowed = await f.request(f.owner, method, path, substitute(body, target));
      assert.equal(allowed.status, 200, await allowed.text());
    });
  }
  for (const route of ['/api/students/:code/activity', '/api/portal/:code', '/app/students/:code']) {
    await assertHidden(f, 'GET', route.replace(':code', 'scope-none'), undefined, route.replace(':code', 'missing'));
    assert.equal((await f.request(f.owner, 'GET', route.replace(':code', 'scope-none'))).status, 200);
  }
});

test('tutor balances and links do not grant access to unassigned siblings', async t => {
  const f = await fixture(t);
  const own = await f.request(f.tutor, 'GET', '/api/payments?student=scope-a');
  assert.equal(own.status, 200);
  assert.equal((await own.json()).balance.owedAgorot, 12000);
  const portal = await f.request(f.tutor, 'GET', '/api/portal/scope-a?kind=parent');
  assert.equal(portal.status, 200);
  assert.equal((await portal.json()).balance.owedAgorot, 12000);
  await assertHidden(f, 'POST', '/api/students/scope-a/link', { scope: 'account' }, '/api/students/missing/link');
  assert.equal((await f.request(f.tutor, 'POST', '/api/students/scope-a/link', { scope: 'student' })).status, 200);
  assert.equal((await f.request(f.owner, 'POST', '/api/students/scope-a/link', { scope: 'account' })).status, 200);
});

