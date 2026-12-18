import assert from 'node:assert/strict';
import {test} from 'node:test';
import {D, FOLDER, G, H, J, Store, confirmedCoverage, fileConfirmed, handle, lesson, sha, visible} from './lesson-delivery-fixture.mjs';
import * as P from '../../src/lib/server/native-learning/coverage-practice.ts';
import * as V from '../../src/lib/server/native-learning/game-versions.ts';
import {nativeReviewRules} from '../../src/lib/learning/deck/review-rules.ts';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';

function fileNative(f, covered, expectedFiling=0) {
 return Store.fileReport({bookingId:f.bookingId,note:null,entries:[],expectedFiling,...confirmedCoverage(f.bookingId, covered)});
}
test('L1: corrected coverage invalidates a queued report approval before any release',async()=>{
 const f=lesson();
 const reportId=await fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 await fileNative(f,[],Store.lastReportFiling(reportId));
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(out.status,'failed');
 assert.match(out.lastError,/practice_coverage|lesson_unavailable|report_approval_changed/);
 assert.deepEqual(visible(f),{games:0,homework:0});
});

test('L1: free-text coverage cannot assert a mapping to native objective identities',()=>{
 const f=lesson();
 const reportId=Store.fileReport({bookingId:f.bookingId,note:null,entries:[],expectedFiling:0,
  coverage:{source:'manual',topics:[{title:'area',covered:true,comment:null}]}});
 assert.throws(()=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`]}),/practice_coverage_required/);
 assert.equal(D.lessonDelivery(f.bookingId),null);
 const empty=D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[]});
 assert.equal(empty.materials.length,0,'the report still saves without releasing unmapped content');
});
test('L1: restoring old coverage cannot revive an earlier report authorization',async()=>{
 const f=lesson();
 const reportId=await fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const out=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:async()=>({workspace:'fixture-'+f.bookingId,sheet:f.sheet,sync:async()=>{throw Error('lost acknowledgement');}})});
 assert.equal(out.status,'failed');
 assert.ok(handle().prepare('SELECT count(*) n FROM report_material_authorizations WHERE booking_id=?').get(f.bookingId).n);
 await fileNative(f,[],Store.lastReportFiling(reportId));
 await fileNative(f,['area'],Store.lastReportFiling(reportId));
 await f.sync();
 assert.deepEqual(visible(f),{games:0,homework:0},'only a fresh delivery confirmation may authorize the restored coverage version');
});


function nativePracticeDouble(f,proof){
 const events=[];
 const originalRead=f.drive.read,gameFiles=new Map();
 f.drive.read=async id=>gameFiles.get(id)??originalRead(id);
 const review=async({bundle,model,images,context})=>{
  events.push(context.stage??'generated-review');
  return {version:1,status:'pass',model,provider:'openai',session:'fresh',contentHash:sha(JSON.stringify(bundle)),rulesHash:sha(nativeReviewRules()),
   evidenceHash:sha(JSON.stringify({images:images.map(({name,sha256})=>({name,sha256})),context:{feedback:[],context}})),findings:[],reviewedImages:images.map(i=>i.name),checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true]))};
 };
 return {events,review,readDoc:async()=>({...proof}),
  nativeSnapshot:async()=>({fileId:proof.docId,mimeType:'application/vnd.google-apps.document',revision:proof.revision,contentHash:proof.contentHash,targets:[{id:'doc:body:0',kind:'doc',text:'Synthetic relevant question',editable:true}]}),
  nativeEvidence:async()=>[{name:'actual-doc-page',path:'/tmp/synthetic-native-doc.png',sha256:sha('native PDF fixture')}],
  generate:async({context})=>{events.push('generate');assert.deepEqual(context.history[0].taughtObjectives,[]);assert.deepEqual(context.history[0].diagnosticObjectives.map(o=>o.id),['area']);const b=visualDeckFixture();for(const t of [...b.homework,...b.games.flatMap(g=>g.rounds)]){t.support='guided';t.prompt='סמנו בעזרת הרמז את המרכז בגרף. '+t.prompt;}return b;},
  render:async()=>[{name:'practice.png',path:'/tmp/synthetic-practice.png',sha256:sha('image')}],
  publish:async bundle=>{
   events.push('publish');
   const text=G.gamesFileText(G.exportGamesFile(bundle,`booking-${f.bookingId}`)),id=`diagnosticGames${f.bookingId}-${gameFiles.size}`;
   gameFiles.set(id,{revisionId:'diagnostic-1',text});
   return {receipt:{...f.receipt,homework:{...f.receipt.homework,id:proof.docId,url:`https://docs.google.com/document/d/${proof.docId}/edit`}},
    games:{id,url:`https://drive.google.com/file/d/${id}/view`,sha256:sha(text)}};
  },
 };
}
test('L1: Doc edited after exact report approval is not shared; renewed exact approval preserves the Doc',async()=>{
 const f=lesson();const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`]});
 f.hw.approval={...f.hw.approval,revision:'doc-rev-2',contentHash:sha('tutor edited document')};
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(visible(f).homework,0);assert.equal(f.hw.created,0);
 assert.match(out.lastError,/homework_content_changed/);

 fileNative(f,['area'],Store.lastReportFiling(reportId));
 const {recordDeliveryIntent}=await import('../../src/lib/server/native-learning/delivery.ts');
 recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`],homeworkApproval:f.hw.approval});
 const practice=nativePracticeDouble(f,f.hw.approval);
 const held=await D.deliverLesson(f.bookingId,{context:f.context,practice});assert.equal(held.lastError,'practice_review_required');
 assert.equal(visible(f).homework,0);assert.equal(f.hw.created,0);
 const candidate=P.coveragePractice(held.releaseId).candidate;
 assert.equal(candidate.homeworkApproval.docId,f.receipt.homework.id);
 assert.equal(candidate.docReviews.at(-1).review.status,'pass');
 assert.equal(await P.approveCoveragePractice(held.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,held.releaseId),practice.readDoc,f.hw.approval.token,practice),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
 assert.deepEqual(practice.events,['generated-review','coverage-practice-native-homework']);
 assert.equal(visible(f).homework,1);
 assert.equal(J.getNativeLessonJob(f.bookingId).bundle.homework.id,f.receipt.homework.id);
});

test('L1: partial A/B coverage reuses A, generates missing A rounds, reviews then exact-approves a private replacement',async()=>{
 const f=lesson('-partial',{editBundle:bundle=>{
  bundle.objectives.push({id:'B',title:'Untaught B'});
  bundle.homework[1].objectiveId='B';bundle.games[0].rounds[0].objectiveId='B';
 }});
 const reportId=fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const original=J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle;
 const events=[];let published;let lostAcknowledgement=true;
 const proof={docId:'replacementDocAAA',revision:'replacement-1',contentHash:sha('A only'),token:sha('replacement token')};
 const practice={
  generate:async({context})=>{events.push('generate');assert.deepEqual(context.history[0].objectives.map(o=>o.id),['area']);return visualDeckFixture();},
  render:async bundle=>{events.push('render');assert.ok([...bundle.homework,...bundle.games.flatMap(g=>g.rounds)].every(t=>t.objectiveId==='area'));return [{name:'practice.png',path:'/tmp/synthetic-practice.png',sha256:sha('image')}];},
  review:async({bundle,model,images,context})=>{if(context.stage!=='coverage-practice-native-homework')events.push('independent-review');return {version:1,status:'pass',contentHash:sha(JSON.stringify(bundle)),model,provider:'openai',session:'fresh',rulesHash:sha(nativeReviewRules()),evidenceHash:sha(JSON.stringify({images:images.map(({name,sha256})=>({name,sha256})),context:{feedback:[],context}})),findings:[],reviewedImages:images.map(i=>i.name),checks:Object.fromEntries(['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'].map(k=>[k,true]))};},
  publish:async bundle=>{events.push('private-candidate');if(lostAcknowledgement){lostAcknowledgement=false;throw Error('transient_drive');}published=bundle;const text=G.gamesFileText(G.exportGamesFile(bundle,`booking-${f.bookingId}`));f.drive.read=async()=>({revisionId:'filtered-1',text});
   return {receipt:{...f.receipt,sourceHash:sha('filtered'),reviewFolderId:'replacementFolderAAA',homework:{...f.receipt.homework,id:proof.docId,url:`https://docs.google.com/document/d/${proof.docId}/edit`}},games:{id:'replacementGamesAAA',url:'https://drive.google.com/file/d/replacementGamesAAA/view',sha256:sha(text)}};},
  readDoc:async()=>({...proof}),
  nativeSnapshot:async()=>({fileId:proof.docId,mimeType:'application/vnd.google-apps.document',revision:proof.revision,contentHash:proof.contentHash,targets:[{id:'doc:body:0',kind:'doc',text:proof.text??'Taught A question',editable:true}]}),
  nativeEvidence:async()=>[{name:'actual-doc-page',path:'/tmp/synthetic-native-doc.png',sha256:sha('native PDF fixture')}],
 };
 f.hw.replacementApproval={...proof};
 const lost=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(lost.lastError,'transient_drive');
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(first.lastError,'practice_review_required');assert.deepEqual(visible(f),{games:0,homework:0});
 assert.deepEqual(events,['generate','render','independent-review','private-candidate','private-candidate']);
 const candidate=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(published.homework.filter(t=>original.homework.some(old=>old.id===t.id)),original.homework.filter(t=>t.objectiveId==='area'),'reuse exact appropriate A tasks');
 assert.equal(published.homework.length,original.homework.length,'replace missing homework with suitable A practice');
 assert.ok(published.games[0].rounds.some(t=>t.id===original.games[0].rounds[1].id),'retain suitable A round identity');
 await assert.rejects(()=>P.approveCoveragePractice(first.releaseId,'stale-token',()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc));
 await P.approveCoveragePractice(first.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc);
 const final=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(final.status,'applied',final.lastError);
 assert.deepEqual(visible(f),{games:2,homework:1});
 assert.ok(H.studentHomeworkLinks({identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false},f.student.id)[0].url.includes(proof.docId));
 assert.ok(G.approvedGamesForStudent(f.student.id,f.bookingId).flatMap(g=>g.rounds).every(t=>t.objectiveId==='area'));
 assert.equal(J.getNativeLessonJob(f.bookingId).bundle.homework.id,f.receipt.homework.id,'original Drive receipt retained');
 assert.deepEqual(J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle,original);
 const repeat=await D.deliverLesson(f.bookingId,{context:f.context,practice,force:true});assert.equal(repeat.status,'applied',repeat.lastError);
 assert.equal(events.length,5,'retry does not regenerate or overwrite');
});

test('L1: explicit diagnostic choice prepares new guided questions, reviews, then awaits human approval without changing actual coverage',async()=>{
 const f=lesson();const reportId=fileNative(f,[]);
 assert.throws(()=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-games-file']}),/practice_objective_required/);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-games-file'],diagnosticObjectiveIds:['area']});
 const original=structuredClone(J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle);
 const proof={docId:'diagnosticDocAAAA',revision:'1',contentHash:sha('diagnostic'),token:sha('diagnostic-token')};
 const practice=nativePracticeDouble(f,proof);
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(visible(f).games,0,'diagnostic choice cannot relabel ordinary untaught practice as suitable');
 assert.equal(first.lastError,'practice_review_required');
 const c=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(practice.events,['generate','generated-review','publish','coverage-practice-native-homework']);
 assert.deepEqual(c.coverage.taughtObjectives,[]);assert.deepEqual(c.coverage.diagnosticObjectives.map(o=>o.id),['area']);
 assert.ok(c.bundle.games.flatMap(g=>g.rounds).every(t=>t.support==='guided'&&!original.games.flatMap(g=>g.rounds).some(old=>old.prompt===t.prompt)));
 await P.approveCoveragePractice(first.releaseId,c.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice);
 const final=await D.deliverLesson(f.bookingId,{context:f.context,practice});assert.equal(final.status,'applied',final.lastError);
 assert.equal(visible(f).games,2);assert.ok(G.approvedGamesForStudent(f.student.id,f.bookingId).flatMap(g=>g.rounds).every(t=>t.support==='guided'));
 assert.ok(Store.coverageHistory(reportId).at(-1).coverage.topics.every(t=>t.covered===false));
 assert.equal(Store.coverageHistory(reportId).length,1,'no second routine report confirmation');
 assert.deepEqual(J.getNativeLessonJob(f.bookingId).snapshot.authored.bundle,original);
});
test('L1 diagnostic guards reject ordinary relabelled, unsupported and absent diagnostic questions',()=>{
 const parent=visualDeckFixture();const proposal=visualDeckFixture();
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(),proposal,new Set(['area'])),/practice_diagnostic_unsuitable/);
 for(const t of [...proposal.homework,...proposal.games.flatMap(g=>g.rounds)])t.support='guided';
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(),proposal,new Set(['area'])),/practice_diagnostic_unsuitable/,'metadata-only guided relabelling is insufficient');
 for(const t of [...proposal.homework,...proposal.games.flatMap(g=>g.rounds)])t.prompt='New prerequisite diagnostic: '+t.prompt;
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(['area']),proposal,new Set(['B'])),/practice_diagnostic_unsuitable/,'selected diagnostic objective needs relevant questions');
 for(const t of [...proposal.homework,...proposal.games.flatMap(g=>g.rounds)])t.hints=[];
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(),proposal,new Set(['area'])),/practice_diagnostic_unsuitable/);
});

const Feedback=await import('../../src/lib/server/learning-feedback/store.ts');
const{approveReplayedRule}=await import('../rule-replay-fixture.mjs');
function homeworkEdit(f){
 const docId=f.receipt.homework.id;
 Feedback.registerFeedbackArtifact({fileId:docId,title:'Synthetic homework',kind:'homework',mimeType:'application/vnd.google-apps.document',bookingId:f.bookingId,sourceVersion:'synthetic-v1'});
 Feedback.ingestFeedbackComments(docId,[{id:'wording',content:'Clarify this sentence',replies:[]}]);
 const queued=Feedback.queueFeedbackReview(docId,'doc-revision-1','synthetic-content-hash');
 const claimed=Feedback.claimFeedbackReview({id:queued.id});
 const reviewed=Feedback.completeFeedbackReview({id:claimed.id,attempt:claimed.attempts,proposal:{summary:'Clarify wording',patches:[{targetId:'doc:body:0',oldText:'Old wording',newText:'Clear wording'}]},validation:{status:'pass'}});
 return Feedback.beginFeedbackApply({id:reviewed.id,sourceRevision:reviewed.sourceRevision,contentHash:reviewed.contentHash});
}
test('H1 reciprocal fence: an applying homework edit blocks reservation, Google grants and publication',async()=>{
 const f=lesson('-feedback-held');const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 const edit=homeworkEdit(f);assert.equal(edit.state,'applying');
 const out=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.equal(visible(f).homework,0,'an edit pending independent verification cannot become family-visible');
 assert.equal(f.hw.created,0,'no Google grant is attempted while held');
 assert.equal(handle().prepare('SELECT count(*) n FROM native_homework_delivery WHERE doc_id=?').get(f.receipt.homework.id).n,0,'the hold wins before delivery reservation');
 assert.match(out.lastError,/homework_edit_pending/);
 assert.equal(Boolean(handle().prepare('SELECT 1 FROM learning_feedback_runs WHERE file_id=? AND homework_edit_pending=1').get(f.receipt.homework.id)),true);
 Feedback.finishFeedbackApply({id:edit.id,attempt:edit.attempts,result:{validation:{status:'pass'},verified:true},reviewedHomework:[{id:edit.id,attempt:edit.attempts}]});
 assert.equal(Boolean(handle().prepare('SELECT 1 FROM learning_feedback_runs WHERE file_id=? AND homework_edit_pending=1').get(f.receipt.homework.id)),false);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied','the exact independently verified attempt releases the existing decision');
});

test('a student edit does not withdraw an already delivered homework Doc', async () => {
 const f = lesson('-student-edit');
 const reportId = fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
 f.hw.approval = {...f.hw.approval,revision:'student-edit',contentHash:sha('student response')};
 await f.sync();
 assert.equal(visible(f).homework,1);
 assert.equal(f.hw.created,1);
});

test('an obsolete Doc token leaves an unshared worksheet available for feedback',async()=>{
 const f=lesson('-stale-first');
 const reportId=fileConfirmed(f.bookingId);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework']});
 f.hw.approval={...f.hw.approval,revision:'new',contentHash:sha('new content')};
 const result=await D.deliverLesson(f.bookingId,{context:f.context});
 assert.match(result.lastError,/homework_content_changed/);
 assert.equal(f.hw.created,0);
 assert.equal(H.homeworkDeliveryStarted(f.receipt.homework.id),false);
});

for(const [nth,edited] of [null,'before the rule change','after the rule change'].entries())test('replacement and native Doc runs pin only applicable approved guidance'+(edited?`, games edited in Drive ${edited}`:''), async t=>{
 const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises');
 const {join}=await import('node:path');
 const {tmpdir}=await import('node:os');
 const {reviewNativeCandidate}=await import('../../src/lib/server/native-learning/validation.ts');
 const {teachingGuidanceHash}=await import('../../src/lib/server/native-learning/run-folder.ts');
 const directory=await mkdtemp(join(tmpdir(),'practice-guidance-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const fileId='practice-guidance-fixture'+nth;
 Feedback.registerFeedbackArtifact({fileId,title:'Synthetic guidance',kind:'homework',mimeType:'application/vnd.google-apps.document',sourceVersion:'fixture'});
 const policy=(label,target,artifactType,level=4,scopeKey='math')=>{
  Feedback.ingestFeedbackComments(fileId,[{id:label+nth,content:label,replies:[]}]);
  const queued=Feedback.queueFeedbackReview(fileId,label,sha(label)), run=Feedback.claimFeedbackReview({id:queued.id});
  Feedback.completeFeedbackReview({id:run.id,attempt:run.attempts,proposal:{patches:[],summary:label,policySuggestion:label,level,scopeKey,target,artifactType},validation:{status:'pass'}});
  const applying=Feedback.beginFeedbackApply({id:run.id,sourceRevision:label,contentHash:sha(label)});
  Feedback.finishFeedbackApply({id:applying.id,attempt:applying.attempts,result:{verified:true}});
  approveReplayedRule(run.id);t.after(()=>Feedback.revokeFeedbackPolicy(run.id));
  return Feedback.listFeedbackPolicies().find(rule=>rule.runId===run.id).id;
 };
 const creator=policy('PRACTICE_CREATOR','generator','homework');
 const reviewer=policy('PRACTICE_REVIEWER','reviewer','homework');
 const game=policy('GAME_REVIEWER','reviewer','game');
 policy('SLIDES_EXCLUDED','both','slides');
 policy('TRACK_EXCLUDED','both','homework',3,'math-5u');

 const f=lesson('-governed'+nth);
 const job=J.getNativeLessonJob(f.bookingId);
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.subject','מתמטיקה') WHERE id=?").run(job.id);
 const reportId=fileNative(f,[]);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework',f.prefix+'-games-file'],diagnosticObjectiveIds:['area']});
 const proof={docId:'governedHomeworkAAA'+nth,revision:'1',contentHash:sha('diagnostic'),token:sha('governed')};
 f.hw.replacementApproval={...proof};
 const practice=nativePracticeDouble(f,proof);
 const proposal=await practice.generate({context:{history:[{taughtObjectives:[],diagnosticObjectives:[{id:'area'}]}]}});
 const bin=join(directory,'codex.mjs');
 const guidance=join(directory,'creator-guidance.txt'), output=join(directory,'proposal.json');
 await writeFile(output,JSON.stringify(proposal));
 await writeFile(bin,`#!/usr/bin/env node
import {readFileSync,appendFileSync,writeFileSync} from 'node:fs';
if(process.argv.includes('--version')){process.stdout.write('inert');process.exit(0);}
for await(const _ of process.stdin){}
appendFileSync(${JSON.stringify(guidance)},readFileSync('AGENTS.md'));
writeFileSync(process.argv[process.argv.indexOf('-o')+1],readFileSync(${JSON.stringify(output)}));
`,{mode:0o755});
 const originalEnv={CODEX_BIN:process.env.CODEX_BIN,CODEX_HOME:process.env.CODEX_HOME,NATIVE_LESSON_AUTHORING_ENABLED:process.env.NATIVE_LESSON_AUTHORING_ENABLED};
 for(const [key,value] of Object.entries({CODEX_BIN:bin,CODEX_HOME:join(directory,'home'),NATIVE_LESSON_AUTHORING_ENABLED:'true'})){
  process.env[key]=value;
  t.after(()=>{if(originalEnv[key]===undefined)delete process.env[key];else process.env[key]=originalEnv[key];});
 }
 delete practice.generate;
 const path=join(directory,'fixture.png');
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMZkAAAAASUVORK5CYII=','base64');
 await writeFile(path,bytes);
 const images=[{name:'fixture.png',path,sha256:sha(bytes)}];
 practice.render=practice.nativeEvidence=async()=>images;
 const reviewerGuidance=[];
 practice.review=input=>reviewNativeCandidate(input,{run:async({directory})=>{
  reviewerGuidance.push(await readFile(join(directory,'AGENTS.md'),'utf8'));
  return {status:'pass',findings:[],reviewedImages:images.map(i=>i.name),checks:{mathCorrect:true,studentAnswersHidden:true,
   teachingClear:true,brandConsistent:true,visualEvidenceReviewed:true,feedbackAddressed:true}};
 }});
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(first.lastError,'practice_review_required');
 let candidate=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(candidate.generation.runFolder.policyIds,[creator]);
 assert.deepEqual(candidate.review.feedbackPolicyIds,[reviewer,game]);
 assert.deepEqual(candidate.docReviews.at(-1).review.feedbackPolicyIds,[reviewer]);
 for(const [pin,receipt] of [
  [candidate.policies.generator,candidate.generation.runFolder.hash],
  [candidate.policies.reviewer,candidate.review.runFolderHash],
  [candidate.policies.homeworkReviewer,candidate.docReviews.at(-1).review.runFolderHash],
 ])assert.equal(receipt,teachingGuidanceHash(pin.context,pin.rules));
 const creatorGuidance=await readFile(guidance,'utf8');
 assert.match(creatorGuidance,/PRACTICE_CREATOR/);
 assert.doesNotMatch(creatorGuidance,/PRACTICE_REVIEWER|GAME_REVIEWER|SLIDES_EXCLUDED|TRACK_EXCLUDED/);
 assert.match(reviewerGuidance[0],/GAME_REVIEWER/);
 assert.match(reviewerGuidance[1],/PRACTICE_REVIEWER/);
 assert.doesNotMatch(reviewerGuidance[1],/GAME_REVIEWER|SLIDES_EXCLUDED|TRACK_EXCLUDED|PRACTICE_CREATOR/);

 const approve=(token)=>P.approveCoveragePractice(first.releaseId,token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice);
 Feedback.revokeFeedbackPolicy(Feedback.listFeedbackPolicies().find(rule=>rule.id===game).runId);
 assert.equal(await approve(candidate.token),false);
 assert.equal(visible(f).games,0);
 await D.deliverLesson(f.bookingId,{context:f.context,practice});
 candidate=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(candidate.review.feedbackPolicyIds,[reviewer]);
 assert.equal(await readFile(guidance,'utf8'),creatorGuidance,'review-only changes reuse compatible generation');

 Feedback.revokeFeedbackPolicy(Feedback.listFeedbackPolicies().find(rule=>rule.id===creator).runId);
 assert.equal(await approve(candidate.token),false);
 await D.deliverLesson(f.bookingId,{context:f.context,practice});
 candidate=P.coveragePractice(first.releaseId).candidate;
 assert.deepEqual(candidate.generation.runFolder.policyIds,[]);
 assert.notEqual(await readFile(guidance,'utf8'),creatorGuidance,'creator revocation invalidates the preparation cache');
 assert.equal(await approve(candidate.token),true);
 const lateReviewer=policy('LATE_REVIEWER','reviewer','homework');
 const revision=D.publicDelivery(D.lessonDelivery(f.bookingId)).revision;
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice},revision)).lastError,'practice_review_required');
 assert.deepEqual(visible(f),{games:0,homework:0},'new rules after approval invalidate an unpublished replacement');
 candidate=P.coveragePractice(first.releaseId).candidate;
 assert.ok(candidate.docReviews.at(-1).review.feedbackPolicyIds.includes(lateReviewer));
 assert.equal(await approve(candidate.token),true);
 const place=f.hw.place;
 f.hw.place=async()=>{throw Error('drive_unavailable');};
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'failed');
 const editGames=async()=>{
  const {id}=handle().prepare('SELECT DISTINCT source_file_id id FROM native_games WHERE booking_id=?').get(f.bookingId);
  const read=f.drive.read, file=JSON.parse((await read(id)).text);
  file.games[0].title='כותרת שנערכה';
  const text=JSON.stringify(file);
  f.drive.read=async other=>other===id?{revisionId:'edited',text}:read(other);
  V.approveGameVersion(id,V.recordGameVersion({fileId:id,bookingId:f.bookingId,revision:'edited',text}).sha256,null);
  await f.sync();
  assert.equal(G.approvedGamesForStudent(f.student.id,f.bookingId)[0].title,'כותרת שנערכה');
 };
 if(edited==='before the rule change')await editGames();
 let assignedGames=G.approvedGamesForStudent(f.student.id,f.bookingId);
 assert.deepEqual(visible(f),{games:2,homework:0});
 Object.assign(proof,{revision:'2',contentHash:sha('edited diagnostic'),token:sha('renewed')});
 f.hw.replacementApproval={...proof};
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).lastError,'practice_review_required');
 const reopened=P.coveragePractice(first.releaseId);
 assert.equal(reopened.state,'review');
 Feedback.revokeFeedbackPolicy(Feedback.listFeedbackPolicies().find(rule=>rule.id===reviewer).runId);
 assert.equal(await approve(reopened.candidate.token),false);
 await f.sync();
 assert.deepEqual(G.approvedGamesForStudent(f.student.id,f.bookingId),assignedGames,'clearing reopened review preserves assigned games');
 if(edited==='after the rule change'){
  await editGames();
  assignedGames=G.approvedGamesForStudent(f.student.id,f.bookingId);
  await f.sync();
  await f.sync();
  assert.deepEqual(G.approvedGamesForStudent(f.student.id,f.bookingId),assignedGames,'later passes keep the edited games');
 }
 f.hw.place=place;
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).lastError,'practice_review_required');
 await f.sync();
 assert.deepEqual(G.approvedGamesForStudent(f.student.id,f.bookingId),assignedGames,'the prior exact assignment survives re-review');
 assert.equal(visible(f).homework,0);
 const updated=P.coveragePractice(first.releaseId).candidate;
 assert.notEqual(updated.token,candidate.token);
 assert.notEqual(updated.games.id,candidate.games.id);
 assert.deepEqual(updated.docReviews.at(-1).review.feedbackPolicyIds,[lateReviewer]);
 assert.equal(await approve(updated.token),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
 assert.deepEqual(visible(f),{games:2,homework:1});
 const published=P.coveragePractice(first.releaseId);
 Feedback.revokeFeedbackPolicy(Feedback.listFeedbackPolicies().find(rule=>rule.id===lateReviewer).runId);
 await f.sync();
 assert.deepEqual(visible(f),{games:2,homework:1});
 assert.deepEqual(P.coveragePractice(first.releaseId),published);
});

test('a homework edit reopens review without withdrawing games already released', async()=>{
 const f=lesson('-partly-released');
 const reportId=fileNative(f,[]);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework',f.prefix+'-games-file'],diagnosticObjectiveIds:['area']});
 const proof={docId:'partlyReleasedDocAAA',revision:'1',contentHash:sha('prior prompt'),token:sha('old')};
 const practice=nativePracticeDouble(f,proof);
 f.hw.replacementApproval={...proof};
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 const current=()=>P.coveragePractice(first.releaseId);
 const approve=()=>P.approveCoveragePractice(first.releaseId,current().candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice);
 assert.equal(await approve(),true);
 const place=f.hw.place;
 f.hw.place=async()=>{throw Error('drive_unavailable');};
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'failed');
 assert.deepEqual(visible(f),{games:2,homework:0});
 Object.assign(proof,{revision:'2',contentHash:sha('changed prompt'),token:sha('new')});
 f.hw.replacementApproval={...proof};
 f.hw.place=place;
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).lastError,'practice_review_required');
 await f.sync();
 assert.deepEqual(visible(f),{games:2,homework:0});
 assert.equal(await approve(),false);
 assert.equal(await approve(),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
 assert.deepEqual(visible(f),{games:2,homework:1});
});

test('new round identities change when replacement question content changes',()=>{
 const parent=visualDeckFixture();
 parent.objectives.push({id:'omitted',title:'Omitted objective'});
 parent.games[0].rounds[0].objectiveId='omitted';
 const proposal=visualDeckFixture();
 const first=P.coveredPracticeBundle(parent,new Set(['area']),proposal);
 proposal.games[0].rounds[0].prompt='השתמשו בתחום המודגש כדי לענות. '+proposal.games[0].rounds[0].prompt;
 const second=P.coveredPracticeBundle(parent,new Set(['area']),proposal);
 const old=first.games[0].rounds.find(round=>round.id.startsWith('practice-'));
 const next=second.games[0].rounds.find(round=>round.id.startsWith('practice-'));
 assert.notEqual(old.id,next.id);
 assert.ok(second.games[0].rounds.some(round=>round.id===parent.games[0].rounds[1].id));
});

test('a games-only approval cannot release homework added after a Doc edit', async()=>{
 const f=lesson('-games-first',{editBundle:bundle=>{
  bundle.objectives.push({id:'omitted',title:'Omitted objective'});
  bundle.games[0].rounds[0].objectiveId='omitted';
 }});
 const reportId=fileNative(f,['area']);
 const games=f.prefix+'-games-file',homework=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[games]});
 const proof={...f.hw.approval};
 const practice=nativePracticeDouble(f,proof);
 practice.generate=async()=>visualDeckFixture();
 const first=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 const current=()=>P.coveragePractice(first.releaseId);
 const approve=()=>P.approveCoveragePractice(first.releaseId,current().candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,first.releaseId),practice.readDoc,proof.token,practice);
 assert.equal(current().candidate.replaceHomework,false);
 assert.equal(await approve(),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
 Object.assign(proof,{revision:'2',contentHash:sha('added question'),token:sha('new')});
 f.hw.approval={...proof};
 const {recordDeliveryIntent}=await import('../../src/lib/server/native-learning/delivery.ts');
 recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[homework,games],homeworkApproval:proof});
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).lastError,'practice_review_required');
 await f.sync();
 assert.deepEqual(visible(f),{games:2,homework:0});
 assert.equal(await approve(),false);
 assert.equal(await approve(),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
 assert.equal(visible(f).homework,1);
});

/** Drive refuses to move a Doc out of a folder that is not its actual parent. */
function placementDouble(f,parents){
 const placed=[];
 f.hw.place=async target=>{
  placed.push({docId:target.docId,from:target.reviewFolderId});
  if(parents.get(target.docId)==='studentFolderAAA')return 'studentFolderAAA';
  if(parents.get(target.docId)!==target.reviewFolderId)throw Error('privacy');
  parents.set(target.docId,'studentFolderAAA');return 'studentFolderAAA';
 };
 return placed;
}
async function gamesOnlyReplacement(suffix,{beforeDelivery,deliver=true}={}){
 const f=lesson(suffix,{editBundle:bundle=>{
  bundle.objectives.push({id:'omitted',title:'Omitted objective'});
  bundle.tasks.push({...structuredClone(bundle.tasks[0]),id:'omitted-task',objectiveId:'omitted',support:'independent'});
  bundle.games[0].rounds[0].objectiveId='omitted';
 }});
 const reportId=fileNative(f,['area']);
 const homework=f.prefix+'-homework',games=f.prefix+'-games-file';
 const proof={...f.hw.approval,revision:'doc-rev-2',contentHash:sha('tutor edited original'),token:sha('edited token')};
 f.hw.approval={...proof};
 const {recordDeliveryIntent}=await import('../../src/lib/server/native-learning/delivery.ts');
 const intent=recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[homework,games],homeworkApproval:proof});
 assert.equal(intent.materials.find(m=>m.kind==='homework').nativeReviewRequired,true);
 const practice=nativePracticeDouble(f,proof);
 practice.generate=async()=>visualDeckFixture();
 const publish=practice.publish;
 practice.publish=async bundle=>{const out=await publish(bundle);return {...out,receipt:{...out.receipt,reviewFolderId:'replacementFolderAAA',sourceHash:sha('replacement receipt')}};};
 const placed=placementDouble(f,new Map([[f.receipt.homework.id,FOLDER]]));
 const held=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(held.lastError,'practice_review_required');
 const candidate=P.coveragePractice(held.releaseId).candidate;
 assert.equal(candidate.replaceGames,true);
 assert.equal(candidate.replaceHomework,true,'the edited original Doc needs its own fresh review');
 assert.equal(candidate.receipt.homework.id,f.receipt.homework.id,'the original Doc ID is retained');
 assert.equal(candidate.receipt.reviewFolderId,'replacementFolderAAA','the replacement games live in the new folder');
 assert.equal(candidate.docReviews.at(-1).review.status,'pass');
 assert.equal(await P.approveCoveragePractice(held.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,held.releaseId),practice.readDoc,proof.token,practice),true);
 beforeDelivery?.(held.releaseId);
 if(!deliver)return {f,reportId,proof,practice,placed,releaseId:held.releaseId,homework,games};
 const out=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.deepEqual(placed.map(p=>p.from),[FOLDER],'placement moves the Doc from its actual parent, never the replacement folder');
 assert.equal(out.status,'applied',out.lastError);
 assert.deepEqual(visible(f),{games:2,homework:1});
 assert.ok(H.studentHomeworkLinks({identity:{kind:'student',id:f.student.id},students:[f.student],isSelf:false},f.student.id)[0].url.includes(f.receipt.homework.id));
 return {f,reportId,proof,practice,placed,releaseId:held.releaseId,homework,games};
}
test('games-only replacement keeps the re-reviewed original Doc pinned to its actual Drive folder',async()=>{
 const {f,releaseId}=await gamesOnlyReplacement('-games-folder');
 assert.equal(P.coveragePractice(releaseId).candidate.receipt.homeworkFolderId,FOLDER,'the candidate pins the actual parent');
 assert.equal(J.getNativeLessonJob(f.bookingId).bundle.homework.id,f.receipt.homework.id);
});
test('edited homework and suitable games are reused without generation when only tutor materials cover another objective',async t=>{
 const originalFlag=process.env.NATIVE_LESSON_AUTHORING_ENABLED;
 process.env.NATIVE_LESSON_AUTHORING_ENABLED='false';
 t.after(()=>{if(originalFlag===undefined)delete process.env.NATIVE_LESSON_AUTHORING_ENABLED;else process.env.NATIVE_LESSON_AUTHORING_ENABLED=originalFlag;});
 const f=lesson('-retain-with-extra-slides',{editBundle:bundle=>{
  bundle.objectives.push({id:'omitted',title:'Omitted objective'});
  bundle.slides.at(-1).objectiveId='omitted';
  bundle.tasks.push({...structuredClone(bundle.tasks[0]),id:'omitted-task',objectiveId:'omitted',support:'independent'});
 }});
 const reportId=fileNative(f,['area']);
 const proof={...f.hw.approval,revision:'edited-doc',contentHash:sha('edited homework'),token:sha('edited homework token')};
 f.hw.approval=proof;
 const {recordDeliveryIntent}=await import('../../src/lib/server/native-learning/delivery.ts');
 recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[f.prefix+'-homework',f.prefix+'-games-file'],homeworkApproval:proof});
 const practice=nativePracticeDouble(f,proof);delete practice.generate;
 practice.publish=async()=>assert.fail('both original artifacts must be retained');
 const held=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.equal(held.lastError,'practice_review_required');
 const candidate=P.coveragePractice(held.releaseId).candidate;
 assert.equal(candidate.receipt.homework.id,f.receipt.homework.id);assert.equal(candidate.replaceGames,false);
 assert.equal(await P.approveCoveragePractice(held.releaseId,candidate.token,()=>D.assertDeliveryCurrent(f.bookingId,held.releaseId),practice.readDoc,proof.token,practice),true);
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context,practice})).status,'applied');
});
test('an approved games-only candidate stored before the folder pin still places the original Doc from its actual folder',async()=>{
 await gamesOnlyReplacement('-games-unpinned',{beforeDelivery:releaseId=>{
  const row=handle().prepare('SELECT candidate FROM native_practice_candidates WHERE release_id=?').get(releaseId);
  const c=JSON.parse(row.candidate);assert.equal(c.receipt.homeworkFolderId,FOLDER);delete c.receipt.homeworkFolderId;
  handle().prepare('UPDATE native_practice_candidates SET candidate=? WHERE release_id=?').run(JSON.stringify(c),releaseId);
 }});
});
/** R1 retains the original Doc beside replacement games; R2 (corrected coverage) retains the same Doc ID with its own receipt. */
async function secondRelease(first){
 const {f,reportId,homework,games}=first;
 const r1=P.coveragePractice(first.releaseId).candidate;
 fileNative(f,['area','omitted'],Store.lastReportFiling(reportId));
 const proof={...f.hw.approval,revision:'doc-rev-3',contentHash:sha('second tutor edit'),token:sha('second edit token')};
 f.hw.approval={...proof};
 const {recordDeliveryIntent}=await import('../../src/lib/server/native-learning/delivery.ts');
 recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[homework,games],homeworkApproval:proof});
 const practice=nativePracticeDouble(f,proof);
 const held=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 assert.notEqual(held.releaseId,first.releaseId);
 assert.equal(held.lastError,'practice_review_required',held.lastError);
 const r2=P.coveragePractice(held.releaseId).candidate;
 assert.equal(r2.receipt.homework.id,r1.receipt.homework.id,'both releases retain the one original Doc');
 assert.notEqual(r2.receipt.sourceHash,r1.receipt.sourceHash);
 assert.equal(P.coveragePractice(first.releaseId).state,'approved','the earlier release stays an approved candidate');
 assert.equal(await P.approveCoveragePractice(held.releaseId,r2.token,()=>D.assertDeliveryCurrent(f.bookingId,held.releaseId),practice.readDoc,proof.token,practice),true);
 const out=await D.deliverLesson(f.bookingId,{context:f.context,practice});
 return {r1,r2,out,docId:r1.receipt.homework.id};
}
test('an approved but undelivered earlier release cannot shadow the current receipt for the same Doc ID',async()=>{
 const first=await gamesOnlyReplacement('-shadowed',{deliver:false});
 const {f}=first;
 const {r1,r2,out,docId}=await secondRelease(first);
 assert.equal(out.status,'applied',out.lastError);
 assert.equal(visible(f).homework,1);
 assert.equal(P.practiceHomework(f.bookingId,docId,r2.receipt.sourceHash).token,r2.token,'the exact current receipt resolves');
 assert.equal(P.practiceHomework(f.bookingId,docId,r1.receipt.sourceHash).token,r1.token,'an exact earlier receipt still resolves to its own release');
 assert.equal(P.practiceHomework(f.bookingId,docId).token,r2.token,'without a receipt the active release ranks first');
 assert.equal(P.practiceHomework(f.bookingId,docId,sha('unknown receipt')),null);
 const other=lesson('-shadowed-other');
 assert.equal(P.practiceHomework(other.bookingId,docId,r2.receipt.sourceHash),null,'another booking never borrows this candidate');
});
test('a Doc delivered under an earlier release stays delivered when a later release retains the same Doc ID',async()=>{
 const first=await gamesOnlyReplacement('-two-releases');
 const {f}=first;
 const {r1,out,docId}=await secondRelease(first);
 assert.equal(out.status,'applied',out.lastError);
 assert.equal(P.practiceHomework(f.bookingId,docId,r1.receipt.sourceHash).token,r1.token,'the delivered row keeps its exact receipt');
 assert.equal(visible(f).homework,1,'the delivered Doc stays delivered');
 assert.ok(handle().prepare('SELECT count(*) n FROM native_homework_grants WHERE doc_id=?').get(docId).n>0);
 assert.ok(first.placed.length&&first.placed.every(p=>p.from===FOLDER),'every pass names the original folder, never a replacement folder');
});

// --- Practice validation scope (acceptance case L1-open) ---
const {officialQuestion}=await import('../../src/lib/server/lesson/official-questions.ts');
const {visualLessonProblems}=await import('../../src/lib/learning/deck/model.ts');
function twoObjectives(){
 const b=visualDeckFixture();
 b.objectives.push({id:'b-objective',title:'Untaught B'});
 b.tasks.push({...structuredClone(b.tasks[0]),id:'task-b'.padEnd(6,'x'),objectiveId:'b-objective',support:'independent'});
 return b;
}
const guided=(t,id,objectiveId='b-objective')=>({...structuredClone(t),id,objectiveId,support:'guided',prompt:'Readiness check with a hint: '+t.prompt,hints:['Start from the picture']});
const homeworkOf=(b,count,objective='area')=>Array.from({length:count},(_,i)=>({...structuredClone(b.homework[0]),id:`homework-${i+1}`,objectiveId:objective,prompt:`${b.homework[0].prompt} (${i+1})`}));

test('practice validation uses the official source answers, as publication and review do',()=>{
 const id='moe-2025a-35372-3',answers=officialQuestion(id).answers,parent=visualDeckFixture();
 const slide=parent.slides.find(s=>!s.taskId&&s.blocks.length<5);
 slide.blocks.push({type:'source',text:'Official question',model:null,sourceId:id,reveal:0});
 parent.sourceSolutions=Object.entries(answers).map(([part,answer])=>({questionId:id,part,slideId:slide.id,answer}));
 assert.ok(visualLessonProblems(parent).length,'without official answers a sourced lesson cannot validate');
 assert.deepEqual(P.practiceBundleProblems(parent),[]);
 assert.equal(P.coveredPracticeBundle(parent,new Set(['area'])).sourceSolutions.length,parent.sourceSolutions.length,'fully taught sourced practice is reused without a model call');
 parent.sourceSolutions[0].answer+=' (altered)';
 assert.ok(P.practiceBundleProblems(parent).length,'an altered official answer is still rejected');
});

test('retained slides or in-class tasks for an omitted objective are never accepted as narrowed practice',()=>{
 const parent=twoObjectives();parent.slides[1].objectiveId='b-objective';
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(['area'])),/practice_generation_required/,'without a proposal the gap goes to generation');
 const proposal=structuredClone(parent);
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(['area']),proposal),/practice_coverage_mismatch/,'a proposal slide for an omitted objective');
 proposal.slides[1].objectiveId='area';
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(['area']),proposal),/practice_coverage_mismatch/,'an in-class task for an omitted objective');
});

test('diagnostic questions fill free homework slots first and stay guided',()=>{
 const parent=twoObjectives();parent.homework=[...homeworkOf(parent,5),{...homeworkOf(parent,1,'b-objective')[0],id:'homework-6'}];
 const proposal=structuredClone(parent);
 proposal.homework=[{...homeworkOf(parent,1)[0],id:'new-area',prompt:'Another taught question'},guided(parent.homework[0],'new-b')];
 for(const g of proposal.games)g.rounds.push(guided(g.rounds[0],g.id+'-b'));
 const result=P.coveredPracticeBundle(parent,new Set(['area']),proposal,new Set(['b-objective']));
 assert.equal(result.homework.length,6,'the homework limit holds');
 const diagnostic=result.homework.filter(t=>t.objectiveId==='b-objective');
 assert.equal(diagnostic.length,1);assert.equal(diagnostic[0].support,'guided');assert.ok(diagnostic[0].hints.length);
 assert.ok(!result.homework.some(t=>t.id==='homework-6'),'the ordinary untaught question is not reused');
 for(const g of result.games)assert.equal(g.rounds.filter(t=>t.objectiveId==='b-objective'&&t.support==='guided').length,1);
});

test('a diagnostic choice that would exceed the homework or game item limits stops with a clear reason',()=>{
 const parent=twoObjectives();parent.homework=homeworkOf(parent,6);
 const proposal=structuredClone(parent);proposal.homework.push(guided(parent.homework[0],'new-b'));
 for(const g of proposal.games)g.rounds.push(guided(g.rounds[0],g.id+'-b'));
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(['area']),proposal,new Set(['b-objective'])),/practice_item_limit/,'six taught homework items leave no room');
 assert.throws(()=>P.coveredPracticeBundle(parent,new Set(['area']),undefined,new Set(['b-objective'])),/practice_item_limit/,'the cap is known before generation');
 const games=twoObjectives(),gameProposal=structuredClone(games);
 for(const g of games.games)g.rounds=Array.from({length:12},(_,i)=>({...structuredClone(g.rounds[i%g.rounds.length]),id:`${g.id}-r${i}`}));
 gameProposal.homework.push(guided(games.homework[0],'new-b'));
 for(const g of gameProposal.games)g.rounds.push(guided(g.rounds[0],g.id+'-b'));
 assert.throws(()=>P.coveredPracticeBundle(games,new Set(['area']),gameProposal,new Set(['b-objective'])),/practice_item_limit/,'twelve taught rounds leave no room');
});

// --- Durable preparation claim ---
function leasedLesson(suffix){
 const f=lesson(suffix,{editBundle:bundle=>{bundle.objectives.push({id:'b',title:'Untaught B'});bundle.homework[1].objectiveId='b';bundle.games[0].rounds[0].objectiveId='b';}});
 const reportId=fileNative(f,['area']);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[`${f.prefix}-homework`,`${f.prefix}-games-file`]});
 const proof={docId:'leasedDoc'+suffix.replace(/\W/g,''),revision:'r1',contentHash:sha('leased'),token:sha('leased-token')};
 const calls={generate:0};
 const practice=nativePracticeDouble(f,proof);
 practice.generate=async()=>{calls.generate++;return visualDeckFixture();};
 const releaseId=D.lessonDelivery(f.bookingId).releaseId;
 const row=()=>handle().prepare('SELECT state,error,attempts,lease_until FROM native_practice_candidates WHERE release_id=?').get(releaseId);
 const seed=(attempts,leaseMs)=>handle().prepare("INSERT INTO native_practice_candidates(release_id,booking_id,state,attempts,lease_until) VALUES (?,?,'preparing',?,?)").run(releaseId,f.bookingId,attempts,leaseMs===null?null:new Date(Date.now()+leaseMs).toISOString());
 const deliver=(practiceRecovery,retryRevision)=>D.deliverLesson(f.bookingId,{context:f.context,practice,practiceRecovery},retryRevision);
 const retry=()=>deliver(undefined,D.publicDelivery(D.lessonDelivery(f.bookingId)).revision);
 return {f,practice,calls,releaseId,row,seed,deliver,retry};
}

test('a live preparation claim held by another process is not generated twice or overwritten',async()=>{
 const t=leasedLesson('-lease-live');t.seed(1,P.PRACTICE_LEASE_MS);
 const out=await t.retry();
 assert.equal(out.lastError,'practice_in_progress');assert.equal(t.calls.generate,0);
 assert.equal(t.row().state,'preparing');assert.equal(t.row().attempts,1);
});

test('the worker resumes a preparation whose process crashed, and the candidate reaches review',async()=>{
 const t=leasedLesson('-lease-stale');t.seed(1,-1000);
 assert.equal(await P.resumeStalePracticePreparations((_bookingId,_releaseId,recovery)=>t.deliver(recovery)),1);
 assert.equal(t.calls.generate,1);
 assert.equal(t.row().state,'review');assert.equal(t.row().attempts,2);assert.equal(t.row().lease_until,null);
 assert.equal(await P.resumeStalePracticePreparations(()=>assert.fail('nothing left to resume')),0);
});

test('a legacy preparing row without a lease is resumed instead of staying stuck',async()=>{
 const t=leasedLesson('-lease-legacy');t.seed(0,null);
 await P.resumeStalePracticePreparations(()=>t.deliver());
 assert.equal(t.row().state,'review');
});

test('repeated crashes stop at the attempt cap with a clear failure, and a tutor retry starts afresh',async()=>{
 const t=leasedLesson('-lease-cap');t.seed(P.PRACTICE_MAX_ATTEMPTS,-1000);
 assert.equal(await P.resumeStalePracticePreparations(()=>assert.fail('exhausted work is not resumed')),0);
 assert.deepEqual([t.row().state,t.row().error],['failed','practice_attempts_exhausted']);
 assert.equal(D.lessonDelivery(t.f.bookingId).lastError,'practice_attempts_exhausted');
 assert.equal((await t.deliver()).lastError,'practice_attempts_exhausted');
 assert.equal(t.row().attempts,P.PRACTICE_MAX_ATTEMPTS);
 assert.equal(t.calls.generate,0);
 const retry=await t.retry();
 assert.equal(retry.lastError,'practice_review_required');assert.equal(t.row().state,'review');assert.equal(t.row().attempts,1);
});

test('a tutor retry gives an expired preparation a fresh attempt budget',async()=>{
 for(const attempts of [P.PRACTICE_MAX_ATTEMPTS-1,P.PRACTICE_MAX_ATTEMPTS]){
  const t=leasedLesson('-lease-tutor-retry-'+attempts);t.seed(attempts,-1000);
  const retry=await t.retry();
  assert.equal(retry.lastError,'practice_review_required');
  assert.equal(t.calls.generate,1);
  assert.deepEqual([t.row().state,t.row().attempts],['review',1]);
 }
});

test('non-tutor re-entry uses the remaining attempts of a failed preparation',async()=>{
 const t=leasedLesson('-lease-reentry');t.seed(1,-1000);
 t.practice.generate=async()=>{throw Error('fixture');};
 await t.deliver();
 assert.deepEqual([t.row().state,t.row().attempts],['failed',2]);
 await t.deliver();
 assert.deepEqual([t.row().state,t.row().attempts],['failed',3]);
 assert.equal((await t.deliver()).lastError,'practice_attempts_exhausted');
});

test('an old claim cannot write after a tutor retry reuses its attempt number',async()=>{
 const t=leasedLesson('-lease-lost');
 t.practice.generate=async()=>{t.calls.generate++;handle().prepare("UPDATE native_practice_candidates SET claim_token='new-holder',lease_until=? WHERE release_id=?").run(new Date(Date.now()+P.PRACTICE_LEASE_MS).toISOString(),t.releaseId);return visualDeckFixture();};
 const out=await t.deliver();
 assert.equal(out.lastError,'practice_lease_lost');
 assert.deepEqual([t.row().state,t.row().attempts],['preparing',1],'the other holder keeps its claim');
});

test('a preparation cannot renew an expired claim even before another process takes it',async()=>{
 const t=leasedLesson('-lease-expired');
 t.practice.generate=async()=>{
  handle().prepare('UPDATE native_practice_candidates SET lease_until=? WHERE release_id=?').run(new Date(Date.now()-1000).toISOString(),t.releaseId);
  return visualDeckFixture();
 };
 assert.equal((await t.deliver()).lastError,'practice_lease_lost');
 assert.equal(t.row().state,'preparing','the recovery worker can still reclaim the row');
 handle().prepare('DELETE FROM native_practice_candidates WHERE release_id=?').run(t.releaseId);
});

test('a lost claim reports failure if the new holder already failed and delivery is still pending',async()=>{
 const t=leasedLesson('-lease-new-holder-failed');
 t.practice.generate=async()=>{
  handle().prepare("UPDATE native_practice_candidates SET state='failed',claim_token=NULL WHERE release_id=?").run(t.releaseId);
  return visualDeckFixture();
 };
 assert.equal((await t.deliver()).status,'failed');
});

test('a resumed delivery that stops before claiming closes the stale row instead of retrying it every cycle',async()=>{
 const t=leasedLesson('-lease-noop');t.seed(1,-1000);
 await P.resumeStalePracticePreparations(async()=>{});
 assert.deepEqual([t.row().state,t.row().error],['failed','practice_resume_failed']);
});

test('a recovery pass closes orphaned claims and resumes at most one valid preparation',async()=>{
 const orphan=leasedLesson('-orphan'),first=leasedLesson('-first'),second=leasedLesson('-second');
 for(const t of [orphan,first,second])t.seed(1,-1000);
 handle().prepare("UPDATE lesson_deliveries SET status='applied' WHERE release_id=?").run(orphan.releaseId);
 assert.equal(await P.resumeStalePracticePreparations(bookingId=>first.f.bookingId===bookingId?first.deliver():assert.fail('only one per pass')),1);
 assert.equal(orphan.row().error,'practice_resume_failed');assert.equal(second.row().state,'preparing');
 await P.resumeStalePracticePreparations(()=>second.deliver());
});

test('a stale worker selection cannot turn a terminal preparation into a tutor retry',async()=>{
 const t=leasedLesson('-lease-resume-race');t.seed(1,-1000);
 await P.resumeStalePracticePreparations(async(_bookingId,_releaseId,recovery)=>{
  handle().prepare("UPDATE native_practice_candidates SET state='failed',error='practice_attempts_exhausted' WHERE release_id=?").run(t.releaseId);
  await t.deliver(recovery);
 });
 assert.equal(t.calls.generate,0);
 assert.deepEqual([t.row().state,t.row().error],['failed','practice_attempts_exhausted']);
});
