import '../isolate-lesson-data.mjs';
process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES='0'; // These lessons start soon; claim them without the W1 hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { visualDeckFixture } from '../visual-deck-fixture.mjs';

process.env.CODEX_HOME = mkdtempSync(join(tmpdir(), 'codex-home-'));
const { handle } = await import('../../src/lib/server/db.ts');
const E = await import('../../src/lib/server/entities.ts');
const J = await import('../../src/lib/server/native-learning/jobs.ts');
const { bindNativePreparation } = await import('../../src/lib/server/native-learning/context.ts');
const { authorNativeLesson, bookingGenerationContext } = await import('../../src/lib/server/native-learning/authoring.ts');
const { prepareReviewedNativeLesson, nativeReviewSubmission } = await import('../../src/lib/server/native-learning/preparation-review.ts');
const { reviewNativeCandidate } = await import('../../src/lib/server/native-learning/validation.ts');
const S = await import('../../src/lib/server/learning-feedback/store.ts');
const { feedbackWorkflow } = await import('../../src/lib/server/learning-feedback/worker.ts');
const { replayProposal, replayState, replayText } = await import('../../src/lib/server/learning-feedback/replay.ts');
const { approveReplayedRule } = await import('../rule-replay-fixture.mjs');

const hash = text => createHash('sha256').update(text).digest('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII=', 'base64');
async function render(_bundle, directory) {
 const path = join(directory, 'slide.png');
 await writeFile(path, png);
 return [{ name: 'slide.png', path, sha256: hash(png) }];
}
const checkNames = ['mathCorrect', 'studentAnswersHidden', 'teachingClear', 'brandConsistent', 'visualEvidenceReviewed', 'feedbackAddressed'];
function review(status) {
 return (input, deps) => reviewNativeCandidate(input, {
  ...deps,
  run: async ({ images }) => ({
   status,
   reviewedImages: images.map(image => image.name),
   checks: Object.fromEntries(checkNames.map(key => [key, status === 'pass'])),
   findings: status === 'pass' ? [] : [{ severity: 'major', target: 'lesson', issue: 'Fixture finding', requestedChange: 'Add an example' }],
  }),
 });
}
let serial = 0;
async function candidate(level, status, request = 'להבין את השטח והאחוזים') {
 const n = ++serial;
 const account = E.createAccount({ name: 'Synthetic', credential: 'replay-account-' + n });
 const student = E.createStudent({ code: 'replay-' + n, name: 'Synthetic', accountId: account.id, credential: 'replay-student-' + n });
 const teacher = E.createTeacher({ name: 'Synthetic replay tutor ' + n });
 const enrollment = E.upsertEnrollment({ studentId: student.id, subject: 'מתמטיקה', level, teacherId: teacher.id });
 const start = Date.now() + 24 * 3600_000;
 const bookingId = E.reserveBooking({ studentId: student.id, enrollmentId: enrollment.id, teacherId: teacher.id,
  start: new Date(start).toISOString(), end: new Date(start + 90 * 60_000).toISOString(), durationMin: 90 });
 J.enqueueNativeLesson({ bookingId, studentId: student.id });
 bindNativePreparation({ bookingId, studentId: student.id, request, priorKnowledge: 'מבין ממוצע ומתקשה באחוזים' });
 const job = J.claimNativeLessonJob({ bookingId });
 const generate = current => authorNativeLesson(current, async () => {
  const bundle = visualDeckFixture();
  bundle.title += ' · דוגמה ' + n;
  return bundle;
 }, () => ({ model: 'fixture-review', cliVersion: 'fixture' }));
 const prepared = prepareReviewedNativeLesson(job, { generate, render, review: review(status) });
 if (status === 'revise') await assert.rejects(prepared, /native_review_revise/);
 else await prepared;
 handle().prepare('UPDATE bookings_v2 SET start=? WHERE id=?').run('2020-01-01T00:00:00.000Z', bookingId);
 return J.getNativeLessonJob(bookingId);
}
function proposal(scope = {}) {
 const fileId = 'replay-proposal-' + (++serial);
 S.registerFeedbackArtifact({ fileId, title: 'Synthetic', mimeType: 'application/vnd.google-apps.presentation', kind: 'slides', sourceVersion: 'v1' });
 S.ingestFeedbackComments(fileId, [{ id: 'fixture-comment', content: 'Synthetic tutor feedback' }]);
 const queued = S.queueFeedbackReview(fileId, 'rev', 'hash');
 const claimed = S.claimFeedbackReview({ id: queued.id });
 S.completeFeedbackReview({ id: claimed.id, attempt: claimed.attempts, validation: { status: 'pass' }, proposal: {
  summary: 'Show the opening step', patches: [], policySuggestion: 'Show the opening step in a worked example.',
  level: 3, scopeKey: 'math-3u', target: 'reviewer', ...scope,
 } });
 const applying = S.beginFeedbackApply({ id: queued.id, sourceRevision: 'rev', contentHash: 'hash' });
 return S.finishFeedbackApply({ id: queued.id, attempt: applying.attempts, result: { validation: { status: 'pass' } } });
}
const useReplay = t => {
 process.env.LEARNING_RULE_REPLAY_ENABLED = '1';
 t.after(() => delete process.env.LEARNING_RULE_REPLAY_ENABLED);
};

test('re-review matches pinned scope and counts both directions with a fresh independent review', async t => {
 useReplay(t);
 const passed = await candidate('3 יחידות', 'pass');
 const revised = await candidate('3 יחידות', 'revise');
 await candidate('4 יחידות', 'pass');
 const run = proposal();
 const seen = [];
 await replayProposal(run, { render, review(input, deps) {
  seen.push(input.bundle.title);
  assert.equal(input.ruleContext.role, 'reviewer');
  assert.equal(input.rules.at(-1).guidance, run.proposal.policySuggestion);
  return review(input.bundle.title === passed.snapshot.authored.bundle.title ? 'revise' : 'pass')(input, deps);
 } });
 assert.deepEqual(new Set(seen), new Set([passed.snapshot.authored.bundle.title, revised.snapshot.authored.bundle.title]));
 const { result } = replayState(run);
 assert.equal(result.passToRevise, 1);
 assert.equal(result.reviseToPass, 1);
 assert.match(replayText(run), /would pass 1, newly fail 1/);
 assert.throws(() => S.approveFeedbackPolicy(run.id), /feedback_policy_replay_regression/);
 assert.deepEqual(S.acceptedFeedbackRules().guidance, []);
});

test('generator replay defaults to two regenerations, uses pinned inputs, and leaves lesson data and network untouched', async t => {
 useReplay(t);
 const jobs = [await candidate('4 יחידות', 'pass'), await candidate('4 יחידות', 'pass'), await candidate('4 יחידות', 'pass')];
 const run = proposal({ target: 'both', scopeKey: 'math-4u' });
 const read = () => handle().prepare('SELECT * FROM native_lesson_jobs ORDER BY id').all();
 const before = read();
 const roots = jobs.map(job => job.snapshot.authored.bundle.title);
 const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('replay used the network'));
 let generated = 0, reviewed = 0;
 await replayProposal(run, {
  render,
  async generate(input) {
   assert.equal(input.maxAttempts, 1);
   assert.equal(input.context.request, jobs[0].snapshot.brief.request);
   assert.equal(input.ruleContext.role, 'generator');
   assert.equal(input.rules.at(-1).guidance, run.proposal.policySuggestion);
   const bundle = visualDeckFixture();
   bundle.title += ' · regenerated ' + (++generated);
   return bundle;
  },
  review(input, deps) {
   reviewed++;
   assert.ok(!roots.includes(input.bundle.title));
   assert.equal(input.rules.at(-1).guidance, run.proposal.policySuggestion);
   return review('pass')(input, deps);
  },
 });
 assert.equal(generated, 2);
 assert.equal(reviewed, 2);
 assert.equal(fetch.mock.callCount(), 0);
 assert.deepEqual(read(), before);
 assert.match(replayText(run), /sample of 2/);
});

test('replay uses factual pinned memory and skips a hypothesis-era baseline', async t => {
 useReplay(t);
 const job = await candidate('5 יחידות', 'pass');
 t.after(() => E.cancelBooking(job.bookingId));
 const snapshot = job.snapshot;
 const fact = '# זיכרון למידה (למורה ולבודק)\n- PINNED_FACT (המורה · 2026-12-01 · #9001)';
 const legacy = fact + '\n## השערות שטרם אושרו — לא לשימוש כעובדה\n- OLD_HYPOTHESIS (הכנת שיעור · 2026-12-01 · #9002)';
 snapshot.studentMemory = { text: legacy, hash: hash(legacy), itemIds: [9001, 9002] };
 snapshot.authored.memoryHash = snapshot.studentMemory.hash;
 snapshot.authored.contextHash = hash(JSON.stringify(bookingGenerationContext(snapshot.brief, snapshot.studentMemory)));
 const submitted = nativeReviewSubmission(snapshot, snapshot.authored);
 snapshot.validationBinding.contextHash = submitted.historicalContextHash;
 const save = handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?');
 save.run(JSON.stringify(snapshot), job.id);
 const run = proposal({ target: 'both', scopeKey: 'math-5u' });
 await replayProposal(run, { render: () => assert.fail('hypothesis-era verdict entered replay') });
 assert.deepEqual(replayState(run).result.candidates, []);

 // A later review and authoring pass use factual prompts while the original pin remains stored.
 const factualPin = { text: fact, hash: hash(fact), itemIds: [9001] };
 snapshot.authored.memoryHash = factualPin.hash;
 snapshot.authored.contextHash = hash(JSON.stringify(bookingGenerationContext(snapshot.brief, factualPin)));
 snapshot.validationBinding.contextHash = submitted.contextHash;
 const saved = JSON.stringify(snapshot);
 save.run(saved, job.id);
 await replayProposal(run, {
  render,
  async generate({ context }) {
   assert.equal(context.history.find(item => item.kind === 'student-memory')?.text, fact);
   return visualDeckFixture();
  },
  review(input, deps) {
   assert.equal(input.context.studentMemory, fact);
   return review('pass')(input, deps);
  },
 }, { retry: true });
 assert.equal(replayState(run).result.wouldPass, 1);
 assert.equal(handle().prepare('SELECT snapshot FROM native_lesson_jobs WHERE id=?').get(job.id).snapshot, saved);
});

test('per-proposal candidate and Codex caps survive concurrent and repeated requests', async t => {
 useReplay(t);
 const run = proposal({ target: 'generator', scopeKey: 'math-4u' });
 let calls = 0;
 const deps = { sampleSize: 99, render, generate: async () => { calls++; return visualDeckFixture(); },
  review: (...args) => { calls++; return review('pass')(...args); } };
 await Promise.all([replayProposal(run, deps), replayProposal(run, deps)]);
 await replayProposal(run, deps);
 assert.equal(calls, 6);
 assert.equal(replayState(run).result.candidates.length, 3);
});

test('deadline prevents a new model call after evidence rendering stalls', async t => {
 useReplay(t);
 const run = proposal();
 await replayProposal(run, {
  wallMs: 30,
  render: async (_bundle, _directory, signal) => {
   await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
   return [];
  },
  review: () => assert.fail('a model call started after the deadline'),
 });
 assert.equal(replayState(run).result.timedOut, true);
});

test('a retry replaces an empty receipt when a matching candidate appears', async t => {
 useReplay(t);
 const run = proposal({ scopeKey: 'math-5u' });
 const deps = { render, review: review('pass') };
 const source = { fileId: run.fileId, title: 'Synthetic', version: run.sourceVersion, mimeType: 'application/vnd.google-apps.presentation', kind: 'slides' };
 let row, action;
 const worker = feedbackWorkflow({
  enabled: () => true, assertCurrent() {}, sources: async () => [source],
  comments: async () => run.comments, read: async () => ({ revision: run.sourceRevision, contentHash: run.contentHash }),
  sheet: async rows => { row = rows[0]; return { commands: action ? [action] : [] }; },
  ack: async () => { action = null; }, replay: (run, _, options) => replayProposal(run, deps, options),
  assertPolicyApproval: async () => {}, reply: async () => {},
 });
 async function cycle(command, reviewToken = row?.runId) {
  action = command && { fileId: run.fileId, command, reviewToken };
  worker.queue();
  await worker.settled();
 }
 await cycle();
 assert.deepEqual(replayState(run).result.candidates, []);
 assert.equal(row.retryReplay, true);
 const before = row.runId;
 const job = await candidate('5 יחידות', 'pass');
 await cycle('retry-replay');
 const after = replayState(run);
 assert.deepEqual(after.result.candidates.map(({ candidate, after }) => [candidate.jobId, after]), [[job.id, 'pass']]);
 assert.match(row.runId, /\.r[a-f0-9]{16}$/);
 assert.notEqual(row.runId, before);
 assert.equal(row.retryReplay, false);
 await cycle('accept-policy', before);
 assert.match(row.summary, /האישור התייחס לבדיקה קודמת/);
 assert.deepEqual(S.acceptedFeedbackRules().guidance, []);
 await cycle('accept-policy');
 assert.deepEqual(S.acceptedFeedbackRules().guidance, [run.proposal.policySuggestion]);
 S.revokeFeedbackPolicy(run.id);
});

test('changed pinned context or active rules invalidates a shown receipt and blocks stale policy approval', async t => {
 useReplay(t);
 const job = await candidate('5 יחידות', 'pass');
 const run = proposal({ scopeKey: 'math-5u' });
 await assert.rejects(async () => S.approveFeedbackPolicy(run.id), /replay/);
 await replayProposal(run, { render, review: review('pass') });
 assert.equal(replayState(run).status, 'complete');
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.request','edited') WHERE id=?").run(job.id);
 assert.equal(replayState(run).status, 'stale');
 assert.throws(() => S.approveFeedbackPolicy(run.id), /replay/);

 const next = proposal();
 await replayProposal(next, { render, review: review('pass') });
 assert.equal(replayState(next).status, 'complete');
 const other = proposal();
 approveReplayedRule(other.id);
 assert.equal(replayState(next).status, 'stale');
 S.revokeFeedbackPolicy(other.id);
});

test('replay is off by default and a rule then stays pending: activation fails closed', async () => {
 const run = proposal();
 await replayProposal(run, { render: () => assert.fail('replay was enabled') });
 assert.equal(replayText(run), 'replay not run');
 const before = S.listFeedbackPolicies().length;
 assert.throws(() => S.approveFeedbackPolicy(run.id), /feedback_policy_replay_disabled/);
 assert.equal(S.listFeedbackPolicies().length, before);
 assert.deepEqual(S.acceptedFeedbackRules().guidance, []);
});

test('a rerender that cannot reproduce the stored evidence is reported without spending a review call', async t => {
 useReplay(t);
 const run = proposal();
 let calls = 0;
 await replayProposal(run, {
  render: async (...args) => (await render(...args)).map(image => ({ ...image, name: 'different.png' })),
  review: (input, deps) => reviewNativeCandidate(input, { ...deps, run: async () => { calls++; return {}; } }),
 });
 assert.equal(calls, 0);
 assert.ok(replayState(run).result.candidates.every(candidate => candidate.after === 'unavailable'));
 assert.throws(() => S.approveFeedbackPolicy(run.id), /replay_required/);
});

test('explicit retries reserve at most three attempts, including concurrent requests', async t => {
 useReplay(t);
 const run = proposal({ scopeKey: 'math-5u' });
 await candidate('5 יחידות', 'pass');
 let calls = 0;
 const deps = { render, review: async () => { calls++; throw Error('fixture unavailable'); } };
 await replayProposal(run, deps);
 await Promise.all([replayProposal(run, deps, { retry: true }), replayProposal(run, deps, { retry: true })]);
 await replayProposal(run, deps, { retry: true });
 const receipt = replayState(run);
 assert.equal(receipt.attempt, 3);
 assert.match(replayText(run,receipt),/עדכנו את המשוב ובחרו מוכן לסוכן/);
 const used = calls;
 assert.ok(used > 0);
 await replayProposal(run, deps, { retry: true });
 assert.equal(calls, used);
 assert.deepEqual(replayState(run), receipt);
});
