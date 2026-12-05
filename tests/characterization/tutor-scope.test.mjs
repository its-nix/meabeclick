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


test('Next dashboard data keeps tutor scope, owner-only fields and private caching', async t => {
  const f = await fixture(t);
  const dashboard = '/api/frontend/dashboard';

  const anonymous = await f.request('', 'GET', dashboard);
  assert.equal(anonymous.status, 302);
  assert.equal(anonymous.headers.get('location'), '/login?next=%2Fapp%2Fdashboard');
  assert.equal(anonymous.headers.get('cache-control'), 'private, no-store');

  const scoped = await f.request(f.tutor, 'GET', dashboard);
  assert.equal(scoped.status, 200);
  assert.equal(scoped.headers.get('cache-control'), 'private, no-store');
  const data = await scoped.json();
  assert.equal(data.role, 'tutor');
  assert.deepEqual(data.students.map(student => student.code), ['scope-a']);
  assert.deepEqual(data.tutors.map(tutor => tutor.id), [2]);
  assert.ok(data.nativePreparations.every(preparation => preparation.studentId === f.students['scope-a'].id));
  assert.equal(data.students[0].dueAgorot, null);
  assert.equal(data.balanceDueAgorot, null);
  assert.equal(data.finance, null);
  assert.equal(data.centralDrive, null);
  assert.equal(data.nativeWorkspace, null);

  const own = await f.request(f.tutor, 'GET', `${dashboard}?student=scope-a`);
  assert.equal(own.status, 200);
  assert.equal((await own.json()).detail.code, 'scope-a');

  const unrelated = await f.request(f.tutor, 'GET', `${dashboard}?student=scope-b`);
  const missing = await f.request(f.tutor, 'GET', `${dashboard}?student=missing`);
  assert.equal(unrelated.status, 404);
  assert.equal(missing.status, 404);
  assert.equal(unrelated.headers.get('cache-control'), 'private, no-store');
  assert.equal(await unrelated.text(), await missing.text());

  const owner = await f.request(f.owner, 'GET', dashboard);
  assert.equal(owner.status, 200);
  const ownerData = await owner.json();
  assert.ok(ownerData.students.some(student => student.code === 'scope-b'));
  assert.equal(typeof ownerData.balanceDueAgorot, 'number');
  assert.equal(ownerData.finance.dueAgorot, ownerData.balanceDueAgorot);
  const ownerDetail = await f.request(f.owner, 'GET', `${dashboard}?student=scope-a`);
  assert.equal((await ownerDetail.json()).finance, null);
});
