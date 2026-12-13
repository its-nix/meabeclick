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
test('Q1 keeps the exact interim questions and receipt after a model finishes',async()=>{
 const {bookingId}=fixture();let release;const wait=new Promise(r=>{release=r;});
 const generating=Q.questionnaireForBooking(bookingId,account.id,{}, {run:async()=>{await wait;return payload('מה תרצו לחזק באלגברה?');}});
 assert.equal(Q.savedQuestionnaire(bookingId,account.id).failure,'in-progress');
 assert.throws(()=>Q.answerQuestionnaire(bookingId,account.id,{},'invalid'),/stale-questionnaire/);
 assert.equal(handle().prepare('SELECT fallback_presented_at FROM booking_questionnaires WHERE booking_id=?').get(bookingId).fallback_presented_at,null);
 const displayed=Q.savedQuestionnaire(bookingId,account.id,true);
 assert.equal(displayed.failure,'in-progress');
 const answered=Q.answerQuestionnaire(bookingId,account.id,{q1:'לא בטוח',q2:'לא בטוח'},displayed.receipt);
 release();assert.deepEqual(await generating,answered);
 const f=fixture();let release2;const wait2=new Promise(r=>{release2=r;});
 const generating2=Q.questionnaireForBooking(f.bookingId,account.id,{}, {run:async()=>{await wait2;throw {kind:'engine-quota'};}});
 const shown=await Q.questionnaireForBooking(f.bookingId,account.id,{},{run:async()=>assert.fail('a second call must not start')});
 release2();assert.deepEqual(await generating2,shown);
 const stored=handle().prepare('SELECT generation_started_at,generation_finished_at,generation_failure FROM booking_questionnaires WHERE booking_id=?').get(f.bookingId);
 assert.ok(stored.generation_started_at);
 assert.ok(stored.generation_finished_at);
 assert.equal(stored.generation_failure,'engine-quota');
 const saved=Q.answerQuestionnaire(f.bookingId,account.id,{q1:'תרגול',q2:'לא בטוח'},shown.receipt);
 assert.equal(saved.receipt,shown.receipt);
 assert.deepEqual(saved.questions,shown.questions);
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
 const report=MIGRATIONS.find(m=>m.name==='065_report_material_authorizations');assert.ok(report);
 for(const first of ['report','questionnaire']) {
  const db=new DatabaseSync(':memory:');try{
   migrate(db,MIGRATIONS.filter(m=>m.version<65));
   migrate(db,[first==='report'?report:questionnaire]);
   migrate(db,[...MIGRATIONS.filter(m=>m.version!==65),report]);migrate(db,[...MIGRATIONS.filter(m=>m.version!==65),report]);
   for(const name of ['report_material_authorizations','booking_questionnaires']) assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(name));
  }finally{db.close();}
 }
});

const skipAccount=E.createAccount({name:'Synthetic skip family',credential:'q-skip'});
const day=n=>new Date(Date.now()+n*86400000).toISOString();
function skipFixture({request='לתרגל משוואות',reportDaysAgo=3,accountId=skipAccount.id}={}){
 const student=E.createStudent({code:`q-skip-${++serial}`,name:'Synthetic learner',accountId,credential:`q-skip-${serial}`});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'כיתה ח',teacherId:null});
 // Keep future bookings clear of the 12:00–13:30 UTC fixture and retain the spacing of past bookings.
 const at=n=>{
  const start=new Date(day(n));
  if(n>0)start.setUTCHours(6,0,0,0);
  return {start:start.toISOString(),end:new Date(start.getTime()+90*60000).toISOString()};
 };
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,...at(60+serial),durationMin:90});
 assert.ok(bookingId);
 // Past bookings take one of five 2-hour slots before 10:00 UTC, so at any run time they stay clear of the
 // fixed 12:00–13:30 UTC November bookings above and of each other.
 const past=new Date(day(-reportDaysAgo-1-Math.floor(serial/5)));past.setUTCHours((serial%5)*2,0,0,0);
 const previous=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start:past.toISOString(),end:new Date(past.getTime()+90*60000).toISOString(),durationMin:90});
 assert.ok(previous);
 const db=handle(),report=db.prepare("INSERT INTO lesson_reports(booking_id,student_id,enrollment_id,created_at,updated_at) VALUES(?,?,?,?,?)").run(previous,student.id,enrollment.id,day(-reportDaysAgo),day(-reportDaysAgo));
 db.prepare("INSERT INTO lesson_report_notes(report_id,at,teaching_coverage) VALUES(?,?,?)").run(report.lastInsertRowid,day(-reportDaysAgo),JSON.stringify({schema:'drive-report-v1',coverage:{source:'manual',topics:[{title:'משוואות',covered:true}]}}));
 if(request)db.prepare("INSERT INTO lesson_requests(booking_id,student_id,source,text,at) VALUES(?,?,'parent',?,?)").run(bookingId,student.id,request,day(0));
 return {student,bookingId};
}
test('W1 sufficiency requires this booking’s request and a recent report with covered material',()=>{
 const now=Date.parse('2026-12-05T00:00:00Z');
 const covered={title:'משוואות',covered:true},recent={at:'2026-11-20T10:00:00Z',coverage:[covered]};
 const bookingRequest={text:'משוואות'};
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,reports:[recent]},now),true);
 for(const request of [null,{text:'  '}])assert.equal(Q.questionnaireNotNeeded({bookingRequest:request,reports:[recent]},now),false);
 for(const coverage of [null,[],[{...covered,covered:false}],[{...covered,title:'  '}]])assert.equal(Q.questionnaireNotNeeded({bookingRequest,reports:[{...recent,coverage}]},now),false);
 for(const at of ['2026-10-01T10:00:00Z','2026-12-06T10:00:00Z','invalid'])assert.equal(Q.questionnaireNotNeeded({bookingRequest,reports:[{...recent,at}]},now),false);
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,reports:[]},now),false);
 const newer={at:'2026-11-25T10:00:00Z',coverage:[{...covered,covered:false}]};
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,reports:[newer,recent]},now),false);
});
test('W1 generic, unrelated and partially matched requests still ask; scoped skill IDs can skip',()=>{
 const now=Date.parse('2026-12-05T00:00:00Z');
 const skill={ref:'math-7:alg.eq.linear',key:'alg.eq.linear',title:'משוואות קוויות'};
 const recent={at:'2026-11-20T10:00:00Z',coverage:[{title:'משוואות',covered:true}]};
 for(const text of ['עזרה','לתרגל שברים','לתרגל משוואות ואחוזים','לא משוואות']){
  assert.equal(Q.questionnaireNotNeeded({bookingRequest:{text},reports:[recent]},now),false,text);
 }
 const bookingRequest={text:skill.ref};
 const planTarget={...skill,id:77,source:'plan',status:'with_help',assessedAt:recent.at};
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,selectedTargets:[planTarget]},now),true);
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,selectedTargets:[{...planTarget,assessedAt:'2026-10-01T10:00:00Z'}]},now),false);
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,selectedTargets:[planTarget],homework:[{skillId:77,grade:'redo'}]},now),false);
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,selectedTargets:[{...planTarget,status:'not_checked'}]},now),false);
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,selectedTargets:[{...planTarget,source:'curriculum-target'}]},now),false);
 const coveredSkill={...recent,coverage:[{title:'מטרת השיעור',covered:true,skill}]};
 assert.equal(Q.questionnaireNotNeeded({bookingRequest,reports:[coveredSkill]},now),true);
});
test('W1 a covered topic cannot suppress questions about unresolved matching evidence',async()=>{
 const bookingRequest={text:'לתרגל משוואות קוויות'};
 const reports=[{at:day(-3),coverage:[{title:'משוואות קוויות',covered:true}]}];
 const skill={id:77,ref:'math-7:alg.eq.linear',key:'alg.eq.linear',title:'משוואות קוויות',source:'plan',status:'independent'};
 for(const additional of [
  {goalPlanTargets:[{...skill,status:'needs_review'}]},
  {goalPlanTargets:[{...skill,status:'not_checked'}]},
  {goalPlanTargets:[skill],homework:[{skillId:77,grade:'redo'}]},
  {goalPlanTargets:[skill],practice:[{skillId:'77',outcome:'incorrect'}]},
 ]){
  const evidence={bookingRequest,reports,...additional};
  assert.equal(Q.questionnaireNotNeeded(evidence),false);
  const q=await Q.generateQuestionnaire(evidence,{run:async()=>({questions:[]})});
  assert.equal(q.failure,'insufficient-evidence');
  assert.equal(q.questions.length,2);
 }
});
test('W1 a plan correction retains its observation date for the skip decision',async()=>{
 const P=await import('../../src/lib/server/plans/store.ts');
 const {student,bookingId}=skipFixture({request:'questionnaire-recency:fractions',reportDaysAgo:40});
 const db=handle(),enrollmentId=db.prepare('SELECT enrollment_id FROM bookings_v2 WHERE id=?').get(bookingId).enrollment_id;
 const template={id:'questionnaire-recency',version:1,topics:[{key:'t',title:'נושא',branches:[{key:'b',title:'ענף',skills:[{key:'fractions',title:'שברים'}]}]}]};
 const planId=P.createPlan({studentId:student.id,enrollmentId,template,goal:'שברים'});
 const node=P.planData(planId).nodes.find(n=>n.kind==='skill');
 P.addStatusEvent(planId,node.id,'with_help');
 const original=P.planData(planId).events.find(event=>event.type==='status');
 db.prepare('UPDATE plan_events SET at=? WHERE id=?').run(day(-40),original.id);
 P.correctStatusEvent(planId,original.id,'independent');
 const evidence=()=>Q.questionnaireEvidence(bookingId,skipAccount.id);
 assert.equal(Q.questionnaireNotNeeded(evidence()),false);
 P.addStatusEvent(planId,node.id,'independent');
 assert.equal(Q.questionnaireNotNeeded(evidence()),true);
});
test('W1 a named booking request plus recent covered report is sufficient with no conflicting evidence',async()=>{
 let calls=0;
 const evidence={bookingRequest:{text:'משוואות'},reports:[{at:day(-2),coverage:[{title:'משוואות',covered:true}]}]};
 assert.equal(Q.questionnaireNotNeeded(evidence),true);
 const skip=await Q.generateQuestionnaire(evidence,{run:async()=>{calls++;return payload();}});
 assert.deepEqual(skip,{version:2,source:'skipped',model:null,failure:null,questions:[]});assert.equal(calls,0);
});
test('W1 a known-down engine uses an immediate fallback and an expired quota window allows calls',async()=>{
 const db=handle();let calls=0;const run=async()=>{calls++;return payload();};
 try{
  db.prepare("INSERT INTO engine_status(engine,kind,until,at) VALUES('codex','engine-quota',?,?)").run(day(1),day(0));
  const down=await Q.generateQuestionnaire({grade:'כיתה ח'},{run});
  assert.equal(down.source,'fallback');assert.equal(down.failure,'engine-quota');assert.equal(calls,0);
  const {bookingId}=skipFixture({request:false});
  const booked=await Q.questionnaireForBooking(bookingId,skipAccount.id,{},{run});
  assert.equal(booked.failure,'engine-quota');assert.equal(booked.questions.length,2);assert.equal(calls,0);
  assert.deepEqual(Q.savedQuestionnaire(bookingId,skipAccount.id),booked);
  db.prepare("UPDATE engine_status SET kind='engine-auth',until=NULL").run();
  assert.equal((await Q.generateQuestionnaire({grade:'כיתה ח'},{run})).failure,'engine-auth');assert.equal(calls,0);
  db.prepare("UPDATE engine_status SET kind='engine-quota',until=?").run(day(-1));
  assert.equal((await Q.generateQuestionnaire({grade:'כיתה ח'},{run})).source,'model');assert.equal(calls,1);
  assert.deepEqual(await Q.questionnaireForBooking(bookingId,skipAccount.id,{},{run}),booked);
  assert.equal(calls,1,'recovery applies to new claims and preserves the saved fallback and answer receipt');
 }finally{db.prepare("DELETE FROM engine_status WHERE engine='codex'").run();}
});
test('W1 a stale engine record without a reset allows the next questionnaire to probe',async t=>{
 const db=handle(),now=Date.parse('2026-12-05T12:00:00Z');
 t.mock.timers.enable({apis:['Date'],now});
 let calls=0;const run=async()=>{calls++;return payload();};
 try{
  db.prepare("INSERT INTO engine_status(engine,kind,until,at) VALUES('codex','engine-auth',NULL,?)").run(new Date(now).toISOString());
  const fresh=await Q.generateQuestionnaire({},{run});
  assert.equal(fresh.failure,'engine-auth');assert.equal(calls,0);
  t.mock.timers.tick(30*60_000+1);
  const stale=await Q.generateQuestionnaire({},{run});
  assert.equal(stale.source,'model');assert.equal(calls,1);
 }finally{db.prepare("DELETE FROM engine_status WHERE engine='codex'").run();}
});
test('W1 skipped and known-down bookings do not exhaust the model rate limit',async()=>{
 const accountId=E.createAccount({name:'Synthetic rate fixture',credential:'q-rate-skip'}).id;
 let calls=0;const deps={run:async()=>{calls++;return payload();}};
 for(let i=0;i<3;i++){
  const {bookingId}=skipFixture({accountId});
  assert.equal((await Q.questionnaireForBooking(bookingId,accountId,{},deps)).source,'skipped');
 }
 const db=handle();
 try{
  db.prepare("INSERT INTO engine_status(engine,kind,until,at) VALUES('codex','engine-auth',NULL,?)").run(day(0));
  for(let i=0;i<3;i++){
   const {bookingId}=skipFixture({accountId,request:false});
   assert.equal((await Q.questionnaireForBooking(bookingId,accountId,{},deps)).failure,'engine-auth');
  }
 }finally{db.prepare("DELETE FROM engine_status WHERE engine='codex'").run();}
 assert.equal(calls,0);
 const {bookingId}=skipFixture({accountId,request:false});
 assert.equal((await Q.questionnaireForBooking(bookingId,accountId,{},deps)).source,'model');
 assert.equal(calls,1);
});
test('W1 skips and empty model responses persist without becoming family answers',async()=>{
 const {nativeAuthoringContext,preparationBriefForBooking}=await import('../../src/lib/server/native-learning/preparation-brief.ts');
 let calls=0;
 for(const source of ['skipped','model']){
  const {bookingId,student}=source==='skipped'?skipFixture():skipFixture({request:'עזרה לקראת המבחן במשוואות'});
  const run=async request=>{calls++;assert.equal(request.schema.properties.questions.minItems,0);return {questions:[]};};
  const intake=source==='model'?{schoolTopics:'משוואות'}:{};
  const q=await Q.questionnaireForBooking(bookingId,skipAccount.id,intake,{run});
  assert.equal(q.source,source);assert.deepEqual(q.questions,[]);assert.equal(q.failure,null);assert.ok(q.receipt);
  assert.deepEqual(Q.savedQuestionnaire(bookingId,skipAccount.id),q);
  assert.throws(()=>Q.answerQuestionnaire(bookingId,skipAccount.id,{},q.receipt),/no-questions/);
  assert.equal(Q.getBookingDiagnosticEvidence(bookingId,student.id),null);
  assert.ok(nativeAuthoringContext(preparationBriefForBooking({bookingId,studentId:student.id})));
  assert.equal(calls,source==='model'?1:0);
 }
 const stale=skipFixture({reportDaysAgo:40});
 const q=await Q.questionnaireForBooking(stale.bookingId,skipAccount.id,{},{run:async()=>payload()});
 assert.equal(q.source,'model');assert.equal(q.questions.length,1);
});
test('W1 zero model questions fall back when the booking has coverage but no actionable goal',async()=>{
 for(const text of [false,'עזרה לקראת המבחן במשוואות']){
  const {bookingId}=skipFixture({request:text});
  const q=await Q.questionnaireForBooking(bookingId,skipAccount.id,{},{run:async request=>{
   assert.equal(request.schema.properties.questions.minItems,1);
   assert.match(request.prompt,/Ask at least one question/);
   return {questions:[]};
  }});
  assert.equal(q.source,'fallback');
  assert.equal(q.failure,'insufficient-evidence');
  assert.equal(q.questions.length,2);
  assert.deepEqual(Q.savedQuestionnaire(bookingId,skipAccount.id),q);
 }
 const vague=await Q.generateQuestionnaire({bookingRequest:{text:'עזרה לקראת המבחן'}},{run:async()=>({questions:[]})});
 assert.equal(vague.failure,'insufficient-evidence');
 const unsupported=await Q.generateQuestionnaire({bookingRequest:{text:'לתרגל שברים'}},{run:async()=>({questions:[]})});
 assert.equal(unsupported.failure,'insufficient-evidence');
 const intakeOnly=await Q.generateQuestionnaire({goals:'לתרגל משוואות',reports:[{at:day(-2),coverage:[{title:'משוואות',covered:true}]}]},
  {run:async()=>({questions:[]})});
 assert.equal(intakeOnly.failure,'insufficient-evidence');
});
