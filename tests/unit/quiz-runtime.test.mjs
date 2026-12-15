import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {poolFixture, treeFixture} from './quiz-fixtures.mjs';

const original = process.cwd();
const tmp = mkdtempSync(join(tmpdir(), 'quiz-runtime-'));
process.env.DB_PATH = join(tmp, 'quiz.sqlite');
const {templateById} = await import('../../src/lib/server/plans/templates.ts');
assert.ok(templateById('math-5u'));
const Q = await import('../../src/lib/server/quiz/booking.ts');
const {quizVersionForOwner, approveQuiz, revokeQuiz, listQuizVersionsForOwner} = await import('../../src/lib/server/quiz/approvals.ts');
const {bookingsWithGameAnswers, getBookingDiagnosticEvidence, questionnaireEvidence, questionnaireForBooking, questionnaireNotNeeded} = await import('../../src/lib/server/booking-questionnaire.ts');
const {getBookingIntakeSnapshot, getLearnerIntake} = await import('../../src/lib/server/booking-intake.ts');
const {preparationBriefForBooking} = await import('../../src/lib/server/native-learning/preparation-brief.ts');
const {bookingGenerationContext} = await import('../../src/lib/server/native-learning/authoring.ts');
const {workflowHealth, WORKFLOW_ALERT_ACTIONS} = await import('../../src/lib/server/runtime-health.ts');
const {handle} = await import('../../src/lib/server/db.ts');
const E = await import('../../src/lib/server/entities.ts');
const db = handle();
const dir = join(tmp, 'src/lib/server/quiz-trees');
mkdirSync(dir, {recursive: true});
process.chdir(tmp);
after(() => {process.chdir(original); rmSync(tmp, {recursive:true, force:true});});
const actor = 1;
function write(content) {writeFileSync(join(dir, `${content.id}.v${content.version}.json`), JSON.stringify(content));}
function approve(id, version) {
  const {hash} = quizVersionForOwner(id, version);
  assert.throws(() => approveQuiz(id, version, '0'.repeat(64), actor), /hash/);
  approveQuiz(id, version, hash, actor);
  return hash;
}
const family = E.createAccount({name:'Test family', credential:'fixture-parent'});
const student = E.createStudent({code:'quiz-test', name:'Test learner', accountId:family.id, credential:'fixture-student'});
const enrollment = E.upsertEnrollment({studentId:student.id, subject:'מתמטיקה', level:'כיתה יא · 5 יחידות', teacherId:null});
let serial = 0;
function booking(topic, start = Date.now() + (++serial) * 86_400_000) {
  const id = E.reserveBooking({studentId:student.id, enrollmentId:enrollment.id, start:new Date(start).toISOString(),
    end:new Date(start + 90 * 60_000).toISOString(), durationMin:90});
  if (topic) db.prepare("INSERT INTO lesson_requests(booking_id,student_id,source,text,at) VALUES(?,?,'parent',?,datetime('now'))").run(id, student.id, topic);
  return id;
}
const read = id => db.prepare('SELECT * FROM booking_questionnaires WHERE booking_id=?').get(id);
const post = (id, body) => Q.saveQuizAction(id, family.id, body);
const open = (id, deps, intake) => Q.openBookingQuiz(id, family.id, intake, deps);
const noModel = {run: async () => assert.fail('model should not run')};

test('flag, eligibility, immutable versions, final choices, atomic completion and evidence provenance', async () => {
  write(treeFixture()); write(poolFixture());
  const id = booking('חשבון דיפרנציאלי');
  assert.equal(open(id, noModel), null);
  assert.equal(read(id), undefined);
  process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'true';
  approve('generic', 1);
  const unapproved = open(booking('חשבון דיפרנציאלי'), noModel);
  assert.equal(unapproved.status, 'ready');
  assert.equal(workflowHealth().workflows[0].quizCoverageGaps, 1);
  const hash = approve('derivatives', 1);
  const intro = open(id, noModel);
  assert.deepEqual(Object.keys(intro).sort(), ['answered','answeredBy','receipt','status','total','version']);
  const receipt = intro.receipt;
  assert.throws(() => Q.openBookingQuiz(id, family.id + 1), /not-allowed/);
  assert.throws(() => post(id, {action:'answer', receipt, node:'q0-0', choice:'a'}), /player/);
  let state = post(id, {action:'player', answeredBy:'student'});
  assert.equal(state.question.id, 'q0-0');
  assert.deepEqual(Object.keys(state.question.choices[0]).sort(), ['id','text']);
  assert.equal(state.question.choices.length, 5);
  assert.throws(() => post(id, {action:'player', answeredBy:'parent'}), /player/);
  assert.throws(() => post(id, {action:'answer', receipt:'bad', node:state.question.id, choice:'b'}), /stale/);
  assert.throws(() => post(id, {action:'answer', receipt, node:'q3-0', choice:'b'}), /node/);
  const answer = {action:'answer', receipt, node:state.question.id, choice:'b'};
  state = post(id, answer);
  assert.equal(state.question.id, 'q1-1');
  assert.deepEqual(post(id, answer), state);
  assert.throws(() => post(id, {...answer, choice:'a'}), /already/);
  assert.equal(read(id).answers_json, null);
  assert.equal(getBookingDiagnosticEvidence(id, student.id), null);

  const newer = treeFixture(); newer.version = 2; write(newer); approve('derivatives', 2);
  revokeQuiz('derivatives', 1, hash, actor);
  assert.deepEqual(open(id), state);
  const broken = treeFixture(); broken.nodes[broken.start].prompt = 'איזו תשובה מתאימה?'; write(broken);
  assert.equal(open(id).status, 'unavailable');
  assert.ok(workflowHealth().alerts.includes('W1_QUIZ_VERSION_UNAVAILABLE'));
  assert.ok(read(id).draft_answers_json);
  write(treeFixture());
  assert.deepEqual(open(id), state);
  assert.ok(!workflowHealth().alerts.includes('W1_QUIZ_VERSION_UNAVAILABLE'));

  assert.throws(() => post(id, {action:'note', receipt, note:'מבחן מחר'}), /incomplete/);
  while (state.question) state = post(id, {action:'answer', receipt, node:state.question.id, choice:'unsure'});
  assert.equal(state.answered, 5);
  assert.equal(state.status, 'complete');
  assert.equal(read(id).draft_answers_json, null);
  assert.ok(read(id).answered_at);
  const evidence = getBookingDiagnosticEvidence(id, student.id);
  assert.equal(evidence.answeredBy, 'student');
  const noGame = booking();
  assert.deepEqual([...bookingsWithGameAnswers([{bookingId:id, studentId:student.id}, {bookingId:noGame, studentId:student.id},
    {bookingId:id, studentId:student.id + 1000}])], [id]);
  assert.deepEqual([...bookingsWithGameAnswers([])], []);
  assert.equal(evidence.revoked, true);
  assert.equal(evidence.outcome.id, 'outcome-0');
  assert.deepEqual(Object.keys(evidence.prompts), Object.keys(evidence.answers));
  assert.equal(evidence.prompts['q0-0'], treeFixture().nodes['q0-0'].prompt);
  assert.deepEqual({...evidence.signals['math-5u:calc.rules.power']}, {asked:2, 'misconception:one':1, unsure:1});
  assert.throws(() => post(id, {action:'note', note:'מבחן מחר'}), /stale-questionnaire/);
  assert.throws(() => post(id, {action:'note', receipt:'wrong', note:'מבחן מחר'}), /stale-questionnaire/);
  assert.throws(() => post(id, {action:'note', receipt, note:'<b>test</b>'}), /invalid-note/);
  assert.throws(() => post(id, {action:'note', receipt, note:'x'.repeat(501)}), /invalid-note/);
  assert.equal(post(id, {action:'note', receipt, note:' \n\t '}).note, undefined);
  assert.equal(Object.hasOwn(JSON.parse(read(id).result_json), 'note'), false);
  const before = preparationBriefForBooking({bookingId:id, studentId:student.id});
  assert.equal(before.questionnaire.note, undefined);
  assert.equal(post(id, {action:'note', receipt, note:'מבחן next week'}).receipt, receipt);
  assert.equal(post(id, {action:'note', receipt, note:'  '}).note, 'מבחן next week');
  assert.equal(preparationBriefForBooking({bookingId:id, studentId:student.id}).questionnaire.note, 'מבחן next week');
  assert.equal(before.questionnaire.note, undefined);
  rmSync(join(dir, 'derivatives.v1.json'));
  assert.equal(open(id).status, 'unavailable');
  assert.equal(getBookingDiagnosticEvidence(id, student.id), null);
  assert.equal(getBookingDiagnosticEvidence(id, student.id, true).note, 'מבחן next week');
  assert.equal(getBookingDiagnosticEvidence(id, student.id, true).unavailable, true);
  assert.ok(read(id).answers_json);
  write(treeFixture());

  const parentId = booking('חשבון דיפרנציאלי');
  const parent = open(parentId, noModel);
  assert.equal(JSON.parse(read(parentId).result_json).identity.treeVersion, 2);
  state = post(parentId, {action:'player', answeredBy:'parent'});
  while (state.question) state = post(parentId, {action:'answer', receipt:parent.receipt, node:state.question.id, choice:'a'});
  const reported = getBookingDiagnosticEvidence(parentId, student.id);
  assert.equal(reported.answeredBy, 'parent');
  assert.equal(reported.provenance, 'parent-reported');
  assert.equal(reported.outcome.id, 'outcome-7');
  assert.equal(reported.signals, undefined);
  assert.ok(reported.answers['q2-1']);
  const authoring = bookingGenerationContext(preparationBriefForBooking({bookingId:parentId, studentId:student.id}));
  const parentEvidence = authoring.preparationEvidence.questionnaire;
  assert.equal(parentEvidence.answeredBy, 'parent');
  assert.equal(parentEvidence.provenance, 'parent-reported');
  assert.deepEqual(parentEvidence.answers, reported.answers);
  assert.deepEqual(parentEvidence.outcome, reported.outcome);
  assert.equal(Object.hasOwn(parentEvidence, 'signals'), false);
  const later = booking('חשבון דיפרנציאלי');
  const history = questionnaireEvidence(later, family.id);
  assert.ok(history.previousAnswers.every(q => q.answeredBy !== 'parent'));
  assert.equal(questionnaireNotNeeded(history, Date.now(), true), false, 'no resolved template means no quiz coverage');
  assert.equal(questionnaireNotNeeded({...history, quizTemplateId:'math-4u'}, Date.now(), true), false);
  assert.equal(questionnaireNotNeeded({...history, quizTemplateId:'math-5u'}, Date.now(), true), true);
  assert.equal(open(later, noModel).total, 3, 'a completed student tree covered this request');
});

test('W1 checks the newest unrevoked approvals independently of booking assignments and the flag', () => {
  const flag = process.env.QUIZ_QUESTIONNAIRE_ENABLED;
  process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'false';
  const unusedTree = {...treeFixture(), id:'unused-tree'};
  const latestPool = {...poolFixture(), version:2};
  write(unusedTree);
  write(latestPool);
  const treeHash = approve(unusedTree.id, unusedTree.version);
  const poolHash = approve(latestPool.id, latestPool.version);
  const alert = 'W1_QUIZ_CURRENT_VERSION_UNAVAILABLE';
  try {
    assert.ok(!workflowHealth().alerts.includes(alert));
    rmSync(join(dir, 'unused-tree.v1.json'));
    latestPool.questions[0].prompt = 'איזה נושא תרצו לתרגל?';
    write(latestPool);
    const health = workflowHealth();
    assert.ok(health.alerts.includes(alert));
    assert.equal(health.workflows[0].quizUnavailableCurrentVersions, 2);
    assert.equal(health.workflows[0].quizUnavailableVersions, 0);
    assert.match(WORKFLOW_ALERT_ACTIONS[alert], /hash/);
    write(unusedTree);
    assert.equal(workflowHealth().workflows[0].quizUnavailableCurrentVersions, 1);
    revokeQuiz(latestPool.id, latestPool.version, poolHash, actor);
    assert.ok(!workflowHealth().alerts.includes(alert));
  } finally {
    revokeQuiz(unusedTree.id, unusedTree.version, treeHash, actor);
    revokeQuiz(latestPool.id, latestPool.version, poolHash, actor);
    process.env.QUIZ_QUESTIONNAIRE_ENABLED = flag;
  }
});

test('confirmed plan status chooses a short entry that skips the confirmed skill', async () => {
  const P = await import('../../src/lib/server/plans/store.ts');
  const plan = P.createPlan({studentId:student.id, enrollmentId:enrollment.id, template:templateById('math-5u'), goal:'נגזרות'});
  const power = P.planData(plan).nodes.find(node => node.key === 'calc.rules.power');
  P.addStatusEvent(plan, power.id, 'independent');
  const id = booking('math-5u:calc.rules.power');
  const intro = open(id, noModel);
  assert.equal(intro.total, 3);
  let state = post(id, {action:'player', answeredBy:'student'});
  assert.equal(state.question.id, 'q2-0');
  while (state.question) state = post(id, {action:'answer', receipt:intro.receipt, node:state.question.id, choice:'a'});
  assert.equal(state.status, 'complete');
  assert.equal(getBookingDiagnosticEvidence(id, student.id).signals['math-5u:calc.rules.power'], undefined);
  assert.equal(getBookingDiagnosticEvidence(id, student.id).outcome.id, 'outcome-7');
});

test('model sees only eligible IDs and booking context; deadlines fence delayed results and generic filters intake', async () => {
  let finish, seen;
  const delay = new Promise(resolve => {finish = resolve;});
  const id = booking('בקשה עמומה');
  const intro = open(id, {run: request => {seen = request; return delay;}}, {goals:'לתרגל חשבון', difficulties:'fixture-sensitive'});
  assert.equal(intro.status, 'pending');
  assert.doesNotMatch(seen.prompt, /fixture-sensitive|previousAnswers|studentId|signals/);
  assert.deepEqual(seen.schema.properties.treeId.enum, ['derivatives', null]);
  assert.ok(seen.timeoutMs <= 20000);
  assert.equal(open(id, noModel).status, 'pending');
  const row = read(id);
  db.prepare('UPDATE booking_questionnaires SET result_json=? WHERE booking_id=?')
    .run(JSON.stringify({...JSON.parse(row.result_json), deadline:Date.now()-1}), id);
  process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'false';
  const generic = open(id, noModel);
  assert.equal(generic.status, 'ready');
  assert.equal(JSON.parse(read(id).result_json).source, 'quiz-generic');
  finish({treeId:'derivatives'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(open(id), generic);
  const health = workflowHealth().workflows[0];
  assert.equal(health.quizSelectionFallbacks, 1);
  assert.equal(health.codes['engine-timeout'], 1);
  let state = post(id, {action:'player', answeredBy:'parent'});
  assert.equal(state.question.id, 'question-1');
  while (state.question) state = post(id, {action:'answer', receipt:generic.receipt, node:state.question.id, choice:'unsure'});
  const evidence = getBookingDiagnosticEvidence(id, student.id);
  assert.deepEqual(Object.keys(evidence.answers), ['question-1','question-2','question-3','question-4','question-5']);
  assert.deepEqual(Object.keys(evidence.prompts), Object.keys(evidence.answers));
  assert.equal(evidence.prompts['question-1'], poolFixture().questions[1].prompt);
  assert.equal(evidence.answeredBy, 'parent');
  assert.equal(evidence.signals, undefined);
  assert.equal(evidence.outcome, undefined);
  process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'true';
});

test('flag-on reads an existing legacy row and keeps its fallback receipt and answers', async () => {
  const {savedQuestionnaire, answerQuestionnaire} = await import('../../src/lib/server/booking-questionnaire.ts');
  const id = booking('חשבון דיפרנציאלי');
  const legacy = {version:2, source:'fallback', model:null, failure:'engine-missing',
    questions:[{id:'q1',text:'איזה נושא תרצו לתרגל בשיעור הקרוב?',skillId:null}]};
  db.prepare(`INSERT INTO booking_questionnaires (booking_id,student_id,account_id,evidence_json,evidence_hash,result_json,created_at)
    VALUES(?,?,?,'{}','legacy',?,datetime('now'))`).run(id, student.id, family.id, JSON.stringify(legacy));
  assert.equal(open(id, noModel), null);
  assert.equal(post(id, {action:'player', answeredBy:'student'}), null);
  const {receipt} = savedQuestionnaire(id, family.id);
  answerQuestionnaire(id, family.id, {q1:'שברים'}, receipt);
  const evidence = getBookingDiagnosticEvidence(id, student.id);
  assert.deepEqual(evidence.answers, {q1:'שברים'});
  assert.equal(Object.hasOwn(evidence, 'prompts'), false);
  assert.equal(savedQuestionnaire(id, family.id).receipt, receipt);
});

test('an in-time model choice finishes with the flag off, and the draft and completed quiz survive', async t => {
  t.after(() => {process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'true';});
  const request = 'בקשה חדשה שאינה מתאימה במדויק';
  const id = booking(request);
  let finish, seen;
  const delay = new Promise(resolve => {finish = resolve;});
  const intro = open(id, {run: modelRequest => {seen = modelRequest; return delay;}},
    {goals:'חשבון דיפרנציאלי', schoolTopics:'calc.rules.power'});
  assert.equal(intro.status, 'pending', 'an exact old goal must not override a current request');
  assert.ok(seen.prompt.includes(JSON.stringify({topic:[request]}).slice(1,-1)));
  assert.ok(!seen.prompt.includes('"topic":["חשבון דיפרנציאלי"'));
  process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'false';
  db.prepare("UPDATE booking_questionnaires SET generation_started_at=datetime('now','-2 minutes') WHERE booking_id=?").run(id);
  assert.equal(workflowHealth().workflows[0].stalled, 0);
  assert.equal(open(id).status, 'pending');
  assert.equal(post(id, {action:'player', answeredBy:'student'}).status, 'pending');
  finish({treeId:'derivatives'});
  await new Promise(resolve => setImmediate(resolve));
  let state = open(id, noModel);
  assert.equal(state.question.id, 'q0-0');
  assert.equal(read(id).generation_failure, null);
  assert.equal(JSON.parse(read(id).result_json).source, 'quiz-tree');
  const {receipt} = state;
  state = post(id, {action:'answer', receipt, node:state.question.id, choice:'a'});
  assert.equal(state.answered, 1);
  assert.deepEqual(open(id), state);
  while (state.question) state = post(id, {action:'answer', receipt, node:state.question.id, choice:'a'});
  assert.equal(state.status, 'complete');
  assert.equal(post(id, {action:'note', receipt, note:'מבחן מחר'}).note, 'מבחן מחר');
  const evidence = preparationBriefForBooking({bookingId:id, studentId:student.id}).questionnaire;
  assert.equal(evidence.note, 'מבחן מחר');
  assert.equal(evidence.prompts['q0-0'], treeFixture().nodes['q0-0'].prompt);
  assert.equal(getBookingDiagnosticEvidence(id, student.id, true).prompts['q0-0'], evidence.prompts['q0-0']);
  const unavailable = treeFixture(); unavailable.version = 2; unavailable.nodes[unavailable.start].prompt = 'איזו תשובה מתאימה?';
  write(unavailable);
  assert.ok(workflowHealth().alerts.includes('W1_QUIZ_VERSION_UNAVAILABLE'));
  const restored = treeFixture(); restored.version = 2; write(restored);

  const next = booking();
  assert.equal(open(next, noModel), null);
  const history = questionnaireEvidence(next, family.id);
  assert.ok(history.previousAnswers.some(q => q.prompts?.['q0-0'] === evidence.prompts['q0-0']));
  assert.equal(Object.hasOwn(history, 'skillStatuses'), false);
  assert.equal(Object.hasOwn(history, 'planTemplateId'), false);
  await questionnaireForBooking(next, family.id, {}, {run: async () => ({questions:[{id:'q1',text:'מה תרצו לתרגל?',skillId:null,skillRef:null}]})});
  const legacy = JSON.parse(read(next).evidence_json);
  assert.ok(legacy.previousAnswers.every(q => q.questionnaire.version !== 3));
  assert.deepEqual(Object.keys(legacy), Object.keys(history));
});

test('a current request controls exact match and coverage, with intake as a fallback for blank requests', async () => {
  const unknown = booking('בקשה עמומה חדשה');
  const intro = open(unknown, {run: async () => ({treeId:null})}, {goals:'חשבון דיפרנציאלי', schoolTopics:'calc.rules.power'});
  assert.equal(intro.status, 'pending');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(read(unknown).result_json).source, 'quiz-generic');
  assert.equal(JSON.parse(read(unknown).result_json).coverageGap, undefined);

  const blank = booking('   ');
  assert.equal(open(blank, noModel, {goals:'חשבון דיפרנציאלי', schoolTopics:'בקשה קודמת'}).status, 'ready');
  assert.equal(JSON.parse(read(blank).result_json).source, 'quiz-tree');
  const topics = booking();
  assert.equal(open(topics, noModel, {goals:'בקשה קודמת', schoolTopics:'חשבון דיפרנציאלי'}).status, 'ready');
  assert.equal(JSON.parse(read(topics).result_json).source, 'quiz-tree');
});

test('everyday topic names select the tree without the model, and longer requests still ask it', async () => {
  for (const name of ['נגזרות', ' נגזרת ', 'Derivatives']) {
    const id = booking(name);
    assert.equal(open(id, noModel).status, 'ready', name);
    assert.equal(JSON.parse(read(id).result_json).source, 'quiz-tree', name);
  }
  const vague = booking('נגזרות של פונקציות מעריכיות');
  let asked;
  assert.equal(open(vague, {run: () => (asked = Promise.resolve({treeId:null}))}).status, 'pending');
  assert.ok(asked, 'a longer request still goes to the model');
  await asked;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(read(vague).result_json).source, 'quiz-generic');
  const older = E.createStudent({code:'quiz-test-12', name:'Older learner', accountId:family.id, credential:'fixture-student-12'});
  const olderEnrollment = E.upsertEnrollment({studentId:older.id, subject:'מתמטיקה', level:'כיתה יב · 5 יחידות', teacherId:null});
  const start = Date.now() + (++serial) * 86_400_000;
  const otherGrade = E.reserveBooking({studentId:older.id, enrollmentId:olderEnrollment.id, start:new Date(start).toISOString(),
    end:new Date(start + 90 * 60_000).toISOString(), durationMin:90});
  db.prepare("INSERT INTO lesson_requests(booking_id,student_id,source,text,at) VALUES(?,?,'parent',?,datetime('now'))").run(otherGrade, older.id, 'נגזרות');
  assert.equal(open(otherGrade, noModel).status, 'ready');
  const gap = JSON.parse(read(otherGrade).result_json);
  assert.equal(gap.source, 'quiz-generic');
  assert.equal(gap.coverageGap, true, 'an everyday name for a known topic with no eligible tree is a coverage gap');
});

test('a finished assignment with no approved generic pool alerts W1 until recovery', () => {
  rmSync(join(dir, 'generic.v1.json'));
  try {
    const id = booking();
    const unavailable = open(id, noModel, {clear:['goals','schoolTopics']});
    assert.equal(unavailable.status, 'unavailable');
    assert.ok(read(id).generation_finished_at);
    const health = workflowHealth();
    assert.equal(health.workflows[0].quizUnassignedRecent, 1);
    assert.ok(health.alerts.includes('W1_QUIZ_GENERIC_UNAVAILABLE'));
    assert.match(WORKFLOW_ALERT_ACTIONS.W1_QUIZ_GENERIC_UNAVAILABLE, /approv/i);
    db.prepare("UPDATE booking_questionnaires SET generation_finished_at=datetime('now','-25 hours') WHERE booking_id=?").run(id);
    assert.equal(workflowHealth().workflows[0].quizUnassignedRecent, 0);
    write(poolFixture());
    assert.equal(open(id).status, 'ready');
    assert.equal(workflowHealth().workflows[0].quizUnassignedRecent, 0);
  } finally {
    write(poolFixture());
  }
});

test('saving intake on an assigned quiz preserves the assignment and receipt', () => {
  const id = booking('חשבון דיפרנציאלי');
  const intro = open(id, noModel);
  const before = read(id);
  assert.equal(getBookingIntakeSnapshot(id), null);
  assert.throws(() => open(id, noModel, {goals:42}), /invalid-intake/);
  assert.equal(getBookingIntakeSnapshot(id), null);
  assert.deepEqual(open(id, noModel, {goals:'מטרה מעודכנת'}), intro);
  assert.equal(getLearnerIntake(student.id).goals, 'מטרה מעודכנת');
  assert.equal(getBookingIntakeSnapshot(id).intake.goals, 'מטרה מעודכנת');
  assert.equal(read(id).result_json, before.result_json);
  assert.equal(read(id).evidence_hash, before.evidence_hash);
  assert.deepEqual(open(id, noModel), intro);
  assert.equal(getLearnerIntake(student.id).goals, 'מטרה מעודכנת');
});

test('engine outages bypass selection, and invalid model IDs and extra keys fall back', async () => {
  const {noteEngineFailure, noteEngineSuccess} = await import('../../src/lib/server/lesson/engine-health.ts');
  db.prepare("UPDATE booking_questionnaires SET created_at=datetime('now','-2 hours') WHERE account_id=?").run(family.id);
  const down = booking('בקשה עמומה חדשה');
  noteEngineFailure('codex','engine-auth','');
  try {
    assert.equal(open(down, noModel).status, 'ready');
    assert.equal(read(down).generation_started_at, null);
    assert.equal(read(down).generation_failure, 'engine-auth');
    assert.equal(JSON.parse(read(down).result_json).source, 'quiz-generic');
  } finally { noteEngineSuccess('codex'); }
  for (const response of [{treeId:'derivatives', extra:true}, {treeId:'outside-candidates'}]) {
    const id = booking('בקשה עמומה חדשה');
    assert.equal(open(id, {run:async () => response}).status, 'pending');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(read(id).generation_failure, 'invalid-output');
    assert.equal(JSON.parse(read(id).result_json).source, 'quiz-generic');
  }
});

test('multiple exact matches go to the model and revoked versions cannot be re-approved', async () => {
  const alternate = {...treeFixture(), id:'derivatives-alternate'};
  write(alternate);
  const hash = approve(alternate.id, alternate.version);
  const id = booking('חשבון דיפרנציאלי');
  let candidates;
  const intro = open(id, {run:async request => {
    candidates = request.schema.properties.treeId.enum;
    return {treeId:alternate.id};
  }});
  assert.equal(intro.status, 'pending');
  assert.deepEqual(candidates, ['derivatives', alternate.id, null]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(read(id).result_json).identity.treeId, alternate.id);
  const revoked = revokeQuiz(alternate.id, alternate.version, hash, actor);
  assert.throws(() => approveQuiz(alternate.id, alternate.version, hash, actor), /quiz-version-revoked/);
  assert.deepEqual(quizVersionForOwner(alternate.id, alternate.version).approval, revoked);
});

test('the per-account selection limit reserves only five model attempts', async () => {
  db.prepare("UPDATE booking_questionnaires SET created_at=datetime('now','-2 hours') WHERE account_id=?").run(family.id);
  let calls = 0;
  const deps = {run:async () => {calls++; return {treeId:null};}};
  const bookings = Array.from({length:6}, () => booking('בקשה עמומה חדשה'));
  for (const id of bookings.slice(0,5)) assert.equal(open(id, deps).status, 'pending');
  const limited = bookings[5];
  assert.equal(open(limited, deps).status, 'ready');
  assert.equal(calls, 5);
  assert.equal(read(limited).generation_started_at, null);
  assert.equal(read(limited).generation_failure, 'rate-limit');
  assert.equal(JSON.parse(read(limited).result_json).source, 'quiz-generic');
  await new Promise(resolve => setImmediate(resolve));
});

test('unreadable questionnaire evidence logs only its booking ID', async t => {
  const {readDiagnosticEvidence} = await import('../../src/lib/server/quiz/evidence.ts');
  const log = t.mock.method(console, 'error', () => {});
  assert.equal(readDiagnosticEvidence({booking_id:42, answers_json:'fixture answer', result_json:'invalid fixture content'}), null);
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [['[quiz] could not read questionnaire evidence for booking',42]]);
});

test('a later note and revocation keep the claimed W2 creator and reviewer inputs stable on retry', async () => {
  const {enqueueNativeLesson, claimNativeLessonJob, failNativeLessonJob} = await import('../../src/lib/server/native-learning/jobs.ts');
  const {bookingGenerationContext} = await import('../../src/lib/server/native-learning/authoring.ts');
  const {nativeReviewSubmission} = await import('../../src/lib/server/native-learning/preparation-review.ts');
  const tree = {...treeFixture(), version:3};
  write(tree);
  const hash = approve(tree.id, tree.version);
  const id = booking('math-5u:calc.rules.power', Date.now()+2*60*60_000);
  const {receipt} = open(id, noModel, {goals:'משוואות לינאריות'});
  let state = post(id, {action:'player', answeredBy:'student'});
  while (state.question) state = post(id, {action:'answer', receipt, node:state.question.id, choice:'a'});
  enqueueNativeLesson({bookingId:id, studentId:student.id});
  post(id, {action:'note', receipt, note:'הערה ראשונה'});
  const first = claimNativeLessonJob({bookingId:id});
  assert.equal(first.snapshot.brief.questionnaire.note, 'הערה ראשונה');
  assert.equal(first.snapshot.brief.questionnaire.revoked, false);
  const candidate = {version:'test', bundle:{slides:[],tasks:[],homework:[],games:[]}};
  const authoring = JSON.stringify(bookingGenerationContext(first.snapshot.brief));
  const review = nativeReviewSubmission(first.snapshot, candidate).contextHash;

  post(id, {action:'note', receipt, note:'הערה מאוחרת'});
  revokeQuiz(tree.id, tree.version, hash, actor);
  const tutor = getBookingDiagnosticEvidence(id, student.id, true);
  assert.equal(tutor.note, 'הערה מאוחרת');
  assert.equal(tutor.revoked, true);
  failNativeLessonJob({bookingId:id,attempt:first.attempts,code:'engine-failed',retryable:true});
  db.prepare("UPDATE native_lesson_jobs SET retry_at='2000-01-01T00:00:00.000Z' WHERE booking_id=?").run(id);
  const retry = claimNativeLessonJob({bookingId:id});
  assert.equal(retry.attempts, first.attempts + 1);
  assert.equal(JSON.stringify(bookingGenerationContext(retry.snapshot.brief)), authoring);
  assert.equal(nativeReviewSubmission(retry.snapshot, candidate).contextHash, review);
});

test('owner catalog lists files and approvals, names invalid files, sorts newest first and survives a missing directory', () => {
  const orphan = {...treeFixture(), id:'orphan-tree'};
  write(orphan);
  const hash = approve(orphan.id, orphan.version);
  rmSync(join(dir, 'orphan-tree.v1.json'));
  writeFileSync(join(dir, 'Bad Name.v1.json'), '{}');
  write({...poolFixture(), version:7});
  try {
    const catalog = listQuizVersionsForOwner();
    assert.ok(catalog.invalidFiles.includes('Bad Name.v1.json'));
    assert.deepEqual(catalog.versions.find(entry => entry.id === 'orphan-tree'),
      {id:'orphan-tree', version:1, hash:null, validationError:'קובץ הגרסה חסר.', state:'approved'});
    assert.equal(catalog.versions.find(entry => entry.id === 'generic').version, 7);
    const order = catalog.versions.map(entry => [entry.id, entry.version]);
    assert.deepEqual(order, [...order].sort((a, b) => a[0].localeCompare(b[0]) || b[1] - a[1]));
    renameSync(dir, `${dir}-away`);
    try {
      const empty = listQuizVersionsForOwner();
      assert.deepEqual(empty.invalidFiles, []);
      assert.ok(empty.versions.some(entry => entry.id === 'orphan-tree' && entry.validationError === 'קובץ הגרסה חסר.'));
      assert.ok(!empty.versions.some(entry => entry.id === 'generic' && entry.version === 7));
    } finally {
      renameSync(`${dir}-away`, dir);
    }
  } finally {
    revokeQuiz(orphan.id, orphan.version, hash, actor);
    rmSync(join(dir, 'Bad Name.v1.json'));
    rmSync(join(dir, 'generic.v7.json'));
  }
});

test('a student quiz outcome narrows a whole-topic goal in preparation; a parent-played quiz does not', () => {
  process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'true';
  const tree = {...treeFixture(), version:4};
  write(tree); approve(tree.id, tree.version);
  const play = (answeredBy, request) => {
    const id = booking(request);
    const {receipt} = open(id, noModel, {goals:request, schoolTopics:request});
    let state = post(id, {action:'player', answeredBy});
    while (state.question) state = post(id, {action:'answer', receipt, node:state.question.id, choice:'b'});
    const brief = preparationBriefForBooking({bookingId:id, studentId:student.id});
    assert.deepEqual(brief.questionnaire.outcome.lessonFocus, ['math-5u:calc.meaning.tangent']);
    return brief;
  };
  const refs = brief => brief.curriculum.flatMap(m => m.skills.map(s => s.ref));
  assert.deepEqual(refs(play('student', 'חשבון דיפרנציאלי')), ['math-5u:calc.meaning.tangent']);
  assert.deepEqual(refs(play('parent', 'חשבון דיפרנציאלי')), []);
  // A goal that names one skill is not a whole topic, so the outcome never replaces it. Nothing is selected here
  // because this skill belongs to an earlier grade (כיתה י): a goal's skill name is matched only in the current
  // grade (כיתה יא) and in earlier templates, and narrowing is the only step that reads this track's earlier grades.
  assert.deepEqual(refs(play('student', 'math-5u:calc.rules.power')), []);
});

test('a generic quiz and the free-text note never narrow a whole-topic goal', async () => {
  process.env.QUIZ_QUESTIONNAIRE_ENABLED = 'true';
  // Every prompt and choice, and the note, name a skill in words that would select it in an open answer.
  const pool = {...poolFixture(), version:20};
  for (const question of pool.questions) {
    question.prompt = 'מה הכי קשה לך?';
    question.choices.forEach((choice, i) => {choice.text = ['הסתברות מותנית', 'עץ הסתברויות', 'טבלה דו-ממדית', 'התפלגות בינומית'][i];});
  }
  write(pool);
  const hash = approve(pool.id, pool.version);
  try {
    const request = 'הסתברות', id = booking(request);
    open(id, {run: async () => ({treeId:null})}, {goals:request, schoolTopics:request});
    await new Promise(resolve => setImmediate(resolve));
    const {receipt} = open(id, noModel);
    let state = post(id, {action:'player', answeredBy:'student'});
    while (state.question) state = post(id, {action:'answer', receipt, node:state.question.id, choice:'choice-0'});
    post(id, {action:'note', receipt, note:'הסתברות מותנית קשה לי'});
    const brief = preparationBriefForBooking({bookingId:id, studentId:student.id});
    assert.equal(brief.questionnaire.questionnaire.source, 'quiz-generic');
    assert.equal(brief.questionnaire.questionnaire.identity.poolVersion, pool.version);
    assert.equal(brief.questionnaire.answeredBy, 'student');
    assert.equal(brief.questionnaire.note, 'הסתברות מותנית קשה לי');
    assert.deepEqual(brief.curriculum, []);
    assert.deepEqual(brief.prerequisiteDiagnostics, []);
  } finally {
    revokeQuiz(pool.id, pool.version, hash, actor);
    rmSync(join(dir, `generic.v${pool.version}.json`));
  }
});
