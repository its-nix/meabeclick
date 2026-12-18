import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdir, mkdtemp, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {familySession, login, startServer} from './harness.mjs';
import {poolFixture} from '../unit/quiz-fixtures.mjs';

test('quiz HTTP approves with the flag off, keeps owned play receipts and shows tutor evidence after the lesson', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'quiz-http-'));
  t.after(() => rm(cwd, {force:true, recursive:true}));
  const dir = join(cwd, 'src/lib/server/quiz-trees');
  await mkdir(dir, {recursive:true});
  await Promise.all(['build', 'templates', 'static'].map(path => symlink(resolve(path), join(cwd, path), 'dir')));
  await writeFile(join(dir, 'generic.v1.json'), JSON.stringify(poolFixture()));
  const server = await startServer({cwd, env:{QUIZ_QUESTIONNAIRE_ENABLED:'true'}});
  const db = new DatabaseSync(server.dbPath);
  let disabled;
  try {
    disabled = await startServer({cwd, env:{QUIZ_QUESTIONNAIRE_ENABLED:'false', DB_PATH:server.dbPath}});
    const browser = base => ({
      get: (path, cookie) => fetch(base + path, cookie ? {headers:{Cookie:cookie}} : {}),
      post: (path, body, cookie, origin = base) => fetch(base + path, {method:'POST',
        headers:{'Content-Type':'application/json', Origin:origin, ...(cookie ? {Cookie:cookie} : {})}, body:JSON.stringify(body)}),
    });
    const {get, post} = browser(server.baseUrl);
    const off = browser(disabled.baseUrl);
    const owner = await login(disabled.baseUrl);
    const approvalPath = '/api/quiz-tree-approvals/generic/1';
    const tutorId = db.prepare("INSERT INTO teachers(name,role,active) VALUES('Synthetic tutor','tutor',1)").run().lastInsertRowid;
    const payload = `${tutorId}.${Date.now()+60_000}`;
    const signed = createHmac('sha256','test-secret-not-a-real-one').update('assigned-tutor:'+payload).digest('base64url');
    const tutor = `maab_session=${payload}.${signed}`;
    assert.equal((await off.get(approvalPath)).status, 401);
    const tutorView = await off.get(approvalPath,tutor);
    assert.equal(tutorView.status, 200);
    assert.equal((await tutorView.json()).canDecide, false);
    const view = await off.get(approvalPath,owner);
    assert.equal(view.status, 200);
    const {hash, content, approval} = await view.json();
    assert.equal(content.id, 'generic');
    assert.equal(approval, null);
    const approve = {action:'approve',hash};
    assert.equal((await off.post(approvalPath,approve,tutor)).status, 403);
    assert.equal((await off.post(approvalPath,approve,owner,'https://foreign.example')).status, 403);
    assert.equal((await off.post(approvalPath,{...approve,hash:'0'.repeat(64)},owner)).status, 409);
    await t.test('an unexpected approval write failure is a generic 500', async () => {
      db.exec(`CREATE TRIGGER reject_quiz_approval BEFORE INSERT ON quiz_tree_approvals
        BEGIN SELECT RAISE(ABORT, 'fixture database diagnostic'); END`);
      try {
        const failed = await off.post(approvalPath,approve,owner);
        assert.equal(failed.status, 500);
        assert.deepEqual(await failed.json(), {error:'quiz-approval-failed'});
      } finally {
        db.exec('DROP TRIGGER reject_quiz_approval');
      }
    });
    assert.equal((await off.post(approvalPath,approve,owner)).status, 200);

    const request = {name:'Synthetic quiz learner',subject:'מתמטיקה',level:'כיתה יא',
      phone:'0500000000',email:'quiz-family@example.test',start:'2028-12-10T10:00:00+02:00',
      end:'2028-12-10T11:30:00+02:00',durationMin:90,mode:'online',intake:{goals:'לתרגל'}};
    const result = await post('/api/book',request);
    assert.equal(result.status, 200);
    const family = await familySession((await result.json()).portal.link);
    const {bookings:[{bookingId}]} = await (await get('/api/bookings',family)).json();
    const path = `/api/booking-questionnaire/${bookingId}`;
    const assigned = db.prepare('SELECT result_json FROM booking_questionnaires WHERE booking_id=?').get(bookingId);
    assert.equal(JSON.parse(assigned.result_json).source, 'quiz-generic', 'submitted goals start assignment at booking');
    await t.test('grade-only bookings await the first quiz open or intake save', async () => {
      for (const [day, action] of [[11, 'open'], [12, 'intake']]) {
        const result = await post('/api/book',{...request,start:`2028-12-${day}T10:00:00+02:00`,
          end:`2028-12-${day}T11:30:00+02:00`,intake:{grade:'כיתה יא'}},family);
        assert.equal(result.status, 200);
        const id = db.prepare('SELECT MAX(id) AS id FROM bookings_v2').get().id;
        const read = () => db.prepare('SELECT result_json FROM booking_questionnaires WHERE booking_id=?').get(id);
        assert.equal(read(), undefined, 'an earlier booking’s saved goals do not start selection');
        const path = `/api/booking-questionnaire/${id}`;
        const started = action === 'open' ? await get(path,family) :
          await post(path,{action:'generate',intake:{goals:'נושא לשיעור'}},family);
        assert.equal(started.status, 200);
        assert.equal(JSON.parse(read().result_json).source, 'quiz-generic');
      }
    });
    assert.equal((await get(path)).status, 401);
    assert.equal((await get(path,owner)).status, 401);
    assert.equal((await off.post(approvalPath,approve,family)).status, 401);
    const intro = await (await get(path,family)).json();
    assert.deepEqual(Object.keys(intro), ['questionnaire']);
    const {receipt} = intro.questionnaire;
    assert.equal(intro.questionnaire.status, 'ready');
    const state = await (await post(path,{action:'player',answeredBy:'student'},family)).json();
    assert.equal(state.questionnaire.question.id, 'question-1');
    assert.equal(state.questionnaire.question.choices.length, 5);
    assert.equal((await post(path,{action:'answer',receipt:'bad',node:'question-1',choice:'unsure'},family)).status, 400);
    assert.equal((await post(path,{action:'answer',receipt,node:'question-1',choice:'unsure'},family)).status, 200);
    assert.equal((await off.post(approvalPath,{action:'revoke',hash},owner)).status, 200);
    assert.ok((await (await off.get(approvalPath,owner)).json()).approval.revoked_at);
    const saved = await off.post(path,{action:'generate',intake:{goals:'תיקון מטרה'}},family);
    assert.equal(saved.status, 200);
    let progress = (await saved.json()).questionnaire;
    assert.equal(progress.receipt, receipt);
    assert.equal(progress.answered, 1);
    assert.equal(db.prepare('SELECT goals FROM learner_intake').get().goals, 'תיקון מטרה');
    assert.equal((await off.post(path,{action:'generate'},family)).status, 200);
    assert.equal(db.prepare('SELECT goals FROM learner_intake').get().goals, 'תיקון מטרה');
    assert.equal((await off.post(path,{action:'generate',intake:null},family)).status, 400);
    const legacy = await off.post(path,{action:'answer',answers:{q1:'בדיקה'},receipt:'legacy'},family);
    assert.equal(legacy.status, 200);
    assert.deepEqual((await legacy.json()).questionnaire, progress);
    assert.equal((await (await off.get(path,family)).json()).questionnaire.receipt, receipt);
    while (progress.question) {
      const answer = await off.post(path,{action:'answer',receipt,node:progress.question.id,choice:'unsure'},family);
      assert.equal(answer.status, 200);
      progress = (await answer.json()).questionnaire;
    }
    assert.equal(progress.status, 'complete');
    assert.equal((await off.post(path,{action:'note',note:'מבחן מחר'},family)).status, 400);
    assert.equal((await off.post(path,{action:'note',receipt,note:'מבחן מחר'},family)).status, 200);
    const report = `/api/frontend/report/${bookingId}`;
    const upcoming = await (await off.get(report,owner)).json();
    assert.equal(upcoming.reportable, false);
    assert.equal(upcoming.quiz.note, 'מבחן מחר');
    db.prepare(`UPDATE bookings_v2 SET start='2026-01-05T10:00:00Z', "end"='2026-01-05T11:30:00Z' WHERE id=?`).run(bookingId);
    const finished = await off.get(report,owner);
    assert.equal(finished.status, 200);
    const diagnostic = (await finished.json()).quiz;
    assert.deepEqual(diagnostic, upcoming.quiz);
    assert.equal(diagnostic.revoked, true);
    assert.equal(diagnostic.note, 'מבחן מחר');
    assert.equal(diagnostic.prompts['question-1'], poolFixture().questions[1].prompt);
    assert.equal(diagnostic.answers['question-1'], 'לא יודע/ת');
  } finally {
    db.close();
    await disabled?.stop();
    await server.stop();
  }
});
