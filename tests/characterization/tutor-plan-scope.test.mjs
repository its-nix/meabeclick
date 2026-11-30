import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, assertHidden, now, tutorCookie } from './tutor-scope-fixture.mjs';

test('plan events resolve the target student from the saved plan', async t => {
  const f = await fixture(t);
  const response = await f.request(f.owner, 'POST', '/api/plans',
    { code: 'scope-b', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Practice' });
  assert.equal(response.status, 200);
  const { plan } = await response.json();
  const path = `/api/plans/${plan.id}/events`;
  const body = { type: 'goal', goal: 'New next step' };
  await assertHidden(f, 'POST', path, body, '/api/plans/-1/events');
  assert.equal((await f.request(f.owner, 'POST', path, body)).status, 200);
});

test('a tutor plans only the subjects she teaches, and a foreign subject looks like an unknown one', async t => {
  const f = await fixture(t);
  const student = f.students['scope-a'];
  const english = Number(f.db.prepare("INSERT INTO enrollments (student_id, subject, teacher_id) VALUES (?, 'English', 3)").run(student.id).lastInsertRowid);
  const french = Number(f.db.prepare("INSERT INTO enrollments (student_id, subject) VALUES (?, 'French')").run(student.id).lastInsertRowid);
  const roster = await (await f.request(f.tutor, 'GET', '/api/students')).json();
  const ownRow = roster.students.find(s => s.code === student.code);
  assert.deepEqual(ownRow.enrollments.map(e => e.subject), ['מתמטיקה']);
  assert.equal(ownRow.subjects, 'מתמטיקה');
  const seedPlan = (enrollmentId, goal) => Number(f.db.prepare("INSERT INTO plans (student_id,enrollment_id,template_id,template_version,goal,created_at) VALUES (?,?,'math-5u',1,?,?)")
    .run(student.id, enrollmentId, goal, now).lastInsertRowid);
  const englishPlan = seedPlan(english, 'English-only goal');
  const frenchPlan = seedPlan(french, 'French-only goal');
  const substitute = tutorCookie(3);
  const created = await f.request(f.tutor, 'POST', '/api/plans',
    { code: 'scope-a', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Math goal' });
  assert.equal(created.status, 200);
  const math = await created.json();
  const mathPlan = math.plan.id;
  const mathSkill = math.tree[0].branches[0].skills[0];
  f.db.prepare("INSERT INTO plan_events(plan_id,node_id,type,status,at) VALUES (?,?,'status','independent',?)")
    .run(mathPlan, mathSkill.id, now);
  const progress = async cookie => (await (await f.request(cookie, 'GET', '/api/portal/scope-a')).json()).progress;
  assert.equal((await progress(f.tutor)).kind, 'skills');
  assert.notEqual((await progress(substitute)).kind, 'skills');

  const create = (cookie, subject) => f.request(cookie, 'POST', '/api/plans',
    { code: 'scope-a', subject, templateId: 'math-5u', goal: 'Second goal' });
  const unknown = await create(f.tutor, 'Chemistry');
  assert.equal(unknown.status, 400);
  const unknownBody = await unknown.text();
  for (const subject of ['English', 'French']) {
    const foreign = await create(f.tutor, subject);
    assert.equal(foreign.status, 400, subject);
    assert.equal(await foreign.text(), unknownBody, `${subject} must look like an unknown subject`);
  }
  assert.equal((await create(substitute, 'מתמטיקה')).status, 400, 'a substitute cannot plan math she does not teach');

  const stable = text => text.replaceAll(/nonce="[^"]+"/g, 'nonce=""');
  const page = async (cookie, query) => stable(await (await f.request(cookie, 'GET', `/app/plan/scope-a${query}`)).text());
  const foreignPage = await page(f.tutor, '?subject=English');
  assert.equal(foreignPage, await page(f.tutor, '?subject=Chemistry'));
  assert.match(foreignPage, /Math goal/, 'the default subject is her own');
  assert.doesNotMatch(foreignPage, /English|French/);
  const substitutePage = await page(substitute, '');
  assert.match(substitutePage, /English-only goal/, 'her default is the English plan she teaches');
  assert.doesNotMatch(substitutePage, /Math goal|French/);
  assert.equal(await page(substitute, `?subject=${encodeURIComponent('מתמטיקה')}`), await page(substitute, '?subject=Chemistry'));
  assert.match(await page(f.owner, '?subject=French'), /French-only goal/, 'the owner sees every subject');

  const body = { type: 'goal', goal: 'Changed' };
  const events = planId => `/api/plans/${planId}/events`;
  await assertHidden(f, 'POST', events(englishPlan), body, events(999999));
  await assertHidden(f, 'POST', events(frenchPlan), body, events(999999));
  assert.equal((await f.request(substitute, 'POST', events(mathPlan), body)).status, 404);
  assert.equal((await f.request(substitute, 'POST', events(frenchPlan), body)).status, 404);
  assert.equal((await f.request(substitute, 'POST', events(englishPlan), body)).status, 200);
  assert.equal((await f.request(f.tutor, 'POST', events(mathPlan), body)).status, 200);
  for (const planId of [mathPlan, englishPlan, frenchPlan]) {
    assert.equal((await f.request(f.owner, 'POST', events(planId), body)).status, 200);
  }

  const none = { code: 'scope-none', subject: 'מתמטיקה', templateId: 'math-5u', goal: 'Owner only' };
  await assertHidden(f, 'POST', '/api/plans', none);
  assert.equal((await f.request(f.owner, 'POST', '/api/plans', none)).status, 200);
});
