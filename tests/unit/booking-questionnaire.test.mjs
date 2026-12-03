import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(await mkdtemp(join(tmpdir(),'questionnaire-')),'test.db');
const E=await import('../../src/lib/server/entities.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const Q=await import('../../src/lib/server/booking-questionnaire.ts');
const account=E.createAccount({name:'Synthetic family',credential:'q-family'});
const stranger=E.createAccount({name:'Other synthetic family',credential:'q-other'});
let serial=0;
function fixture(){const student=E.createStudent({code:`q-${++serial}`,name:'Synthetic learner',accountId:account.id,credential:`q-${serial}`});const bookingId=E.reserveBooking({studentId:student.id,start:`2027-01-${String(serial+1).padStart(2,'0')}T12:00:00Z`,end:`2027-01-${String(serial+1).padStart(2,'0')}T13:30:00Z`,durationMin:90});return {student,bookingId};}
const payload=(text='איזה שלב במשוואה דורש עזרה?')=>({questions:[{id:'q1',text,skillId:null,skillRef:null}]});
test('Q1 invokes a structured model with contrasting evidence and preserves provenance',async()=>{
 assert.equal(typeof Q.generateQuestionnaire,'function','static intake has no diagnostic generation boundary');
 const seen=[];
 for(const [evidence,text] of [[{reports:[{coverage:[{title:'משוואות',covered:true}]}],homework:[{grade:'redo',task:'שברים'}],prerequisiteBlockers:[{requiresId:31,requires:'שברים',kind:'confirmed-gap'}]},'איך ניגשים לחיבור שברים?'],[{reports:[{coverage:[{title:'נגזרות',covered:true}]}],practice:[{outcome:'correct',topic:'נגזרות'}],prerequisiteBlockers:[{requiresId:32,requires:'אלגברה',kind:'unassessed'}]},'באיזה שלב של בעיית קיצון תרצו להתמקד?']]){
  const result=await Q.generateQuestionnaire({grade:'כיתה יא',bagrutUnits:5,...evidence}, {model:'synthetic-model',run:async request=>{seen.push(request);return payload(text);}});
  assert.equal(result.source,'model'); assert.equal(result.model,'synthetic-model');assert.equal(result.version,2);assert.equal(result.questions[0].text,text);
 }
 assert.notEqual(seen[0].prompt,seen[1].prompt);assert.match(seen[0].prompt,/confirmed-gap/);assert.match(seen[1].prompt,/unassessed/);assert.match(seen[0].prompt,/redo/);assert.ok(seen[0].schema);assert.ok(seen[0].timeoutMs<=30000);
});
test('Q1 invalid model output and classified quota failures use deterministic bounded fallback',async()=>{
 assert.equal(typeof Q.generateQuestionnaire,'function');
 const evidence={grade:'כיתה ח',schoolTopics:'משוואות'};
 const quota=await Q.generateQuestionnaire(evidence,{run:async()=>{throw {kind:'engine-quota'};}});
 const invalid=await Q.generateQuestionnaire(evidence,{run:async()=>({questions:[{id:'q1',text:'<script>bad</script>',skillId:999}]})});
 assert.equal(quota.source,'fallback');assert.equal(quota.failure,'engine-quota');assert.equal(invalid.failure,'invalid-output');assert.deepEqual(quota.questions,invalid.questions);assert.ok(quota.questions.length<=3);
});
test('Q1 ownership precedes model execution; one cached attempt and immutable booking answers',async()=>{
 assert.equal(typeof Q.questionnaireForBooking,'function');
 const {student,bookingId}=fixture();let calls=0;
 const deps={run:async()=>{calls++;return payload();}};
 await assert.rejects(()=>Q.questionnaireForBooking(bookingId,stranger.id,{},deps),/not-allowed/);assert.equal(calls,0);
 const first=await Q.questionnaireForBooking(bookingId,account.id,{grade:'כיתה ח',schoolTopics:'משוואות'},deps);
 const again=await Q.questionnaireForBooking(bookingId,account.id,{schoolTopics:'שינוי'},deps);
 assert.deepEqual(again,first);assert.equal(calls,1);
 assert.throws(()=>Q.answerQuestionnaire(bookingId,stranger.id,{q1:'wrong'}),/not-allowed/);
 assert.throws(()=>Q.answerQuestionnaire(bookingId,account.id,{forged:'bad'},first.receipt),/invalid-answer/);
 const answered=Q.answerQuestionnaire(bookingId,account.id,{q1:'לא בטוח/ה'},first.receipt);assert.equal(answered.answers.q1,'לא בטוח/ה');
 assert.deepEqual(Q.answerQuestionnaire(bookingId,account.id,{q1:'לא בטוח/ה'},first.receipt),answered);
 assert.throws(()=>Q.answerQuestionnaire(bookingId,account.id,{q1:'changed'},first.receipt),/already-answered/);
 const row=handle().prepare('SELECT * FROM booking_questionnaires WHERE booking_id=?').get(bookingId);
 assert.equal(row.student_id,student.id);assert.equal(JSON.parse(row.result_json).questions[0].text,first.questions[0].text);assert.equal(JSON.parse(row.answers_json).q1,'לא בטוח/ה');
});
test('Q1 cannot replace an answered fallback and rejects stale displayed question receipts',async()=>{
 const {bookingId}=fixture();let release;const wait=new Promise(r=>{release=r;});
 const generating=Q.questionnaireForBooking(bookingId,account.id,{}, {run:async()=>{await wait;return payload('מה תרצו לחזק באלגברה?');}});
 const displayed=Q.savedQuestionnaire(bookingId,account.id);
 assert.equal(displayed.failure,'in-progress');
 const answered=Q.answerQuestionnaire(bookingId,account.id,{q1:'לא בטוח',q2:'לא בטוח'},displayed.receipt);
 release();assert.deepEqual(await generating,answered);
 const f=fixture();let release2;const wait2=new Promise(r=>{release2=r;});
 const generating2=Q.questionnaireForBooking(f.bookingId,account.id,{}, {run:async()=>{await wait2;return payload();}});
 const stale=Q.savedQuestionnaire(f.bookingId,account.id);release2();await generating2;
 assert.throws(()=>Q.answerQuestionnaire(f.bookingId,account.id,{q1:'תשובה'},stale.receipt),/stale-questionnaire/);
});
test('Q1 limits model attempts across bookings, preserves failure evidence and rejects cancelled bookings',async()=>{
 let calls=0;
 const before=Number(handle().prepare('SELECT COUNT(*) n FROM booking_questionnaires WHERE account_id=?').get(account.id).n);
 for(let i=0;i<4;i++){const f=fixture();const q=await Q.questionnaireForBooking(f.bookingId,account.id,{}, {run:async()=>{calls++;throw {kind:'engine-quota'};}});if(q.failure==='rate-limit')assert.equal(q.source,'fallback');}
 assert.equal(calls,Math.min(4,Math.max(0,5-before)),'account-wide cap is durable, not only in-memory');
 const f=fixture();E.cancelBooking(f.bookingId);await assert.rejects(()=>Q.questionnaireForBooking(f.bookingId,account.id,{}, {run:async()=>{throw Error('must not run');}}),/not-allowed/);
});
test('Q1 assembles exact enrollment history, stable prerequisite IDs and unknowns without hidden/private data',async()=>{
 const P=await import('../../src/lib/server/plans/store.ts');
 const f=fixture();const enrollment=E.upsertEnrollment({studentId:f.student.id,subject:'מתמטיקה',level:'כיתה יא',teacherId:null});
 const other=E.upsertEnrollment({studentId:f.student.id,subject:'פיזיקה',level:'כיתה יא',teacherId:null});
 const db=handle();db.prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(enrollment.id,f.bookingId);
 const template={id:'synthetic-q',version:1,topics:[{key:'topic',title:'נושא',branches:[{key:'branch',title:'ענף',skills:[{key:'fractions',title:'שברים'},{key:'equations',title:'משוואות',requires:['fractions']}]}]}]};
 const plan=P.createPlan({studentId:f.student.id,enrollmentId:enrollment.id,template,goal:'משוואות'});
 const nodes=P.planData(plan).nodes;const fractions=nodes.find(n=>n.key==='fractions'),equations=nodes.find(n=>n.key==='equations');
 const booking=(eid,day)=>E.reserveBooking({studentId:f.student.id,enrollmentId:eid,start:`2026-11-${day}T12:00:00Z`,end:`2026-11-${day}T13:30:00Z`,durationMin:90});
 const previous=booking(enrollment.id,'01'),foreign=booking(other.id,'02');
 for(const [b,word]of [[previous,'שברים'],[foreign,'PRIVATE_OTHER_SUBJECT']]){
  const report=db.prepare("INSERT INTO lesson_reports(booking_id,student_id,enrollment_id,created_at,updated_at) VALUES(?,?,?,'2026-11-02','2026-11-02')").run(b,f.student.id,b===previous?enrollment.id:other.id);
  db.prepare("INSERT INTO lesson_report_notes(report_id,at,teaching_coverage) VALUES(?,'2026-11-02',?)").run(report.lastInsertRowid,JSON.stringify({schema:'drive-report-v1',coverage:{source:'manual',topics:[{title:word,covered:true,comment:'PRIVATE_TUTOR_COMMENT'}]}}));
  db.prepare("INSERT INTO homework(student_id,booking_id,node_id,task,grade,submitted_at,assigned_at) VALUES(?,?,?,?, 'redo','2026-11-02','2026-11-01')").run(f.student.id,b,b===previous?fractions.id:null,word);
  db.prepare("INSERT INTO native_results(student_id,booking_id,game_id,round_id,skill_node_id,outcome,attempts,at) VALUES(?,?,'quiz','r1',?,'assisted',2,'2026-11-02')").run(f.student.id,b,b===previous?fractions.id:null);
 }
 db.prepare("INSERT INTO lesson_requests(booking_id,student_id,source,text,at) VALUES(?,?,'parent','משוואות למבחן','2026-11-30')").run(f.bookingId,f.student.id);
 let evidence=Q.questionnaireEvidence(f.bookingId,account.id);
 assert.equal(evidence.reports.length,1);assert.equal(evidence.homework.length,1);assert.equal(evidence.practice.length,1);assert.equal(evidence.homework[0].grade,'redo');assert.equal(evidence.practice[0].outcome,'assisted');assert.equal(evidence.bookingRequest.text,'משוואות למבחן');
 assert.equal(evidence.prerequisiteBlockers[0].requiresId,fractions.id);assert.equal(evidence.prerequisiteBlockers[0].kind,'unassessed');
 P.addStatusEvent(plan,fractions.id,'needs_review');evidence=Q.questionnaireEvidence(f.bookingId,account.id);assert.equal(evidence.prerequisiteBlockers[0].kind,'confirmed-gap');
 assert.doesNotMatch(JSON.stringify(evidence),/PRIVATE_|credential|accountId|Synthetic learner/);
 P.setVisibility(plan,nodes.find(n=>n.kind==='branch').id,'hidden');evidence=Q.questionnaireEvidence(f.bookingId,account.id);
 assert.deepEqual(evidence.skills,[]);assert.deepEqual(evidence.prerequisiteBlockers,[]);assert.deepEqual(evidence.homework,[]);assert.deepEqual(evidence.practice,[]);
 db.prepare("UPDATE lesson_report_notes SET teaching_coverage=?").run(JSON.stringify({schema:'drive-report-v1',coverage:{topics:'legacy-invalid'}}));
 assert.equal(Q.questionnaireEvidence(f.bookingId,account.id).reports[0].coverage,null,'malformed historical coverage remains unknown');
});

test('Q1 preparation reader returns only exact booking/student answered evidence with family provenance',async()=>{
 const {bookingId,student}=fixture();
 assert.equal(typeof Q.getBookingDiagnosticEvidence,'function');
 const q=await Q.questionnaireForBooking(bookingId,account.id,{}, {run:async()=>payload()});
 assert.equal(Q.getBookingDiagnosticEvidence(bookingId,student.id),null);
 const answers=Object.fromEntries(q.questions.map(q=>[q.id,'לא בטוח']));Q.answerQuestionnaire(bookingId,account.id,answers,q.receipt);
 const evidence=Q.getBookingDiagnosticEvidence(bookingId,student.id);assert.equal(evidence.source,'family-diagnostic');assert.equal(evidence.questionnaire.version,2);assert.deepEqual(evidence.answers,answers);assert.equal(evidence.evidenceHash.length,64);
 assert.equal(Q.getBookingDiagnosticEvidence(bookingId,student.id+999),null);
});


test('Q1 review: booked grade wins while conflicting family evidence is retained', async()=>{
 const I=await import('../../src/lib/server/booking-intake.ts');
 const f=fixture(), enrollment=E.upsertEnrollment({studentId:f.student.id,subject:'מתמטיקה',level:'כיתה יא',teacherId:null});
 handle().prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(enrollment.id,f.bookingId);
 I.saveLearnerIntake(f.student.id,{grade:'כיתה ח'});
 const evidence=Q.questionnaireEvidence(f.bookingId,account.id);
 assert.equal(evidence.grade,'כיתה יא'); assert.equal(evidence.familyReportedGrade,'כיתה ח');
});
test('Q1 review: unbooked homework requires an exact visible enrollment skill',async()=>{
 const P=await import('../../src/lib/server/plans/store.ts');
 const f=fixture(), enrollment=E.upsertEnrollment({studentId:f.student.id,subject:'מתמטיקה',level:'כיתה ח',teacherId:null});
 const foreign=E.upsertEnrollment({studentId:f.student.id,subject:'פיזיקה',level:'כיתה ח',teacherId:null});
 handle().prepare('UPDATE bookings_v2 SET enrollment_id=? WHERE id=?').run(enrollment.id,f.bookingId);
 const template={id:'review-q1',version:1,topics:[{key:'t',title:'נושא',branches:[{key:'b',title:'ענף',skills:[{key:'fractions',title:'שברים'}]}]}]};
 const ownPlan=P.createPlan({studentId:f.student.id,enrollmentId:enrollment.id,template,goal:'שברים'});
 const foreignPlan=P.createPlan({studentId:f.student.id,enrollmentId:foreign.id,template,goal:'שברים'});
 const own=P.planData(ownPlan).nodes.find(n=>n.kind==='skill'), other=P.planData(foreignPlan).nodes.find(n=>n.kind==='skill');
 for (const [node,task] of [[own.id,'שברים'],[other.id,'FOREIGN'],[null,'UNKNOWN']]) handle().prepare("INSERT INTO homework(student_id,node_id,task,grade,assigned_at,graded_at) VALUES(?,?,?,'redo','2026-11-01','2026-11-02')").run(f.student.id,node,task);
 const evidence=Q.questionnaireEvidence(f.bookingId,account.id);
 assert.deepEqual(evidence.homework.map(h=>h.task),['שברים']);assert.equal(evidence.homework[0].grade,'redo');
 P.setVisibility(ownPlan,own.id,'hidden');assert.deepEqual(Q.questionnaireEvidence(f.bookingId,account.id).homework,[]);
});
test('Q1 review: ordinary comparison symbols remain valid plain text',async()=>{
 for(const text of ['אילו מספרים מקיימים x > 3?','מתי מתקיים x < 5?']) {
  const q=await Q.generateQuestionnaire({}, {run:async()=>payload(text)});
  assert.equal(q.source,'model');assert.equal(q.questions[0].text,text);
 }
});
test('Q1 review: questionnaire migration coexists with existing report authorization version 065 in either order',async()=>{
 const {DatabaseSync}=await import('node:sqlite');const {migrate}=await import('../../src/lib/server/migrations/index.ts');const {MIGRATIONS}=await import('../../src/lib/server/migrations/list.ts');
 const {CANDIDATE_MIGRATIONS}=await import('../candidate-migration-lineage.mjs');
 const questionnaire=CANDIDATE_MIGRATIONS.find(m=>m.name.endsWith('booking_questionnaires'));
 assert.equal(questionnaire.version,66);
 const report=MIGRATIONS.find(m=>m.name==='065_report_material_authorizations')??{version:65,name:'065_report_material_authorizations',sql:'CREATE TABLE report_material_authorizations(workspace TEXT,material_id TEXT,booking_id INTEGER,receipt_release TEXT,signature TEXT,revoked INTEGER DEFAULT 0);'};
 for(const first of ['report','questionnaire']) {
  const db=new DatabaseSync(':memory:');try{
   migrate(db,MIGRATIONS.filter(m=>m.version<65));
   migrate(db,[first==='report'?report:questionnaire]);
   migrate(db,[...MIGRATIONS.filter(m=>m.version!==65),report]);migrate(db,[...MIGRATIONS.filter(m=>m.version!==65),report]);
   for(const name of ['report_material_authorizations','booking_questionnaires']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(name));
  }finally{db.close();}
 }
});
