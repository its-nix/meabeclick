import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, assertHidden, now, sample, tutorCookie } from './tutor-scope-fixture.mjs';

test('a tutor reports on a lesson booked with them even when the enrollment has no tutor on record',
  async t => {
  const f = await fixture(t);
  const student = f.students['scope-none'];
  const bookingId = f.booking(student, 2, 'needs-preparation');
  const created = await (await f.request(f.owner, 'POST', '/api/plans',
    { code: student.code, subject: 'מתמטיקה', templateId: 'math-5u', goal: 'בגרות' })).json();
  const skill = created.tree[0].branches[0].skills[0];
  const page = await f.request(f.tutor, 'GET', `/app/report/${bookingId}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  if (process.env.MEABECLICK_TEST_RUNTIME === 'next') {
    const response = await f.request(f.tutor, 'GET', `/api/frontend/report/${bookingId}`);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.planId, created.plan.id);
    assert.equal(data.canOpenEnrollmentPlan, false);
    assert.ok([...data.suggested, ...data.rest].some(item => item.id === skill.id));
  } else {
    assert.match(html, new RegExp(`planId:${created.plan.id},canOpenEnrollmentPlan:false`));
    assert.match(html, new RegExp(`id:${skill.id},`));
  }
  await assertHidden(f, 'GET', `/app/plan/${student.code}`);
  await assertHidden(f, 'POST', `/api/plans/${created.plan.id}/events`, { type: 'goal', goal: 'outside report' });
  const filed = await f.request(f.tutor, 'POST', '/api/reports', { bookingId, entries: [{ nodeId: skill.id, status: 'guided' }] });
  assert.equal(filed.status, 200);
  const saved = await filed.json();
  assert.equal(saved.canOpenEnrollmentPlan,false);
  assert.equal(saved.plan.id, created.plan.id);
  assert.ok(saved.events.some(e => e.node_id === skill.id && e.status === 'guided'));
});

test('a substitute can save a report without opening the enrollment teacher’s plan', async t => {
  const f = await fixture(t);
  const student = f.students['scope-b'];
  const extra = f.db.prepare("INSERT INTO enrollments (student_id, subject, teacher_id) VALUES (?, 'English', 2)")
    .run(student.id).lastInsertRowid;
  const planId = f.db.prepare("INSERT INTO plans (student_id,enrollment_id,template_id,template_version,goal,created_at) VALUES (?,?,'math-5u',1,'Private plan',?)")
    .run(student.id, extra, now).lastInsertRowid;
  const skillId = Number(f.db.prepare("INSERT INTO plan_nodes(plan_id,key,kind,title,position) VALUES (?,'private','skill','private-skill-marker',0)").run(planId).lastInsertRowid);
  // A substitute teaches this lesson despite the enrollment being assigned to tutor 2.
  f.db.prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(extra, f.bBooking);
  await assertHidden(f, 'GET', `/app/report/${f.bBooking}`, undefined, '/app/report/999999');
  const substitute = tutorCookie(3);
  const form = await f.request(substitute, 'GET', `/app/report/${f.bBooking}`);
  assert.equal(form.status, 200);
  const formHtml = await form.text();
  if (process.env.MEABECLICK_TEST_RUNTIME === 'next') {
    const response = await f.request(substitute, 'GET', `/api/frontend/report/${f.bBooking}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).planId, null);
    assert.ok(!formHtml.includes('private-skill-marker'));
  } else {
    assert.match(formHtml, /planId:null/);
  }
  assert.doesNotMatch(formHtml, /יצירת תכנית/);
  const report = { bookingId: f.bBooking, note: 'Private lesson', entries: [] };
  const attempt = await f.request(substitute, 'POST', '/api/reports', { ...report, entries: [{ nodeId: skillId, status: 'needs_review' }] });
  assert.equal(attempt.status, 400);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM plan_events WHERE node_id=?').get(skillId).n, 0);
  await assertHidden(f, 'POST', '/api/reports', report, '/api/reports', { ...report, bookingId: -1 });
  assert.equal((await f.request(tutorCookie(3), 'POST', '/api/reports', report)).status, 200);
  await assertHidden(f, 'POST', '/api/reports', report);
  await assertHidden(f, 'POST', '/api/reports', { bookingId: f.bBooking, retryDelivery: true });
});

test('note-only filing returns no plan if the enrollment changes before the response', async t => {
  const f = await fixture(t), student = f.students['scope-a'];
  const created = await f.request(f.tutor,'POST','/api/plans',{code:student.code,subject:'מתמטיקה',templateId:'math-5u',goal:'Private goal'});
  assert.equal(created.status,200);
  f.db.exec(`CREATE TRIGGER transfer_after_filing AFTER INSERT ON lesson_report_notes BEGIN
    UPDATE enrollments SET teacher_id=3 WHERE id=(SELECT enrollment_id FROM lesson_reports WHERE id=NEW.report_id);
    END`);
  const saved = await f.request(f.tutor,'POST','/api/reports',{bookingId:f.ownBooking,note:'Substitute note',entries:[]});
  assert.equal(saved.status,200);
  const { report,plan,tree,events,canOpenEnrollmentPlan } = await saved.json();
  assert.equal(canOpenEnrollmentPlan,false);
  assert.equal(report.note,'Substitute note');
  assert.deepEqual([plan,tree,events],[null,[],[]]);
});

test('a booking moved during filing never redirects the saved report to the replacement subject', async t => {
  const f = await fixture(t);
  const student = f.students['scope-a'];
  const original = f.db.prepare('SELECT enrollment_id FROM bookings_v2 WHERE id=?').get(f.ownBooking);
  const replacement = f.db.prepare("INSERT INTO enrollments(student_id, subject, teacher_id) VALUES (?, 'English', 2)")
    .run(student.id).lastInsertRowid;
  f.db.prepare("INSERT INTO plans(student_id,enrollment_id,template_id,template_version,goal,created_at) VALUES (?,?,'math-5u',1,'Replacement plan',?)")
    .run(student.id, replacement, now);
  f.db.exec(`CREATE TRIGGER move_after_filing AFTER INSERT ON lesson_report_notes BEGIN
    UPDATE bookings_v2 SET enrollment_id=${Number(replacement)}
    WHERE id=(SELECT booking_id FROM lesson_reports WHERE id=NEW.report_id);
    END`);
  const saved = await f.request(f.tutor, 'POST', '/api/reports', {
    bookingId: f.ownBooking, note: 'Original subject', entries: [],
  });
  assert.equal(saved.status, 200);
  const result = await saved.json();
  assert.equal(result.report.enrollment_id, original.enrollment_id);
  assert.equal(result.report.note, 'Original subject');
  assert.equal(result.planTarget, null);
  assert.equal(result.canOpenEnrollmentPlan, false);
  assert.deepEqual([result.plan, result.tree, result.events], [null, [], []]);
});

test('a saved report stays with the original enrollment after the lesson is reassigned', async t => {
  const f = await fixture(t);
  const student = f.students['scope-a'];
  const note = 'Original enrollment note';
  const saved = await f.request(f.tutor, 'POST', '/api/reports', { bookingId: f.ownBooking, note });
  assert.equal(saved.status, 200);
  const original = await f.request(f.tutor, 'GET', '/app/report/' + f.ownBooking);
  assert.equal(original.status, 200);
  assert.ok((await original.text()).includes(note));
  const replacement = f.db.prepare("INSERT INTO enrollments(student_id, subject, teacher_id) VALUES (?, 'English', 3)")
    .run(student.id).lastInsertRowid;
  f.db.prepare('UPDATE bookings_v2 SET enrollment_id=?, teacher_id=3 WHERE id=?').run(replacement, f.ownBooking);
  const reassigned = tutorCookie(3);
  const page = await f.request(reassigned, 'GET', '/app/report/' + f.ownBooking);
  assert.equal(page.status, 404);
  assert.ok(!(await page.text()).includes(note));
  const correction = await f.request(reassigned, 'POST', '/api/reports', { bookingId: f.ownBooking, note: 'Replacement note' });
  assert.equal(correction.status, 409);
  assert.equal(f.db.prepare('SELECT note FROM lesson_reports WHERE booking_id=?').get(f.ownBooking).note, note);
});
