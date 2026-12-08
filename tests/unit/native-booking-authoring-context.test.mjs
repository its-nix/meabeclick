import '../isolate-lesson-data.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import * as E from '../../src/lib/server/entities.ts';
import {addLessonRequest} from '../../src/lib/server/requests.ts';
import {handle} from '../../src/lib/server/db.ts';
import * as J from '../../src/lib/server/native-learning/jobs.ts';
import {saveLearnerIntake,snapshotIntakeForBooking} from '../../src/lib/server/booking-intake.ts';
import {bindNativePreparation} from '../../src/lib/server/native-learning/context.ts';
import {authorNativeLesson} from '../../src/lib/server/native-learning/authoring.ts';
import {nativeLessonWorker} from '../../src/lib/server/native-learning/worker.ts';
import {nativeReviewSubmission,prepareReviewedNativeLesson} from '../../src/lib/server/native-learning/preparation-review.ts';
import {tutorAlignment} from '../../src/lib/server/native-learning/review-alignment.ts';
import {nativeReviewRules} from '../../src/lib/learning/deck/review-rules.ts';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
// These tests exercise authoring after pickup, independently of the W1 hold.
process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES='0';
const dir=await mkdtemp(join(tmpdir(),'booking-context-regression-'));
const oldBin=process.env.CODEX_BIN,oldHome=process.env.CODEX_HOME;
process.env.CODEX_HOME=join(dir,'inert-codex-home');
const bin=join(dir,'codex-stub.mjs');
await writeFile(join(dir,'fixture.json'),JSON.stringify(visualDeckFixture()));
await writeFile(bin,`#!/usr/bin/env node
import {readFileSync,writeFileSync} from 'node:fs';
const a=process.argv.slice(2);if(a.includes('--version')){process.stdout.write('synthetic-cli');process.exit(0);}
let prompt='';for await(const chunk of process.stdin)prompt+=chunk;
writeFileSync(${JSON.stringify(join(dir,'prompt.txt'))},prompt);
writeFileSync(${JSON.stringify(join(dir,'guidance.txt'))},readFileSync('AGENTS.md'));
writeFileSync(a[a.indexOf('-o')+1],readFileSync(${JSON.stringify(join(dir,'fixture.json'))}));
`,{mode:0o755});
process.env.CODEX_BIN=bin;
after(async()=>{if(oldBin===undefined)delete process.env.CODEX_BIN;else process.env.CODEX_BIN=oldBin;if(oldHome===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=oldHome;await rm(dir,{recursive:true,force:true});});
let serial=0;
function booking({intake=true,tutor=false,request}={}){
 const code='auto-context-'+(++serial),account=E.createAccount({name:'Synthetic',credential:code});
 const student=E.createStudent({code,name:'PRIVATE_SYNTHETIC_NAME',accountId:account.id,credential:code});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'כיתה יא · 3 יחידות',teacherId:null});
 const start=new Date(Date.now()+serial*7200000).toISOString();
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start,end:new Date(Date.parse(start)+5400000).toISOString(),durationMin:90});
 if(request)addLessonRequest({bookingId,studentId:student.id,source:'parent',text:request});
 if(intake){saveLearnerIntake(student.id,{grade:'כיתה יא',bagrutUnits:3,schoolTopics:'התפלגות נורמלית',goals:'להבין את השטח והאחוזים',difficulties:'טרם נבדק',materialLinks:['https://drive.google.com/file/d/PRIVATE_MATERIAL_ID/view']});snapshotIntakeForBooking(bookingId,student.id);}
 J.enqueueNativeLesson({bookingId,studentId:student.id});
 if(tutor)bindNativePreparation({bookingId,studentId:student.id,request:'להבין את השטח והאחוזים',priorKnowledge:'טרם נבדק'});
 return {bookingId,student};
}
function reviewReport(input){return{version:1,status:'pass',model:input.model,provider:'openai',session:'fresh',contentHash:hash(JSON.stringify(input.bundle)),rulesHash:hash(nativeReviewRules()),evidenceHash:hash('synthetic-evidence'),findings:[],checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true])),reviewedImages:input.images.map(i=>i.name)};}
async function focusedPlan(units,key,{planUnits=units,grade='יא',goal=null}={}){
 const P=await import('../../src/lib/server/plans/store.ts'),T=await import('../../src/lib/server/plans/templates.ts');
 const f=booking({intake:false});
 handle().prepare('UPDATE enrollments SET level=? WHERE student_id=?').run(`כיתה ${grade} · ${units} יחידות`,f.student.id);
 if(goal){saveLearnerIntake(f.student.id,{grade:`כיתה ${grade}`,bagrutUnits:units,goals:goal});snapshotIntakeForBooking(f.bookingId,f.student.id);}
 const enrollmentId=Number(handle().prepare('SELECT enrollment_id FROM bookings_v2 WHERE id=?').get(f.bookingId).enrollment_id);
 const plan=P.createPlan({studentId:f.student.id,enrollmentId,template:T.templateById(`math-${planUnits}u`),goal:goal??'תרגול'});
 const target=P.planData(plan).nodes.find(n=>n.key===key);P.addStatusEvent(plan,target.id,'needs_review');
 if(!goal)handle().prepare('UPDATE plans SET goal=? WHERE id=?').run(target.title,plan);
 return {...f,plan,target,P};
}
test('P1 C: verified intake rescues an unsupported booking request through authoring and fresh review',async()=>{
 const request='הבן שלי מתקשה במשוואות ממעלה ראשונה ורוצה להתכונן למבחן';
 const f=booking({request});let reviewed=0,published=0;
 const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'fixture'}),access:()=>({assertCurrent(){}}),activityBaseUrl:()=> 'https://example.test/activities',
  generate:job=>prepareReviewedNativeLesson(job,{render:async()=>[{name:'synthetic.png',path:'/unused',sha256:hash('synthetic')}],review:async input=>{reviewed++;assert.doesNotMatch(JSON.stringify(input.context),/PRIVATE_|familyReported|difficulties/);return reviewReport(input);}}),
  publish:async()=>{published++;return{version:1};},register:async()=>{}});
 worker.queue();await worker.settled();
 const done=J.getNativeLessonJob(f.bookingId);
 assert.equal(done.state,'review',JSON.stringify({state:done.state,reason:done.reason,error:done.errorCode}));
 assert.equal(reviewed,1);assert.equal(published,1);assert.equal(done.snapshot.brief.readiness,'unknown');
 assert.equal(done.snapshot.brief.request,undefined);assert.equal(done.snapshot.brief.priorKnowledge,undefined);
 assert.equal(done.snapshot.brief.bookingRequest.text,request);
 const alignment=tutorAlignment(done.snapshot.brief);
 assert.equal(alignment.goal.status,'verified');
 assert.equal(alignment.goalSource,'family-intake');
 const prompt=await readFile(join(dir,'prompt.txt'),'utf8');
 const {context}=JSON.parse(prompt.match(/<<<DATA-[^\n]+\n([^\n]+)\n<<<END_DATA-/)[1]);
 assert.equal(context.request,'להבין את השטח והאחוזים');
 assert.match(prompt,/diagnostic-scaffolded/);assert.match(prompt,/family-intake/);assert.match(prompt,/טרם נבדק/);
 assert.doesNotMatch(prompt,/PRIVATE_SYNTHETIC_NAME|PRIVATE_MATERIAL_ID|studentId|materialLinks/);
 assert.equal(done.bundle.studentDelivery,'blocked-owner-review-required');
});

test('P2 C/G/F: every rich evidence field changes the actual CLI prompt and authoring hash',async()=>{
 const f=booking({tutor:true}),job=J.claimNativeLessonJob({bookingId:f.bookingId});
 const baseline=structuredClone(job.snapshot.brief);
 Object.assign(baseline,{
  bookingRequest:{text:'אחוזים',from:'parent',at:'2026-11-01',scope:'booking',source:'family-request'},
  planGoal:{goal:'אחוזים',examDate:'2027-01-01',focus:'שטחים',source:'plan'},profileGoals:{text:'תרגול',source:'tutor'},
  recommendations:[{skillId:101,skill:'אחוזים',status:'started',source:'plan'}],
  prerequisiteBlockers:[{skillId:101,skill:'אחוזים',skillStatus:'started',requiresId:100,requires:'שברים',requiresStatus:'not_checked',kind:'unassessed',source:'plan'}],
  reports:[{bookingId:55,lessonAt:'2026-11-01',coverage:[{title:'שטחים',covered:false}],skills:[{skill:'אחוזים',status:'guided',needsPractice:true}],source:'report'}],
  homework:[{skillId:101,skill:'אחוזים',task:'תרגיל',grade:null,submitted:true,at:'2026-11-01',source:'homework'}],
  questionnaire:{source:'family-diagnostic',context:{grade:'כיתה יא',bagrutUnits:3,schoolTopics:'אחוזים',goals:'אחוזים',difficulties:null,upcomingExamDate:null,upcomingExamNote:null},evidenceHash:'a'.repeat(64),questionnaire:{version:1,source:'model',model:'fixture',failure:null,questions:[{id:'q1',text:'איך פתרתם?',skillId:null}]},answers:{q1:'לא בטוחים'}},
  observations:[{kind:'report',topic:'אחוזים',status:'guided',at:'2026-11-01'}],previousAssignedSourceIds:['previous-source'],
  planTemplateId:'math-3u',targetSkillKeys:['stats.normal.curve'],
  practice:[{topic:'אחוזים',gameId:'quiz',roundId:'round',outcome:'assisted',attempts:2,at:'2026-11-01',source:'game'}]
 });
 async function generate(brief){
  const snapshot={...job.snapshot,brief};
  handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot),job.id);
  const result=await authorNativeLesson(J.getNativeLessonJob(f.bookingId));
  const prompt=await readFile(join(dir,'prompt.txt'),'utf8');
  const data=JSON.parse(prompt.match(/<<<DATA-[^\n]+\n([^\n]+)\n<<<END_DATA-/)[1]);
  assert.equal(result.contextHash,hash(JSON.stringify(data.context)),'receipt binds actual serialized context');
  return {result,prompt,context:data.context};
 }
 const initial=await generate(baseline);
 const mutations=[
  ['planTemplateId','math-4u'],['targetSkillKeys.0','stats.normal.standardize'],['excludedCurriculumRefs',['math-3u:stats.descriptive.mean']],
  ['observations.0.topic','ממוצע'],['observations.0.status','independent'],['previousAssignedSourceIds.0','another-source'],
  ['bookingRequest.text','שטחים'],['planGoal.goal','שברים'],['planGoal.examDate','2027-02-01'],['planGoal.focus','ממוצע'],['profileGoals.text','חזרה'],
  ['familyReported.grade','כיתה יב'],['familyReported.bagrutUnits',4],['familyReported.schoolTopics','שברים'],['familyReported.goals','ממוצע'],['familyReported.difficulties','אחוזים'],['familyReported.upcomingExamDate','2027-03-01'],['familyReported.upcomingExamNote','מבחן באחוזים'],
  ['recommendations.0.skillId',102],['recommendations.0.skill','ממוצע'],['recommendations.0.status','needs_review'],
  ['prerequisiteBlockers.0.requiresId',99],['prerequisiteBlockers.0.requires','חילוק'],['prerequisiteBlockers.0.kind','confirmed-gap'],['prerequisiteBlockers.0.requiresStatus','needs_review'],
  ['reports.0.coverage.0.covered',true],['reports.0.coverage.0.title','שברים'],['reports.0.skills.0.status','independent'],['reports.0.skills.0.needsPractice',false],
  ['homework.0.grade','redo'],['homework.0.task','תרגיל נוסף'],['homework.0.submitted',false],
  ['questionnaire.context.goals','ממוצע'],['questionnaire.context.difficulties','אחוזים'],['questionnaire.answers.q1','בעזרת דוגמה'],['questionnaire.questionnaire.questions.0.text','מה עשיתם לבד?'],['questionnaire.questionnaire.questions.0.skillId',101],['questionnaire.questionnaire.source','fallback'],['questionnaire.questionnaire.model',null],['questionnaire.evidenceHash','b'.repeat(64)],['questionnaire.questionnaire.failure','engine-quota'],
  ['practice.0.outcome','independent'],['practice.0.attempts',3]
 ];
 for(const [path,value] of mutations){
  const changed=structuredClone(baseline),parts=path.split('.');let target=changed;for(const key of parts.slice(0,-1))target=target[key];target[parts.at(-1)]=value;
  const beforeReview=nativeReviewSubmission({...job.snapshot,brief:baseline},initial.result);
  const afterReview=nativeReviewSubmission({...job.snapshot,brief:changed},initial.result);
  assert.notEqual(afterReview.contextHash,beforeReview.contextHash,path+' omitted from local review binding');
  const next=await generate(changed);
  assert.notEqual(next.result.contextHash,initial.result.contextHash,path+' omitted from context hash');
  assert.notEqual(next.prompt,initial.prompt,path+' omitted from prompt');
  const evidence=path.startsWith('practice')?next.context.history.find(h=>h.kind==='practice'):path.startsWith('observations')?next.context.history[0]:path.startsWith('previousAssigned')?{sourceId:next.context.history.find(h=>h.kind==='previous-assignment-source').sourceId}:next.context.preparationEvidence;
  const evidencePath=/^(practice|observations)/.test(path)?parts.slice(2):path.startsWith('previousAssigned')?['sourceId']:parts;let actual=evidence;for(const key of evidencePath)actual=actual[key];assert.deepEqual(actual,value,path);
 }
 const timestampOnly=structuredClone(baseline);timestampOnly.bookingRequest.at='2099-01-01';timestampOnly.homework[0].at='2099-01-01';timestampOnly.practice[0].at='2099-01-01';timestampOnly.observations[0].at='2099-01-01';timestampOnly.assembledAt='2099-01-01';timestampOnly.familyReported.updatedAt='2099-01-01';
 assert.equal(nativeReviewSubmission({...job.snapshot,brief:timestampOnly},initial.result).contextHash,nativeReviewSubmission({...job.snapshot,brief:baseline},initial.result).contextHash);
 const same=await generate(timestampOnly);assert.equal(same.result.contextHash,initial.result.contextHash,'refresh timestamps alone are not instructional changes');
 assert.doesNotMatch(initial.prompt,/PRIVATE_MATERIAL_ID|studentId|materialLinks/);
 assert.equal(initial.context.preparationEvidence.prerequisiteBlockers[0].kind,'unassessed');
 assert.equal(initial.context.preparationEvidence.homework[0].grade,null);
});

test('an unsupported family goal pauses after claim refresh without starting generation',async()=>{
 const f=booking({intake:false});
 saveLearnerIntake(f.student.id,{goals:'להצליח במבחן על משוואות ממעלה ראשונה'});
 snapshotIntakeForBooking(f.bookingId,f.student.id);
 let calls=0;
 const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'fixture'}),
  generate:async()=>{calls++;throw Error('must not author');}});
 worker.queue();await worker.settled();
 const job=J.getNativeLessonJob(f.bookingId);
 assert.equal(job.state,'needs-preparation');
 assert.equal(job.reason,'missing_brief');
 assert.equal(job.errorCode,null);
 assert.equal(calls,0);
});

test('only missing booking essentials or a missing teaching goal prevents automatic authoring',async()=>{
 const {nativeAuthoringContext}=await import('../../src/lib/server/native-learning/preparation-brief.ts');
 const f=booking(),brief=J.getNativeLessonJob(f.bookingId).snapshot.brief;
 assert.equal(nativeAuthoringContext(brief).mode,'diagnostic-scaffolded');
 for(const key of ['subject','level','durationMin'])assert.equal(nativeAuthoringContext({...brief,[key]:null}),null,key);
 assert.equal(nativeAuthoringContext({...brief,familyReported:null}),null,'a subject and level alone do not supply a topic');
 const tutor=booking({tutor:true}),confirmed=J.getNativeLessonJob(tutor.bookingId).snapshot.brief;
 assert.equal(nativeAuthoringContext(confirmed).requestSource,'tutor');
 assert.equal(nativeAuthoringContext({...confirmed,priorKnowledge:''}),null,'a partial tutor override does not erase the missing field');
 E.cancelBooking(f.bookingId);E.cancelBooking(tutor.bookingId);
});

test('F1 selected stable target, prerequisite diagnostics, restrictions and official question reach actual prompt/hash',async()=>{
 const P=await import('../../src/lib/server/plans/store.ts');
 const T=await import('../../src/lib/server/plans/templates.ts');
 const {officialQuestion}=await import('../../src/lib/server/lesson/official-questions.ts');
 const f=booking({intake:false});
 handle().prepare("UPDATE enrollments SET level='כיתה יב · 3 יחידות' WHERE student_id=?").run(f.student.id);
 saveLearnerIntake(f.student.id,{grade:'כיתה יב',bagrutUnits:3,schoolTopics:'התפלגות נורמלית',goals:'התפלגות נורמלית'});
 snapshotIntakeForBooking(f.bookingId,f.student.id);
 const plan=P.createPlan({studentId:f.student.id,enrollmentId:Number(handle().prepare('SELECT enrollment_id FROM bookings_v2 WHERE id=?').get(f.bookingId).enrollment_id),template:T.templateById('math-3u'),goal:'התפלגות נורמלית'});
 const target=P.planData(plan).nodes.find(n=>n.key==='stats.normal.curve');
 P.addStatusEvent(plan,target.id,'needs_review');
 const job=J.claimNativeLessonJob({bookingId:f.bookingId});
 const q=officialQuestion('moe-2025a-35372-3'),bundle=visualDeckFixture();
 bundle.slides[2].blocks.push({type:'source',sourceId:q.id,text:'מקור',model:null,reveal:0});
 bundle.sourceSolutions=Object.entries(q.answers).map(([part,answer])=>({questionId:q.id,part,answer,slideId:'slide-3'}));
 await writeFile(join(dir,'fixture.json'),JSON.stringify(bundle));
 try{
  const authored=await authorNativeLesson(job),prompt=await readFile(join(dir,'prompt.txt'),'utf8');
  const data=JSON.parse(prompt.match(/<<<DATA-[^\n]+\n([^\n]+)\n<<<END_DATA-/)[1]);
  assert.deepEqual(data.sources.map(s=>s.id),[q.id]);
  assert.deepEqual(data.context.preparationEvidence.curriculum.flatMap(c=>c.skills.map(s=>s.ref)),['math-3u:stats.normal.curve']);
  const selected=data.context.preparationEvidence.curriculum[0];
  assert.equal(selected.skills[0].examScope,'not-flagged');assert.ok(selected.skills[0].citations.some(c=>c.id==='S7'));
  assert.ok(data.context.preparationEvidence.prerequisiteDiagnostics.length);
  assert.ok(data.context.preparationEvidence.prerequisiteDiagnostics.every(d=>['confirmed-gap','unassessed','in-progress'].includes(d.kind)&&d.source==='curriculum-prerequisite'));
  assert.deepEqual(authored.sources,[{id:q.id,sha256:q.documentSha256}]);
  assert.equal(authored.contextHash,hash(JSON.stringify(data.context)));
  assert.doesNotMatch(JSON.stringify(data.context),/math-5u|calc\.exp|שאלון 35472/);
 }finally{await writeFile(join(dir,'fixture.json'),JSON.stringify(visualDeckFixture()));}
 J.finishNativeLessonJob({bookingId:f.bookingId,attempt:job.attempts,state:'review'});
});

test('closure 3: independent reviewer receives structured curriculum and scoped evidence, without private prose',async()=>{
 const f=await focusedPlan(4,'geo.circle.tangent');const job=J.claimNativeLessonJob({bookingId:f.bookingId});
 const brief=job.snapshot.brief;
 brief.homework=[{skillId:f.target.id,skill:f.target.title,task:'PRIVATE_TASK https://private.example',grade:'redo',submitted:true,at:'2026-01-01',source:'homework'}];
 brief.reports=[{bookingId:999,lessonAt:'2026-01-01',coverage:[{title:f.target.title,covered:false}],skills:[],source:'report'}];
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify({...job.snapshot,brief}),job.id);
 brief.practice=[{topic:f.target.title,gameId:'PRIVATE_GAME',roundId:'PRIVATE_ROUND',outcome:'incorrect',attempts:2,at:'2026-01-01',source:'game'}];
 let seen=0;
 const deps={render:async()=>[{name:'fixture.png',path:'/unused',sha256:hash('synthetic')}],review:async input=>{
  const e=input.context.evidence;
  assert.equal(e.track,'math-4u');assert.ok(e.curriculum.some(c=>c.skills.some(s=>s.ref==='math-4u:geo.circle.tangent')));
  assert.ok(e.curriculum.flatMap(c=>c.restrictions).some(r=>r.questionnaire==='35471'));
  assert.ok(e.prerequisiteDiagnostics.length);assert.equal(e.homework[0].grade,seen===0?'redo':'ok');assert.equal(e.reports[0].coverage[0].covered,false);
  assert.equal(e.practice[0].outcome,'incorrect');assert.equal(e.practice[0].mastery,'not-inferred');
  assert.doesNotMatch(JSON.stringify(input.context),/PRIVATE_|private.example|bookingId|skillId|studentId/);
  seen++;return {...reviewReport(input),status:'blocked'};
 }};
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify({...job.snapshot,brief}),job.id);
 await assert.rejects(prepareReviewedNativeLesson(job,deps),/native_review_blocked/);
 const prior=J.getNativeLessonJob(f.bookingId).snapshot.validationBinding.contextHash;
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.homework[0].grade','ok') WHERE id=?").run(job.id);
 await assert.rejects(prepareReviewedNativeLesson(job,deps),/native_review_blocked/);
 assert.notEqual(J.getNativeLessonJob(f.bookingId).snapshot.validationBinding.contextHash,prior);
 assert.equal(seen,2);J.finishNativeLessonJob({bookingId:f.bookingId,attempt:job.attempts,state:'review'});
});
test('closure 4: grade/track scoped annual restriction survives absent family exam code',async()=>{
 const f=await focusedPlan(4,'geo.circle.tangent');const brief=J.claimNativeLessonJob({bookingId:f.bookingId}).snapshot.brief;
 const c=brief.curriculum.find(c=>c.templateId==='math-4u');assert.ok(c);assert.ok(c.restrictions.some(r=>r.questionnaire==='35471'&&r.skillKey==='geo.circle.tangent'));assert.equal(c.restrictionCoverage,'partial');
 E.cancelBooking(f.bookingId);
});
test('fresh unsupported alignment stops before engine discovery or paid authoring; cached provenance is untouched',async()=>{
 const f=booking(),job=J.claimNativeLessonJob({bookingId:f.bookingId}),snapshot=structuredClone(job.snapshot);
 snapshot.brief.familyReported.goals='להצליח במבחן של PRIVATE_FAMILY_NOTE';
 snapshot.brief.familyReported.schoolTopics=null;
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot),job.id);
 let calls=0;const generate=async()=>{calls++;return visualDeckFixture();},info=()=>{calls++;return{model:'synthetic',cliVersion:'synthetic'};};
 await assert.rejects(authorNativeLesson(job,generate,info),/native_brief_required/);assert.equal(calls,0);
 const retained={bundle:visualDeckFixture(),version:'historic-version',contextHash:'historic-context',rulesHash:'historic-rules',authoringFingerprint:'historic-fingerprint'};
 snapshot.authored=retained;handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot),job.id);
 assert.deepEqual(await authorNativeLesson(job,generate,info),retained);assert.equal(calls,0);
 assert.deepEqual(J.getNativeLessonJob(f.bookingId).snapshot.authored,retained);
});


test('closure 1: answer-only quota fallback supplies family diagnostic topic with unknown readiness',async()=>{
 const Q=await import('../../src/lib/server/booking-questionnaire.ts');
 const f=booking({intake:false}),account=Number(handle().prepare('SELECT account_id FROM students_v2 WHERE id=?').get(f.student.id).account_id);
 const form=await Q.questionnaireForBooking(f.bookingId,account,{}, {run:async()=>{throw {kind:'engine-quota'};}});
 Q.answerQuestionnaire(f.bookingId,account,{q1:'משוואות לינאריות',q2:'לא בטוחים'},form.receipt);
 const job=J.claimNativeLessonJob({bookingId:f.bookingId});
 const result=await authorNativeLesson(job);const prompt=await readFile(join(dir,'prompt.txt'),'utf8');
 assert.match(prompt,/משוואות לינאריות/);assert.match(prompt,/family-diagnostic/);assert.equal(job.snapshot.brief.readiness,'unknown');assert.equal(job.snapshot.brief.request,undefined);assert.ok(result.contextHash);
 J.finishNativeLessonJob({bookingId:f.bookingId,attempt:job.attempts,state:'review'});
});

test('closure 6: retained five-unit plan cannot override selected four-unit booking track',async()=>{
 const f=await focusedPlan(4,'calc.extrema.polynomial',{planUnits:5});const brief=J.claimNativeLessonJob({bookingId:f.bookingId}).snapshot.brief;
 assert.equal(brief.curriculum.some(c=>c.templateId==='math-5u'),false);assert.equal(brief.officialSourceIds.length,0);E.cancelBooking(f.bookingId);
});

test('visibility aliases: whole-clause standard-deviation goals pause before authoring after persisted answers',async()=>{
 const Q=await import('../../src/lib/server/booking-questionnaire.ts');
 for(const goal of ['להבין סטיית תקן','standard deviation']){
  const f=await focusedPlan(3,'stats.descriptive.sd',{grade:'יב',goal});f.P.setVisibility(f.plan,f.target.id,'hidden');
  const account=Number(handle().prepare('SELECT account_id FROM students_v2 WHERE id=?').get(f.student.id).account_id);
  const form=await Q.questionnaireForBooking(f.bookingId,account,{}, {run:async()=>({questions:[{id:'q1',text:'מה תרצו לברר בשיעור?',skillId:null,skillRef:null}]})});
  Q.answerQuestionnaire(f.bookingId,account,{q1:'לא בטוחים'},form.receipt);
  const count=handle().prepare('SELECT count(*) n FROM plan_events WHERE plan_id=?').get(f.plan).n;
  const job=J.claimNativeLessonJob({bookingId:f.bookingId});let generated=false;
  await assert.rejects(authorNativeLesson(job,async()=>{generated=true;return visualDeckFixture();}),/native_brief_required/);
  assert.equal(generated,false);assert.equal(handle().prepare('SELECT count(*) n FROM plan_events WHERE plan_id=?').get(f.plan).n,count);
  J.finishNativeLessonJob({bookingId:f.bookingId,attempt:job.attempts,state:'review'});
 }
});


test('creator cannot persist an instructional context changed during its awaited generation',async()=>{
 const f=booking(),job=J.claimNativeLessonJob({bookingId:f.bookingId});
 await assert.rejects(authorNativeLesson(job,async()=>{
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.familyReported.difficulties','PRIVATE_CHANGED_REQUIREMENT') WHERE id=?").run(job.id);
  return visualDeckFixture();
 },()=>({model:'fixture',cliVersion:'fixture'})),/paused/);
 assert.equal(J.getNativeLessonJob(f.bookingId).snapshot.authored,undefined);
});

test('unresolved selected official sources stop before engine discovery and generation',async()=>{
 const f=booking(),job=J.claimNativeLessonJob({bookingId:f.bookingId});
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.officialSourceIds',json(?)) WHERE id=?").run(JSON.stringify(['missing-official-source']),job.id);
 let calls=0;
 await assert.rejects(authorNativeLesson(job,async()=>{calls++;return visualDeckFixture();},()=>{calls++;return{model:'fixture',cliVersion:'fixture'};}),/native_authoring_invalid/);
 assert.equal(calls,0);
});

test('worker fences inherited tutor and booking identity across generate/publish/register awaits and access checks',async()=>{
 handle().prepare("UPDATE native_lesson_jobs SET state='cancelled' WHERE state<>'review'").run();
 for(const stage of ['generate','publish','register','access']){
  const f=booking(),teacher=E.createTeacher({name:'Synthetic replacement '+stage});let published=0,registered=0,changed=false;
  handle().prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(f.bookingId);
  const mutate=()=>{if(changed)return;changed=true;
   if(stage==='publish')handle().prepare("UPDATE bookings_v2 SET start='2099-01-01' WHERE id=?").run(f.bookingId);
   else handle().prepare('UPDATE enrollments SET teacher_id=? WHERE student_id=?').run(teacher.id,f.student.id);
  };
  const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'fixture'}),access:()=>({assertCurrent(){if(stage==='access')mutate();}}),activityBaseUrl:()=> 'https://example.test',
   generate:async()=>{if(stage==='generate')mutate();return {bundle:visualDeckFixture(),version:hash('fixture')};},
   publish:async()=>{published++;if(stage==='publish')mutate();return {version:1};},
   register:async()=>{registered++;if(stage==='register')mutate();}});
  worker.queue();await worker.settled();
  const done=J.getNativeLessonJob(f.bookingId);assert.notEqual(done.state,'review',stage);assert.equal(handle().prepare('SELECT approved_at FROM native_lesson_jobs WHERE id=?').get(done.id).approved_at,null);
  assert.equal(published,['access','generate'].includes(stage)?0:1,stage);assert.equal(registered,stage==='register'?1:0,stage);
  E.cancelBooking(f.bookingId);
 }
});

test('approved scoped division guidance compiles into the actual creator folder with exact governed receipts',async t=>{
 const F=await import('../../src/lib/server/learning-feedback/store.ts');
 const{approveReplayedRule}=await import('../rule-replay-fixture.mjs');
 const {teachingGuidanceHash}=await import('../../src/lib/server/native-learning/run-folder.ts');
 const {visualAuthoringRules}=await import('../../src/lib/learning/deck/rules.ts');
 const {feedbackPolicyHash}=await import('../../src/lib/server/learning-feedback/rules.ts');
 const fileId='synthetic-division-policy';
 F.registerFeedbackArtifact({fileId,title:'Synthetic',mimeType:'application/vnd.google-apps.presentation',kind:'slides',sourceVersion:'fixture'});
 F.ingestFeedbackComments(fileId,[{id:'fixture',content:'Show division scaffolding.'}]);
 const queued=F.queueFeedbackReview(fileId,'revision',hash('fixture')),claimed=F.claimFeedbackReview({id:queued.id});
 F.completeFeedbackReview({id:claimed.id,attempt:claimed.attempts,proposal:{patches:[],summary:'Division bridge',policySuggestion:'SYNTHETIC_DIVISION_BRIDGE: show a worked division step.',level:4,scopeKey:'math',target:'generator',artifactType:'slides'},validation:{status:'pass'}});
 const applying=F.beginFeedbackApply({id:claimed.id,sourceRevision:'revision',contentHash:hash('fixture')});
 F.finishFeedbackApply({id:applying.id,attempt:applying.attempts,result:{verified:true}});
 // Real approval/replay remains outside this synthetic fixture; the approval gate must still refuse it.
 process.env.LEARNING_RULE_REPLAY_ENABLED='1';
 try{assert.throws(()=>F.approveFeedbackPolicy(claimed.id),/feedback_policy_replay_required/);}finally{delete process.env.LEARNING_RULE_REPLAY_ENABLED;}
 approveReplayedRule(claimed.id);t.after(()=>F.revokeFeedbackPolicy(claimed.id));
 const f=booking({intake:false});saveLearnerIntake(f.student.id,{grade:'כיתה ח',goals:'משוואות לינאריות',difficulties:'חילוק שני האגפים'});snapshotIntakeForBooking(f.bookingId,f.student.id);
 const job=J.claimNativeLessonJob({bookingId:f.bookingId});
 const authored=await authorNativeLesson(job),prompt=await readFile(join(dir,'prompt.txt'),'utf8'),data=JSON.parse(prompt.match(/<<<DATA-[^\n]+\n([^\n]+)\n<<<END_DATA-/)[1]);
 const policy=J.getNativeLessonJob(f.bookingId).snapshot.authoringPolicy;
 assert.equal(data.context.preparation.readiness,'unknown');assert.equal(data.context.preparationEvidence.familyReported.difficulties,'חילוק שני האגפים');
 assert.match(await readFile(join(dir,'guidance.txt'),'utf8'),/SYNTHETIC_DIVISION_BRIDGE/);
 assert.doesNotMatch(prompt,/SYNTHETIC_DIVISION_BRIDGE/);
 assert.equal(authored.runFolderHash,teachingGuidanceHash(policy.context,policy.rules));
 assert.deepEqual(authored.feedbackPolicyIds,policy.rules.map(r=>r.id));
 assert.equal(authored.feedbackPolicyHash,feedbackPolicyHash(policy.rules));
 assert.equal(authored.rulesHash,hash(JSON.stringify({base:visualAuthoringRules(data.context),acceptedFeedback:feedbackPolicyHash(policy.rules)})));
 assert.equal(authored.contextHash,hash(JSON.stringify(data.context)));
 assert.equal(handle().prepare('SELECT approved_at FROM native_lesson_jobs WHERE booking_id=?').get(f.bookingId).approved_at,null);
});


test('instructional changes during publication or registration invalidate the accepted review',async()=>{
 handle().prepare("UPDATE native_lesson_jobs SET state='cancelled' WHERE state<>'review'").run();
 for(const stage of ['generate','publish','register','timestamp']){
  const f=booking();let registered=0,published=0;
  const mutate=()=>handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.familyReported.goals','PRIVATE_CHANGED_REQUIREMENT') WHERE booking_id=?").run(f.bookingId);
  const worker=nativeLessonWorker({enabled:()=>true,workspace:()=>({archiveId:'fixture'}),access:()=>({assertCurrent(){}}),activityBaseUrl:()=> 'https://example.test',
   generate:async job=>{const candidate=await prepareReviewedNativeLesson(job,{render:async()=>[{name:'synthetic.png',path:'/unused',sha256:hash('synthetic')}],review:async input=>reviewReport(input)});if(stage==='generate')mutate();return candidate;},
   publish:async()=>{published++;if(stage==='publish')mutate();if(stage==='timestamp')handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.assembledAt','2099-01-01') WHERE booking_id=?").run(f.bookingId);return{version:1};},
   register:async()=>{registered++;if(stage==='register')mutate();}});
  worker.queue();await worker.settled();const done=J.getNativeLessonJob(f.bookingId);
  if(stage==='timestamp'){assert.equal(done.state,'review');assert.equal(registered,1);}else{assert.notEqual(done.state,'review',stage);assert.equal(registered,stage==='register'?1:0,stage);}
  if(stage==='generate')assert.equal(published,0);
  if(stage==='publish')assert.equal(done.bundle,null,'stale publication must not be cached');
  E.cancelBooking(f.bookingId);
 }
});

test('tutor reassignment during rendering stops before the reviewer call',async()=>{
 const f=booking(),teacher=E.createTeacher({name:'Synthetic render reassignment'});
 handle().prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(f.bookingId);
 const job=J.claimNativeLessonJob({bookingId:f.bookingId});let reviewed=0;
 await assert.rejects(prepareReviewedNativeLesson(job,{render:async()=>{
  handle().prepare('UPDATE enrollments SET teacher_id=? WHERE student_id=?').run(teacher.id,f.student.id);
  return[{name:'synthetic.png',path:'/unused',sha256:hash('synthetic')}];
 },review:async input=>{reviewed++;return reviewReport(input);}}),/paused/);
 assert.equal(reviewed,0);assert.equal(J.getNativeLessonJob(f.bookingId).snapshot.validation,undefined);
 E.cancelBooking(f.bookingId);
});
