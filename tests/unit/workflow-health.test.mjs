// Six MVP workflows: failure and stall signals in the sanitized runtime
// report (runtime-health.ts). Synthetic rows only; asserts counts, ages and
// codes, never names, IDs or content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'workflow-health-')), 'results.db');
process.env.NATIVE_LESSON_AUTHORING_ENABLED = 'true';
process.env.LEARNING_FEEDBACK_ENABLED = 'true';
const RH = await import('../../src/lib/server/runtime-health.ts');
const { handle } = await import('../../src/lib/server/db.ts');
const { claimNativeLessonJob, renewNativeLessonLease } = await import('../../src/lib/server/native-learning/jobs.ts');
const { claimFeedbackReview, completeFeedbackReview } = await import('../../src/lib/server/learning-feedback/store.ts');
const db = handle();
db.exec('PRAGMA foreign_keys = OFF');

const NOW = new Date('2026-12-05T10:00:00Z');
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const healthyMarketing = { available: true, status: 'ok', ready: true, blockerCodes: [], checkedAt: ago(5), ageSeconds: 300, healthy: true };
const health = (marketing = healthyMarketing) => RH.workflowHealth(NOW, marketing);
const byId = (h, id) => h.workflows.find(w => w.id === id);
const SECRET = 'Private Learner Name';
const addBooking = (id, startsAt, status = 'confirmed', studentId = 1) => db.prepare(
  'INSERT INTO bookings_v2 (id,student_id,start,end,at,status) VALUES (?,?,?,?,?,?)',
).run(id, studentId, startsAt, startsAt, ago(60 * 96), status);
const addJob = (booking, state, { lease = null, retry = null, code = null, updated = ago(1), snapshot = JSON.stringify({ student: SECRET }), studentId = 1 } = {}) => db.prepare(
  `INSERT INTO native_lesson_jobs
    (booking_id,student_id,state,snapshot,attempts,lease_until,retry_at,error_code,reason,created_at,updated_at) VALUES (?,?,?,?,1,?,?,?,?,?,?)`,
).run(booking, studentId, state, snapshot, lease, retry, code, SECRET, ago(300), updated);

test('an empty system is ok across all six workflows', () => {
  const h = health();
  assert.equal(h.status, 'ok', h.alerts.join());
  assert.deepEqual(h.workflows.map(w => [w.id, w.status]), ['W1', 'W2', 'W3', 'W4', 'W5', 'W6'].map(id => [id, 'ok']));
  assert.deepEqual(h.engine, { available: true, down: false, kind: null, retryAt: null });
});

test('W1 counts settled fallbacks, excluding active claims and answered placeholders', t => {
  t.after(() => db.exec('DELETE FROM booking_questionnaires'));
  const add = (id, created, failure, answers = null) => db.prepare(`INSERT INTO booking_questionnaires
    (booking_id,student_id,account_id,evidence_json,evidence_hash,result_json,created_at,answers_json) VALUES (?,1,1,?,'h',?,?,?)`)
    .run(id, JSON.stringify({ name: SECRET }), JSON.stringify({ source: 'fallback', failure, questions: [{ text: SECRET }] }), created, answers);
  add(101, ago(60), 'engine-timeout');
  add(102, ago(120), 'invalid-output');
  add(103, ago(60 * 30), 'engine-auth'); // outside the 24 h window
  add(105, ago(25 / 60).replace('T', ' ').slice(0, 19), 'in-progress');
  add(106, ago(10), 'in-progress', '{"q1":"synthetic"}');
  add(107, ago(10), null);
  for (const id of [108, 109, 110]) add(id, ago(10), 'rate-limit');
  assert.deepEqual(byId(health(), 'W1').alerts, []);
  add(104, ago(10), 'in-progress');
  const w1 = byId(health(), 'W1');
  assert.equal(w1.failedRecent, 3);
  assert.deepEqual(w1.codes, { 'engine-timeout': 1, 'invalid-output': 1, interrupted: 1 });
  assert.deepEqual(w1.alerts, ['W1_QUESTIONNAIRE_FALLBACKS']);
  assert.equal(w1.stalled, 0, 'legacy placeholders have no recorded generation start');
});

test('W1 uses durable generation outcomes for fallbacks that were shown to families', t => {
  t.after(() => db.exec('DELETE FROM booking_questionnaires'));
  const insert = db.prepare(`INSERT INTO booking_questionnaires
    (booking_id,student_id,account_id,evidence_json,evidence_hash,result_json,created_at,answers_json,
      fallback_presented_at,generation_started_at,generation_finished_at,generation_failure)
    VALUES (?,1,1,'{}','fixture',?,?,?,?,?,?,?)`);
  const displayed = JSON.stringify({ source: 'fallback', failure: 'in-progress', questions: [{ text: SECRET }] });
  const started = ago(10);
  insert.run(111, displayed, started, null, started, started, ago(9), null); // finished successfully
  insert.run(112, displayed, started, '{}', started, started, ago(9), 'engine-timeout');
  insert.run(113, displayed, ago(0.5), null, null, ago(0.5), null, null); // still running
  insert.run(114, JSON.stringify({ source: 'skipped', failure: null }), started, null, null, null, null, null);
  insert.run(115, 'unreadable fixture', started, null, null, null, null, null);
  const healthy = byId(health(), 'W1');
  assert.deepEqual(healthy.codes, { 'engine-timeout': 1 });
  assert.deepEqual(healthy.alerts, []);
  assert.equal(healthy.stalled, 0);
  insert.run(116, displayed, started, '{}', started, started, null, null);
  const w1 = byId(health(), 'W1');
  assert.deepEqual(w1.codes, { 'engine-timeout': 1, interrupted: 1 });
  assert.equal(w1.stalled, 1);
  assert.equal(w1.oldestStalledSeconds, 600);
  assert.deepEqual(w1.alerts, ['W1_QUESTIONNAIRE_FALLBACKS']);
  assert.ok(!JSON.stringify(w1).includes(SECRET));
  const healthAfter = (minutes) => byId(RH.workflowHealth(new Date(ago(-minutes)), healthyMarketing), 'W1');
  assert.deepEqual(healthAfter(23 * 60).alerts, ['W1_QUESTIONNAIRE_FALLBACKS'], 'a daily check can still see the interruption');
  assert.deepEqual(healthAfter(24 * 60).alerts, []);
});

test('W2 reports failures across a daily check gap and measures expired leases and overdue retries', t => {
  t.after(() => {
    process.env.NATIVE_LESSON_AUTHORING_ENABLED = 'true';
    db.exec('DELETE FROM native_lesson_jobs; DELETE FROM bookings_v2');
  });
  for (const booking of [201, 202, 203]) addBooking(booking, ago(-60));
  addJob(201, 'preparing', { lease: ago(2) });
  addJob(202, 'failed', { retry: ago(60).replace('T', ' ').slice(0, 19), code: 'engine-quota' });
  addJob(203, 'preparing', { lease: ago(30) });
  addJob(204, 'failed', { code: 'native_review_blocked', updated: ago(60 * 26) });
  addJob(205, 'failed', { code: 'native_review_blocked', updated: ago(60 * 49) });
  addJob(206, 'failed', { code: 'paused' });
  addJob(207, 'failed', { code: 'disabled' });
  addJob(208, 'review'); // real tutor approval hold
  addBooking(209, ago(-60));
  addJob(209, 'preparing', { lease: ago(45), snapshot: '{"reviewRecheck":{}}' });
  let w2 = byId(health(), 'W2');
  assert.equal(w2.status, 'degraded');
  assert.equal(w2.failedRecent, 1);
  assert.deepEqual(w2.codes, { native_review_blocked: 1 });
  assert.equal(w2.stalled, 2);
  assert.equal(w2.oldestStalledSeconds, 3600);
  assert.deepEqual(w2.alerts, ['W2_LESSON_JOB_FAILED', 'W2_LESSON_JOB_STALLED']);

  process.env.NATIVE_LESSON_AUTHORING_ENABLED = 'false';
  w2 = byId(health(), 'W2');
  assert.equal(w2.stalled, 2, 'still counted');
  assert.deepEqual(w2.alerts, ['W2_LESSON_JOB_FAILED'], 'a disabled worker is not a stall alert');
});

test('W2 excludes retries and queued work behind an active lease and uses actual queue eligibility', t => {
  t.after(() => db.exec('DELETE FROM native_lesson_jobs; DELETE FROM bookings_v2'));
  const queue = (id, state, start, extra, status) => {
    addBooking(id, start, status, extra?.studentId);
    addJob(id, state, { updated: ago(40), ...extra });
  };
  queue(210, 'failed', ago(-60), { retry: ago(30) });
  queue(211, 'queued', ago(-60));
  queue(212, 'queued', ago(-72 * 60 + 2)); // entered the horizon 2 minutes ago
  queue(213, 'queued', ago(-73 * 60));
  queue(214, 'queued', ago(-60), {}, 'cancelled');
  queue(215, 'review', ago(-60));
  queue(216, 'preparing', ago(-60), { lease: ago(-8), studentId: 2 });
  assert.equal(byId(health(), 'W2').stalled, 0);
  db.prepare("UPDATE native_lesson_jobs SET state='review' WHERE booking_id=216").run();
  const w2 = byId(health(), 'W2');
  assert.equal(w2.stalled, 2);
  assert.equal(w2.oldestStalledSeconds, 40 * 60);
  assert.deepEqual(w2.alerts, ['W2_LESSON_JOB_STALLED']);
});

test('W2 follows the renewed deadline and reports the third expiry as a coded failure', t => {
  t.after(() => db.exec('DELETE FROM native_lesson_jobs; DELETE FROM bookings_v2'));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const healthNow = () => byId(RH.workflowHealth(new Date(), healthyMarketing), 'W2');
  addBooking(217, ago(-60));
  addJob(217, 'queued');
  const first = claimNativeLessonJob();
  const minute = 60_000;
  const w2Runbook = readFileSync(new URL('../../docs/operations/reliability-monitoring.md', import.meta.url), 'utf8')
    .split('\n').find(line => line.startsWith('| W2 Lesson generation |'));
  const leaseMinutes = (Date.parse(first.leaseUntil) - Date.now()) / minute;
  const reclaimWaits = [9, 16];
  assert.equal(leaseMinutes, 10);
  assert.ok(w2Runbook.includes(`${leaseMinutes} min lease`));
  assert.ok(w2Runbook.includes(`${reclaimWaits.length + 1} lease expiries`));
  t.mock.timers.tick(9 * minute);
  assert.equal(renewNativeLessonLease(first, ago(-19)), true);
  t.mock.timers.tick(7 * minute); // past the original lease and grace
  assert.equal(healthNow().stalled, 0);
  for (const wait of reclaimWaits) {
    t.mock.timers.tick(wait * minute);
    assert.deepEqual(healthNow().alerts, ['W2_LESSON_JOB_STALLED']);
    assert.equal(claimNativeLessonJob().bookingId, 217);
  }
  t.mock.timers.tick(16 * minute);
  assert.equal(claimNativeLessonJob(), null);
  addJob(218, 'failed', { code: 'native_lease_timeout' });
  const failed = healthNow();
  assert.equal(failed.stalled, 0);
  assert.deepEqual(failed.codes, { native_lease_expired: 1, native_lease_timeout: 1 });
  assert.deepEqual(failed.alerts, ['W2_LESSON_JOB_FAILED']);
});

test('W2 distinguishes offline review from malformed jobs and matches the real claim on a past confirmed booking', t => {
  t.after(() => db.exec('DELETE FROM native_lesson_jobs; DELETE FROM bookings_v2'));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  for (const id of [220, 221, 222, 223]) addBooking(id, ago(60));
  addJob(220, 'queued', { updated: ago(30), snapshot: '{"reviewRecheck":{}}' });
  addJob(222, 'preparing', { updated: ago(30) }); // no recorded lease
  addJob(223, 'queued', { updated: ago(40) });
  const before = byId(health(), 'W2');
  assert.equal(before.stalled, 2);
  assert.equal(before.oldestStalledSeconds, 40 * 60);
  assert.equal(claimNativeLessonJob().bookingId, 223);
  assert.equal(claimNativeLessonJob(), null);
  db.prepare("UPDATE native_lesson_jobs SET state='review',lease_until=NULL WHERE booking_id=223").run();
  addJob(221, 'queued', { updated: ago(30), snapshot: SECRET });
  const corrupt = byId(health(), 'W2');
  assert.equal(corrupt.stalled, 2);
  assert.deepEqual(corrupt.alerts, ['W2_LESSON_JOB_STALLED']);
});

test('W2 claim and stall eligibility agree across booking, version, state and retry cases', t => {
  t.after(() => db.exec('DELETE FROM native_lesson_jobs; DELETE FROM bookings_v2'));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const variants = [
    { start: ago(-30) },
    { start: ago(-73 * 60) },
    { start: ago(-30), status: 'cancelled' },
    { start: ago(-30), snapshot: '{"reviewRecheck":{}}' },
  ];
  const jobs = [
    { state: 'queued' },
    { state: 'failed', retry: ago(30) },
    { state: 'failed', retry: ago(-30) },
    { state: 'failed' },
    { state: 'review' },
  ];
  let id = 250;
  for (const variant of variants) {
    for (const job of jobs) {
      id++;
      addBooking(id, variant.start, variant.status);
      addJob(id, job.state, { ...job, snapshot: variant.snapshot, updated: ago(60) });
    }
  }
  const stalled = byId(health(), 'W2').stalled;
  const claimed = [];
  for (let job; (job = claimNativeLessonJob());) {
    claimed.push(job.bookingId);
    db.prepare("UPDATE native_lesson_jobs SET state='review',lease_until=NULL WHERE booking_id=?").run(job.bookingId);
  }
  assert.deepEqual(claimed, [251, 252]);
  assert.equal(stalled, claimed.length);

  // Booking cancellation already clears a legitimate lease. A stranded lease
  // written despite cancellation remains visible as corrupt worker state.
  addBooking(275, ago(-30));
  addJob(275, 'preparing', { lease: ago(45) });
  db.prepare("UPDATE bookings_v2 SET status='cancelled' WHERE id=275").run();
  assert.equal(byId(health(), 'W2').stalled, 0);
  db.prepare("UPDATE native_lesson_jobs SET state='preparing',lease_until=? WHERE booking_id=275").run(ago(45));
  assert.equal(byId(health(), 'W2').stalled, 1);
});

test('W2 claim and stall clocks agree from booking through the questionnaire outcome', t => {
  const priorGrace = process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;
  t.after(() => {
    if (priorGrace === undefined) delete process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;
    else process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES = priorGrace;
    db.exec('DELETE FROM booking_questionnaires; DELETE FROM native_lesson_jobs; DELETE FROM bookings_v2');
  });
  delete process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const questions = [{ id: 'q1', text: 'מה עדיין קשה?', skillId: null, skillRef: null }];
  const model = { source: 'model', questions };
  const add = db.prepare(`INSERT INTO booking_questionnaires
    (booking_id,student_id,account_id,evidence_json,evidence_hash,result_json,answers_json,created_at,generation_started_at,generation_finished_at)
    VALUES (?,1,1,'{}','synthetic',?,?,?,?,?)`);
  const cases = [
    { id: 276, age: 29, waits: true },
    { id: 277, result: model, age: 37, stalled: true },
    { id: 278, age: 29, startsIn: 24 * 60 + 90, stalled: true },
    { id: 279, result: { source: 'fallback', questions }, age: 29, waits: true },
    { id: 280, result: { source: 'skipped', questions: [] }, age: 29, stalled: true },
    { id: 281, result: { source: 'model', questions: [] }, age: 29, stalled: true },
    { id: 282, result: model, age: 29, answers: { q1: 'שברים' }, stalled: true },
    { id: 283, result: { source: 'fallback', failure: 'in-progress', questions: [] }, age: 29, pending: true, waits: true },
    { id: 284, age: 32 }, // Claimable now, with 5 minutes to pick it up.
    { id: 285, result: { source: 'fallback', failure: 'engine-timeout', questions: [] }, age: 29, stalled: true },
    { id: 286, result: { source: 'fallback', failure: 'in-progress', questions }, age: 29, waits: true },
    { id: 287, result: model, age: 29, waits: true },
  ];
  const waiting = cases.filter(({ waits }) => waits);
  for (const { id, result, age, startsIn = 48 * 60, answers, pending, waits, stalled } of cases) {
    addBooking(id, ago(-startsIn));
    db.prepare('UPDATE bookings_v2 SET at=? WHERE id=?').run(ago(age), id);
    addJob(id, 'queued', { updated: ago(age) });
    if (result) add.run(id, JSON.stringify(result), answers ? JSON.stringify(answers) : null, ago(1), ago(1), pending ? null : ago(0));
    assert.equal(byId(health(), 'W2').stalled, stalled ? 1 : 0, `booking ${id}`);
    assert.equal(claimNativeLessonJob({ bookingId: id })?.bookingId, waits ? undefined : id);
    db.prepare("UPDATE native_lesson_jobs SET state='review',lease_until=NULL WHERE booking_id=?").run(id);
  }
  for (const { id } of waiting) db.prepare("UPDATE native_lesson_jobs SET state='queued' WHERE booking_id=?").run(id);
  assert.equal(byId(health(), 'W2').stalled, 0);
  for (const grace of ['-1', 'abc', 'Infinity']) {
    process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES = grace;
    assert.equal(byId(health(), 'W2').stalled, 0);
    assert.equal(claimNativeLessonJob({ bookingId: 276 }), null);
  }
  for (const grace of ['0', '20']) {
    process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES = grace;
    assert.equal(byId(health(), 'W2').stalled, waiting.length);
  }
  assert.equal(claimNativeLessonJob({ bookingId: 276 }).bookingId, 276);
});

test('a short-notice booking still waits up to 10 minutes for the quiz, within the grace', t => {
  const priorGrace = process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;
  t.after(() => {
    if (priorGrace === undefined) delete process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;
    else process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES = priorGrace;
    db.exec('DELETE FROM booking_questionnaires; DELETE FROM native_lesson_jobs; DELETE FROM bookings_v2');
  });
  delete process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES;
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  // The lesson is 20 h away, inside the 25 h 40 min review buffer, and nobody has answered the quiz.
  const book = (id, bookedMinutesAgo) => {
    addBooking(id, ago(-20 * 60));
    db.prepare('UPDATE bookings_v2 SET at=? WHERE id=?').run(ago(bookedMinutesAgo), id);
    addJob(id, 'queued', { updated: ago(bookedMinutesAgo) });
  };
  book(290, 5);
  assert.equal(claimNativeLessonJob({ bookingId: 290 }), null, 'booked 5 minutes ago: still waiting');
  assert.equal(byId(health(), 'W2').stalled, 0);
  book(291, 9);
  assert.equal(claimNativeLessonJob({ bookingId: 291 }), null, 'booked 9 minutes ago: still waiting');
  assert.equal(byId(health(), 'W2').stalled, 0);
  book(292, 11);
  assert.equal(byId(health(), 'W2').stalled, 0, 'the hold ended 1 minute ago, inside the pickup window');
  assert.equal(claimNativeLessonJob({ bookingId: 292 })?.bookingId, 292, 'booked 11 minutes ago: prepared');
  // One student prepares one lesson at a time; settle the claim before the next.
  db.prepare("UPDATE native_lesson_jobs SET state='review',lease_until=NULL WHERE booking_id=292").run();
  book(293, 16);
  assert.equal(byId(health(), 'W2').stalled, 1, 'the hold ended 6 minutes ago, past the 5-minute pickup window');
  assert.equal(claimNativeLessonJob({ bookingId: 293 })?.bookingId, 293);
  db.prepare("UPDATE native_lesson_jobs SET state='review',lease_until=NULL WHERE booking_id=293").run();
  // A shorter grace still caps the wait, and a grace of 0 turns the hold off.
  process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES = '3';
  assert.equal(claimNativeLessonJob({ bookingId: 290 })?.bookingId, 290);
  db.prepare("UPDATE native_lesson_jobs SET state='review',lease_until=NULL WHERE booking_id=290").run();
  process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES = '0';
  assert.equal(claimNativeLessonJob({ bookingId: 291 })?.bookingId, 291);
});

test('W3 separates real delivery failures from the practice-review hold, and flags stuck pending', () => {
  const add = (booking, status, error, updated) => db.prepare(`INSERT INTO lesson_deliveries
    (booking_id,materials,release_id,status,last_error,attempts,created_at,updated_at) VALUES (?,?,'r',?,?,1,?,?)`)
    .run(booking, JSON.stringify([{ title: SECRET }]), status, error, updated, updated);
  const holds = ['practice_review_required', 'practice_diagnostic_review_required', 'practice_native_review_required',
    'practice_coverage_required', 'practice_objective_required', 'report_approval_changed', 'practice_approval_changed',
    'practice_in_progress', 'practice_lease_lost'];
  holds.forEach((code, index) => add(330 + index, 'failed', code, ago(5)));
  add(302, 'pending', null, ago(30));
  add(305, 'pending', null, ago(180));
  db.prepare("INSERT INTO native_practice_candidates (release_id,booking_id,state) VALUES ('r',305,'review')").run();
  assert.deepEqual(byId(health(), 'W3').alerts, []);
  add(303, 'failed', `${SECRET}: missing homework`, ago(5));
  add(304, 'pending', null, ago(180));
  for (let i = 0; i < 18; i++) add(310 + i, 'failed', `learner-private-id-${i}`, ago(5));
  add(328, 'failed', 'workspace_unavailable', ago(60 * 26));
  add(340, 'failed', 'practice_attempts_exhausted', ago(5));
  add(341, 'failed', 'practice_resume_failed', ago(5));
  db.prepare(`INSERT INTO native_practice_candidates (release_id,booking_id,state,error) VALUES ('rel',301,'failed',?)`).run(SECRET);
  const w3 = byId(health(), 'W3');
  assert.equal(w3.failedRecent, 22);
  assert.deepEqual(w3.codes, { other: 19, workspace_unavailable: 1, practice_failed: 1, practice_attempts_exhausted: 1, practice_resume_failed: 1 });
  assert.equal(w3.stalled, 1);
  assert.equal(w3.oldestStalledSeconds, 180 * 60);
  assert.deepEqual(w3.alerts, ['W3_DELIVERY_FAILED', 'W3_DELIVERY_STALLED']);
  db.exec('DELETE FROM lesson_deliveries; DELETE FROM native_practice_candidates');
});

test('W4 reports blocked runs and expired leases, along with eligible work that never starts', t => {
  t.after(() => {
    process.env.LEARNING_FEEDBACK_ENABLED = 'true';
    db.exec('DELETE FROM learning_feedback_runs; DELETE FROM learning_feedback_artifacts');
  });
  db.prepare(`INSERT INTO learning_feedback_artifacts (file_id,title,mime_type,kind,source_version,state,feedback_hash,created_at,updated_at)
    VALUES ('fileBBBBBBBBBB',?,'application/vnd.google-apps.presentation','slides','v1','collecting','h',?,?)`).run(SECRET, ago(300), ago(300));
  const add = (state, lease, code, fingerprint, updated = ago(5), sourceVersion = 'v1') => db.prepare(`INSERT INTO learning_feedback_runs
    (file_id,state,attempts,lease_until,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,error_code,created_at,updated_at)
    VALUES ('fileBBBBBBBBBB',?,1,?,'r','c',?,'h',?,?,?,?,?)`).run(state, lease, sourceVersion, fingerprint, JSON.stringify([{ content: SECRET }]), code, ago(300), updated);
  add('working', ago(5), null, 'f1');          // inside the 10 min grace
  add('applying', ago(45), null, 'f2');
  add('blocked', null, 'feedback_validation', 'f3', ago(60 * 26));
  add('queued', null, null, 'f4', ago(70));
  add('queued', null, null, 'f5', ago(120), 'superseded');
  add('awaiting-review', null, null, 'f6', ago(120));
  add('blocked', null, 'feedback_validation', 'f7', ago(120));
  db.prepare("UPDATE learning_feedback_runs SET validation=? WHERE fingerprint='f7'").run('{"kind":"requires-owner-decision"}');
  for (const code of ['feedback_stale_approval', 'feedback_changed', 'feedback_assigned_material', 'paused', 'disabled']) {
    add('blocked', null, code, code, ago(120));
  }
  add('blocked', null, 'feedback_recheck_expired', 'expired-recheck', ago(120));
  add('blocked', null, 'feedback_restore_failed', 'failed-restore', ago(120));
  add('blocked', null, 'feedback_attempts_exhausted', 'exhausted-review', ago(120));
  add('stale', null, 'feedback_apply_attempts_exhausted', 'exhausted-apply', ago(120));
  add('stale', null, 'feedback_restored', 'restored', ago(120));
  add('queued', null, null, 'f8', ago(2));
  add('working', null, null, 'f10', ago(55));
  const w4 = byId(health(), 'W4');
  assert.deepEqual(w4.codes, { feedback_recheck_expired: 1, feedback_validation: 1, feedback_restore_failed: 1,
    feedback_attempts_exhausted: 1, feedback_apply_attempts_exhausted: 1 });
  assert.equal(w4.stalled, 3);
  assert.equal(w4.oldestStalledSeconds, 70 * 60);
  assert.deepEqual(w4.alerts, ['W4_FEEDBACK_BLOCKED', 'W4_FEEDBACK_STALLED']);
  add('working', ago(-20), null, 'f9');
  assert.equal(byId(health(), 'W4').stalled, 2, 'expired and missing leases still count while the queue waits');
  process.env.LEARNING_FEEDBACK_ENABLED = 'false';
  assert.deepEqual(byId(health(), 'W4').alerts, ['W4_FEEDBACK_BLOCKED']);
});

test('W4 counts the old current queue that the real worker can claim', t => {
  t.after(() => db.exec('DELETE FROM learning_feedback_runs; DELETE FROM learning_feedback_artifacts'));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  db.prepare(`INSERT INTO learning_feedback_artifacts (file_id,title,mime_type,kind,source_version,state,feedback_hash,created_at,updated_at)
    VALUES ('fileCCCCCCCCCC',?,'application/vnd.google-apps.presentation','slides','v1','queued','h',?,?)`).run(SECRET, ago(300), ago(300));
  const add = (state, version, fingerprint, updated) => db.prepare(`INSERT INTO learning_feedback_runs
    (file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,created_at,updated_at)
    VALUES ('fileCCCCCCCCCC',?,'r','c',?,'h',?,'[]',?,?)`).run(state, version, fingerprint, updated, updated);
  add('queued', 'superseded', 'old-version', ago(120));
  add('awaiting-review', 'v1', 'owner-review', ago(120));
  add('queued', 'v1', 'current', ago(30));
  const queued = byId(health(), 'W4');
  assert.equal(queued.stalled, 1);
  assert.equal(queued.oldestStalledSeconds, 30 * 60);
  assert.equal(claimFeedbackReview().fingerprint, 'current');
  assert.equal(claimFeedbackReview(), null);
  assert.deepEqual(byId(health(), 'W4').alerts, []);
});

test('W4 queued backlog stays quiet when the worker is making progress between batches', t => {
  t.after(() => db.exec('DELETE FROM learning_feedback_runs; DELETE FROM learning_feedback_artifacts'));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const artifact = db.prepare(`INSERT INTO learning_feedback_artifacts (file_id,title,mime_type,kind,source_version,state,feedback_hash,created_at,updated_at)
    VALUES (?,?,'application/vnd.google-apps.presentation','slides','v1','queued','h',?,?)`);
  const run = db.prepare(`INSERT INTO learning_feedback_runs
    (file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,created_at,updated_at)
    VALUES (?,'queued','r','c','v1','h','backlog','[]',?,?)`);
  for (let i = 0; i < 6; i++) {
    const file = `fixture-file-${i}`;
    artifact.run(file, SECRET, ago(30), ago(30));
    run.run(file, ago(30), ago(30));
  }
  artifact.run('fixture-accepted', SECRET, ago(30), ago(30));
  run.run('fixture-accepted', ago(30), ago(30));
  db.prepare("UPDATE learning_feedback_runs SET state='accepted', attempts=1, updated_at=? WHERE file_id='fixture-accepted'").run(ago(0));
  assert.equal(byId(health(), 'W4').stalled, 6);
  for (let i = 0; i < 5; i++) {
    const claimed = claimFeedbackReview();
    const completed = completeFeedbackReview({
      id: claimed.id, attempt: claimed.attempts, proposal: { summary: 'Synthetic review', patches: [] }, validation: { status: 'pass' },
    });
    assert.equal(completed.state, 'awaiting-review');
  }
  assert.equal(byId(health(), 'W4').stalled, 0);
  const stopped = RH.workflowHealth(new Date(NOW.getTime() + 11 * 60_000), healthyMarketing);
  assert.equal(byId(stopped, 'W4').stalled, 1);
});

test('engine quota alerts until its reset or for 24 hours when no reset was recorded', t => {
  t.after(() => db.exec('DELETE FROM engine_status'));
  db.prepare(`INSERT INTO engine_status (engine,kind,until,at) VALUES ('codex','engine-quota','2026-12-05T19:38:00Z',?)`).run(ago(10));
  const h = health();
  assert.deepEqual(h.engine, { available: true, down: true, kind: 'engine-quota', retryAt: '2026-12-05T19:38:00.000Z' });
  assert.deepEqual(h.alerts, ['ENGINE_CODEX_DOWN']);
  for (const until of [ago(0), ago(1)]) {
    db.prepare("UPDATE engine_status SET until=? WHERE engine='codex'").run(until);
    const reset = health();
    assert.equal(reset.engine.down, false);
    assert.deepEqual(reset.alerts, []);
  }
  const limit = db.prepare("UPDATE engine_status SET until=NULL, at=? WHERE engine='codex'");
  limit.run(ago(24 * 60 - 1));
  assert.equal(health().engine.retryAt, null);
  assert.deepEqual(health().alerts, ['ENGINE_CODEX_DOWN']);
  limit.run(ago(24 * 60).replace('T', ' ').slice(0, 19));
  assert.deepEqual(health().alerts, []);
  limit.run('invalid timestamp');
  assert.deepEqual(health().alerts, ['ENGINE_STATE_UNREADABLE']);
  db.prepare("UPDATE engine_status SET until='invalid reset' WHERE engine='codex'").run();
  assert.deepEqual(health().alerts, ['ENGINE_STATE_UNREADABLE']);
  db.prepare("UPDATE engine_status SET kind='engine-auth' WHERE engine='codex'").run();
  assert.deepEqual(health().alerts, ['ENGINE_CODEX_DOWN']);
});

test('a missing marketing export is silent while invalid and unreadable exports alert', async t => {
  const previous = process.env.CONTENT_MACHINE_HEALTH_DIR;
  const dir = await mkdtemp(join(tmpdir(), 'workflow-invalid-marketing-'));
  process.env.CONTENT_MACHINE_HEALTH_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.CONTENT_MACHINE_HEALTH_DIR;
    else process.env.CONTENT_MACHINE_HEALTH_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const path = join(dir, 'worker-health.json');
  const report = () => RH.workflowHealth(NOW);
  const alerts = ['W5_MARKETING_WORKER_UNHEALTHY', 'W6_MARKETING_WORKER_UNHEALTHY'];
  assert.deepEqual(report().alerts, []);
  for (const content of ['{', JSON.stringify({ checked_at: ago(-1), status: 'ok' })]) {
    writeFileSync(path, content);
    const health = report();
    assert.deepEqual(health.alerts, alerts);
    assert.deepEqual(health.workflows.slice(4).map(workflow => workflow.status), ['degraded', 'degraded']);
  }
  unlinkSync(path);
  symlinkSync(join(dir, 'unreadable'), path);
  assert.deepEqual(report().alerts, alerts);
});

test('W5 and W6 split marketing blockers; benign holds and a stale heartbeat are handled', () => {
  let h = health({ ...healthyMarketing, ready: false, blockerCodes: [
    'paused', 'runner_busy', 'approval_missing', 'daily_calendar_gaps', 'buffer_rate_limited', 'fresh_catalog_required',
  ] });
  assert.equal(h.status, 'ok');
  h = health({ ...healthyMarketing, ready: false, blockerCodes: ['planner_attention', 'buffer_delivery_failed', 'unknown'] });
  assert.deepEqual(byId(h, 'W5').codes, { planner_attention: 1, unknown: 1 });
  assert.deepEqual(byId(h, 'W6').codes, { buffer_delivery_failed: 1 });
  assert.deepEqual(h.alerts, ['W5_MARKETING_PREPARATION_BLOCKED', 'W6_MARKETING_PUBLISHING_BLOCKED']);
  h = health({ ...healthyMarketing, blockerCodes: ['learning_review_held', 'reconciliation_required', 'schedule_expired', 'submission_attention'] });
  assert.deepEqual(byId(h, 'W6').codes, { learning_review_held: 1, reconciliation_required: 1, schedule_expired: 1, submission_attention: 1 });
  assert.deepEqual(h.alerts, ['W6_MARKETING_PUBLISHING_BLOCKED']);
  h = health({ ...healthyMarketing, blockerCodes: ['feedback_after_scheduling', 'feedback_correction_held', 'published_despite_feedback'] });
  assert.deepEqual(byId(h, 'W6').codes, { feedback_after_scheduling: 1, feedback_correction_held: 1, published_despite_feedback: 1 });
  assert.deepEqual(h.alerts, ['W6_MARKETING_PUBLISHING_BLOCKED']);
  h = health({ ...healthyMarketing, status: 'error', healthy: false });
  assert.equal(byId(h, 'W5').stalled, 0, 'a current error heartbeat is a failure, not a stall');
  h = health({ ...healthyMarketing, ageSeconds: 7200, healthy: false });
  assert.equal(byId(h, 'W5').oldestStalledSeconds, 7200);
  assert.deepEqual(h.alerts, ['W5_MARKETING_WORKER_UNHEALTHY', 'W6_MARKETING_WORKER_UNHEALTHY']);
  h = health({ available: false, status: null, ready: null, blockerCodes: [], checkedAt: null, ageSeconds: null, healthy: false, reason: 'unavailable' });
  assert.equal(byId(h, 'W5').status, 'unavailable');
  assert.equal(byId(h, 'W6').status, 'unavailable');
  assert.deepEqual(h.alerts, []);
});

test('a fresh running pulse cannot hide a stale marketing tick or its last blockers', async t => {
  const previous = process.env.CONTENT_MACHINE_HEALTH_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.CONTENT_MACHINE_HEALTH_DIR;
    else process.env.CONTENT_MACHINE_HEALTH_DIR = previous;
  });
  process.env.CONTENT_MACHINE_HEALTH_DIR = await mkdtemp(join(tmpdir(), 'workflow-hung-tick-'));
  const path = join(process.env.CONTENT_MACHINE_HEALTH_DIR, 'worker-health.json');
  const pulse = { checked_at: ago(0), status: 'running', blocker_codes: ['reconciliation_required'] };
  writeFileSync(path, JSON.stringify(pulse));
  assert.equal(RH.readMarketingWorkerHealth(NOW).healthy, false, 'legacy running exports have no provable start');
  writeFileSync(path, JSON.stringify({ ...pulse, tick_started_at: ago(16 * 60) }));
  assert.equal(RH.readMarketingWorkerHealth(NOW).healthy, true);
  writeFileSync(path, JSON.stringify({ ...pulse, tick_started_at: ago(16 * 60 + 1) }));
  const marketing = RH.readMarketingWorkerHealth(NOW);
  assert.deepEqual(marketing.blockerCodes, ['reconciliation_required']);
  const w6 = byId(health(marketing), 'W6');
  assert.equal(w6.oldestStalledSeconds, (16 * 60 + 1) * 60);
  assert.deepEqual(w6.alerts, ['W6_MARKETING_WORKER_UNHEALTHY', 'W6_MARKETING_PUBLISHING_BLOCKED']);
  writeFileSync(path, JSON.stringify({ ...pulse, checked_at: ago(66), tick_started_at: ago(120) }));
  const stopped = byId(health(RH.readMarketingWorkerHealth(NOW)), 'W6');
  assert.equal(stopped.oldestStalledSeconds, 66 * 60);
  assert.deepEqual(stopped.alerts, ['W6_MARKETING_WORKER_UNHEALTHY', 'W6_MARKETING_PUBLISHING_BLOCKED']);
});

test('an unreadable state table is degraded, never an empty healthy queue', () => {
  db.exec('ALTER TABLE lesson_deliveries RENAME TO lesson_deliveries_away');
  try {
    const h = health();
    assert.equal(byId(h, 'W3').status, 'unavailable');
    assert.deepEqual(h.alerts, ['W3_STATE_UNREADABLE']);
  } finally { db.exec('ALTER TABLE lesson_deliveries_away RENAME TO lesson_deliveries'); }
});

test('the served runtime report carries workflow health without private content', async () => {
  process.env.CONTENT_MACHINE_HEALTH_DIR = await mkdtemp(join(tmpdir(), 'wf-marketing-'));
  writeFileSync(join(process.env.CONTENT_MACHINE_HEALTH_DIR, 'worker-health.json'),
    JSON.stringify({ checked_at: ago(1), status: 'ok', ready: true, blocker_codes: [] }));
  db.prepare(`INSERT INTO native_lesson_jobs (booking_id,student_id,state,snapshot,attempts,error_code,reason,created_at,updated_at)
    VALUES (901,1,'failed',?,1,'engine-failed',?,?,?)`).run(JSON.stringify({ s: SECRET }), SECRET, ago(10), ago(10));
  const report = RH.sanitizedRuntimeHealth(NOW);
  assert.equal(report.workflowHealth.status, 'degraded');
  assert.deepEqual(report.workflowHealth.alerts, ['W2_LESSON_JOB_FAILED']);
  for (const code of report.workflowHealth.alerts) assert.ok(RH.WORKFLOW_ALERT_ACTIONS[code], code);
  const text = JSON.stringify(report);
  assert.ok(!text.includes(SECRET));
  assert.ok(!text.includes('901'));
});
