import '../isolate-lesson-data.mjs';
process.env.NATIVE_QUESTIONNAIRE_GRACE_MINUTES='0'; // These lessons start soon; claim them without the W1 hold.
import{test}from'node:test';
import assert from'node:assert/strict';
import{createHash}from'node:crypto';
import{writeFile,access,readFile,mkdtemp,rm}from'node:fs/promises';
import{join}from'node:path';
import{tmpdir}from'node:os';
import*as E from'../../src/lib/server/entities.ts';
import{handle}from'../../src/lib/server/db.ts';
import*as J from'../../src/lib/server/native-learning/jobs.ts';
import{bindNativePreparation}from'../../src/lib/server/native-learning/context.ts';
import{authorNativeLesson}from'../../src/lib/server/native-learning/authoring.ts';
import{compileRunFolder}from'../../src/lib/server/native-learning/run-folder.ts';
import{nativeReviewSubmission,prepareReviewedNativeLesson}from'../../src/lib/server/native-learning/preparation-review.ts';
delete process.env.NATIVE_PREP_HORIZON_HOURS; // Exercise the production default of 72 hours.
import{visualDeckFixture}from'../visual-deck-fixture.mjs';
import{nativeReviewRules,PRE_LESSON_REVIEW_STAGE}from'../../src/lib/learning/deck/review-rules.ts';
import*as F from'../../src/lib/server/learning-feedback/store.ts';
const{approveReplayedRule}=await import('../rule-replay-fixture.mjs');
const hash=s=>createHash('sha256').update(s).digest('hex');
let serial=0;
function booking({request='להבין את השטח והאחוזים',priorKnowledge='מבין ממוצע ומתקשה באחוזים'}={}) {
 serial++;
 const account=E.createAccount({name:'Synthetic',credential:'review-account-'+serial});
 const student=E.createStudent({code:'review-'+serial,name:'Private synthetic name',accountId:account.id,credential:'review-'+serial});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'3 יחידות',teacherId:null});
 const teacher=E.createTeacher({name:'Synthetic reviewer fixture '+serial});
 const start=Date.now()+24*3600_000;
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,teacherId:teacher.id,start:new Date(start).toISOString(),end:new Date(start+90*60_000).toISOString(),durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:student.id});
 bindNativePreparation({bookingId,studentId:student.id,request,priorKnowledge});
 const job=J.claimNativeLessonJob({bookingId});
 assert.ok(job,'next-day lesson is claimable under the default preparation horizon');
 return job;
}
const fields=['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'];
function report(input,status='pass'){return{version:1,status,model:input.model,provider:'openai',session:'fresh',contentHash:hash(JSON.stringify(input.bundle)),rulesHash:hash(nativeReviewRules()),evidenceHash:hash('rendered-evidence'),findings:status==='pass'?[]:[{severity:'major',target:'lesson',issue:'המעבר לאחוזים אינו מוסבר.',requestedChange:'הוסיפו דוגמה פתורה לפני התרגול.'}],checks:Object.fromEntries(fields.map(k=>[k,status==='pass'])),reviewedImages:input.images.map(i=>i.name)};}
function dependencies(overrides={}){let authored=0,reviewed=0,rendered=0;const dirs=[];const deps={generate:(job,feedback)=>authorNativeLesson(job,async input=>{authored++;assert.doesNotMatch(JSON.stringify(input.context),/Private synthetic name/);const bundle=structuredClone(visualDeckFixture());if(feedback)bundle.title+=' · מתוקן';return bundle;},()=>({model:'same-model',cliVersion:'fixture'}),feedback),render:async(_bundle,dir)=>{rendered++;dirs.push(dir);const path=join(dir,'slide.png');const bytes=Buffer.from('synthetic rendered evidence');await writeFile(path,bytes);return[{name:'slide.png',path,sha256:hash(bytes)}];},review:async input=>{reviewed++;return report(input);},...overrides};return{deps,dirs,counts:()=>({authored,reviewed,rendered})};}
function retry(job){J.failNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,code:'quota'});bindNativePreparation({bookingId:job.bookingId,studentId:job.studentId,request:job.snapshot.brief.request,priorKnowledge:job.snapshot.brief.priorKnowledge});return J.claimNativeLessonJob({bookingId:job.bookingId});}

test('aborting an active independent review leaves the draft without a verdict or repair',async()=>{
 const job=booking(),d=dependencies(),controller=new AbortController(),reviewing=Promise.withResolvers();
 d.deps.review=async(_input,{signal})=>{
  reviewing.resolve(signal);
  return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 };
 const pending=prepareReviewedNativeLesson(job,{...d.deps,signal:controller.signal});
 assert.equal(await reviewing.promise,controller.signal);
 controller.abort(Error('paused'));
 await assert.rejects(pending,/paused/);
 const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;
 assert.equal(snapshot.validation,undefined);
 assert.equal(snapshot.reviewRepair,undefined);
 assert.deepEqual(d.counts(),{authored:1,reviewed:0,rendered:1});
});

test('native preparation passes only reviewed exact content, preserves concurrent snapshot fields and cached pass on retry',async()=>{const job=booking(),d=dependencies();const original=d.deps.render;d.deps.render=async(bundle,dir)=>{handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.collectorMarker','preserved') WHERE id=?`).run(job.id);return original(bundle,dir);};const first=await prepareReviewedNativeLesson(job,d.deps);assert.equal(first.validation.status,'pass');assert.equal(first.validation.contentHash,first.version);assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.collectorMarker,'preserved');assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation.status,'pass');assert.deepEqual(d.counts(),{authored:1,reviewed:1,rendered:1});for(const dir of d.dirs)await assert.rejects(access(dir));const restarted=retry(job);const second=await prepareReviewedNativeLesson(restarted,d.deps);assert.equal(second.version,first.version);assert.deepEqual(d.counts(),{authored:1,reviewed:1,rendered:1});});

test('one creator repair uses the reviewer findings as data and preserves first candidate lineage',async()=>{const job=booking(),d=dependencies();let n=0;d.deps.review=async input=>report(input,n++===0?'revise':'pass');d.deps.generate=(current,feedback)=>authorNativeLesson(current,async input=>{const b=structuredClone(visualDeckFixture());if(feedback){const item=input.context.history.find(h=>h.kind==='independent-review-required-corrections');assert.equal(item.parentVersion,feedback.parentVersion);assert.deepEqual(item.findings,feedback.findings);assert.ok(item.parent.slides.length);b.title+=' · מתוקן';}return b;},()=>({model:'same-model',cliVersion:'fixture'}),feedback);const result=await prepareReviewedNativeLesson(job,d.deps);assert.equal(n,2);assert.equal(result.validation.status,'pass');const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;assert.equal(snapshot.reviewRepair.count,1);assert.equal(snapshot.authoredParent.version,snapshot.reviewRepair.parentVersion);assert.equal(snapshot.reviewParentValidation.status,'revise');assert.equal(snapshot.reviewParentValidation.contentHash,snapshot.authoredParent.version);assert.equal(snapshot.reviewParentValidationBinding.contentHash,snapshot.authoredParent.version);assert.notEqual(snapshot.authored.version,snapshot.authoredParent.version);assert.equal(snapshot.validation.contentHash,snapshot.authored.version);});

test('a slide-only repair re-reviews the corrected slide with every unrelated artifact intact',async()=>{
 const job=booking(),parent=visualDeckFixture(),d=dependencies();
 const corrected=structuredClone(parent.slides[1]);
 corrected.prompt='אם בקבוצה יש 100 תלמידים, 19 אחוז הם 19 תלמידים.';
 d.deps.generate=(current,feedback)=>authorNativeLesson(current,async input=>{
  const proposal=structuredClone(parent);
  if(feedback){
   const correction=input.context.history.find(item=>item.kind==='independent-review-required-corrections');
   assert.deepEqual(correction.replaceOnlySlideIds,['slide-2']);
   proposal.slides[1]=corrected;
   proposal.slides[19].presenterNotes.transition='נעבור לסיכום.';
   proposal.slides.reverse();
   proposal.homework[0].prompt='האם התחום כולל את הממוצע?';
  }
  return proposal;
 },()=>({model:'same-model',cliVersion:'fixture'}),feedback);
 let reviews=0;
 const expected=structuredClone(parent);
 expected.slides[1]=corrected;
 d.deps.review=async input=>{
  if(++reviews===1){
   const revised=report(input,'revise');
   revised.findings[0].target='slide-2';
   return revised;
  }
  assert.deepEqual(input.bundle,expected);
  assert.deepEqual(input.feedback,[{section:'slides',position:2}]);
  return report(input);
 };
 const result=await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(reviews,2);
 assert.deepEqual(result.bundle,expected);
 assert.equal(result.validation.contentHash,hash(JSON.stringify(expected)));
 assert.deepEqual(J.getNativeLessonJob(job.bookingId).snapshot.authoredParent.bundle,parent);
});

test('a scoped repair cannot drop its target or introduce unresolved references',async()=>{
 for(const mode of ['missing','duplicate','new-task']){
  const job=booking(),d=dependencies();
  d.deps.generate=(current,feedback)=>authorNativeLesson(current,async()=>{
   const bundle=visualDeckFixture();
   if(feedback){
    const target=bundle.slides[1];
    if(mode==='missing')target.id='renamed-slide';
    else if(mode==='duplicate')bundle.slides[2].id=target.id;
    else{
     target.blocks=[];
     target.taskId='replacement-task';
     bundle.tasks.push({...structuredClone(bundle.tasks[0]),id:target.taskId});
    }
   }
   return bundle;
  },()=>({model:'same-model',cliVersion:'fixture'}),feedback);
  let reviews=0;
  d.deps.review=async input=>{
   reviews++;
   const revised=report(input,'revise');
   revised.findings[0].target='slide-2';
   return revised;
  };
  await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_authoring_invalid/);
  assert.equal(reviews,1);
  const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;
  assert.equal(snapshot.authored.version,snapshot.authoredParent.version);
  assert.equal(snapshot.reviewRepair.count,1);
 }
});

// Rehearsals 4, 6 and 7: one finding about a task or game round, or two IDs in one target, rewrote every slide,
// and the rewrite added new faults that failed the only re-review.
async function repairWith({targets,requestedChange='תקנו את הפריט.',edit}){
 const job=booking(),d=dependencies(),parent=visualDeckFixture();let correction,reviews=0,final;
 d.deps.generate=(current,feedback)=>authorNativeLesson(current,async input=>{
  const proposal=structuredClone(parent);
  if(feedback){
   correction=input.context.history.find(item=>item.kind==='independent-review-required-corrections');
   // The model rewrites everything, as it did in the rehearsals.
   for(const slide of proposal.slides)slide.presenterNotes.transition='ניסוח חדש.';
   for(const item of [...proposal.tasks,...proposal.homework,...proposal.games.flatMap(game=>game.rounds)])item.success='ניסוח חדש.';
   edit?.(proposal);
  }
  return proposal;
 },()=>({model:'same-model',cliVersion:'fixture'}),feedback);
 d.deps.review=async input=>{
  if(++reviews>1){final=input.bundle;return report(input);}
  const revised=report(input,'revise'),[finding]=revised.findings;
  revised.findings=targets.map(target=>({...finding,target,requestedChange}));
  return revised;
 };
 await prepareReviewedNativeLesson(job,d.deps);
 const items=bundle=>[...bundle.slides,...bundle.tasks,...bundle.homework,...bundle.games.flatMap(game=>game.rounds)];
 const before=new Map(items(parent).map(item=>[item.id,JSON.stringify(item)]));
 return{correction,all:items(parent).length,changed:items(final).filter(item=>before.get(item.id)!==JSON.stringify(item)).map(item=>item.id)};
}

test('a repair changes only the named tasks, homework, game rounds and slides',async()=>{
 for(const [targets,changed,requestedChange] of [
  [['homework-1'],['homework-1']],
  [['region-2, region-4'],['region-2','region-4']],
  [['slide-2; homework-2','axis-3 / axis-5'],['slide-2','homework-2','axis-3','axis-5']],
  [['slide-3–slide-5','homework-1'],['slide-3','slide-4','slide-5','homework-1']],
  // A slide that shows the task can restate its givens.
  [['class-check'],['slide-19','class-check']],
  [['axis-game'],['axis-1','axis-2','axis-3','axis-4','axis-5','axis-6','axis-7','axis-8','axis-9','axis-10']],
  [['homework-1'],['slide-20','homework-1'],'תקנו את הניסוח, ועדכנו גם את slide-20.'],
 ]){
  const result=await repairWith({targets,requestedChange});
  assert.deepEqual(result.changed,changed,targets.join(' | '));
  assert.equal(result.correction.replaceOnlySlideIds,undefined);
  assert.ok(changed.every(id=>result.correction.replaceOnlyIds.includes(id)||targets.includes('axis-game')),targets.join(' | '));
 }
});

test('several slide IDs in one finding stay a slide-only repair',async()=>{
 const result=await repairWith({targets:['slide-2, slide-4']});
 assert.deepEqual(result.changed,['slide-2','slide-4']);
 assert.deepEqual(result.correction.replaceOnlySlideIds,['slide-2','slide-4']);
 assert.equal(result.correction.replaceOnlyIds,undefined);
});

test('a target that is not a lesson item keeps the complete correction',async()=>{
 for(const targets of [['lesson'],['area'],['homework-1','student-player-004.png'],['homework-1 unknown-id'],['slide-5–slide-3']]){
  const result=await repairWith({targets});
  assert.equal(result.changed.length,result.all,targets.join(' | '));
  assert.equal(result.correction.replaceOnlyIds,undefined);
  assert.equal(result.correction.replaceOnlySlideIds,undefined);
 }
});

test('scoped pieces that do not fit the original lesson fall back to the complete correction',async()=>{
 // The correction renumbers the difficulty of a whole game, so one round alone breaks the ascending order.
 const result=await repairWith({targets:['region-2'],edit:proposal=>{for(const round of proposal.games[0].rounds)round.difficulty=round.id==='region-1'?1:round.id==='region-10'?3:2;
  proposal.games[0].rounds[1].difficulty=2;}});
 assert.equal(result.changed.length,result.all);
 const renamed=await repairWith({targets:['homework-1'],edit:proposal=>{proposal.homework[0].id='homework-new';}});
 assert.ok(renamed.changed.includes('homework-new')&&renamed.changed.includes('slide-1'));
});

test('a second unsuccessful review cannot trigger another repair, including manual retry',async()=>{const job=booking(),d=dependencies();let calls=0;d.deps.review=async input=>{calls++;return report(input,'revise');};await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_revise/);assert.equal(calls,2);assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair.count,1);const restarted=retry(job);await assert.rejects(prepareReviewedNativeLesson(restarted,d.deps),/native_review_revise/);assert.equal(calls,2);assert.equal(d.counts().authored,2);});

test('blocked and unavailable reviewers never request creator repair or report a pass',async()=>{for(const mode of ['blocked','engine-quota']){const job=booking(),d=dependencies();d.deps.review=async input=>{if(mode==='engine-quota')throw Object.assign(Error('engine-quota'),{kind:'engine-quota'});return report(input,'blocked');};await assert.rejects(prepareReviewedNativeLesson(job,d.deps),new RegExp(mode==='blocked'?'native_review_blocked':'engine-quota'));assert.equal(d.counts().authored,1);const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;assert.equal(snapshot.reviewRepair,undefined);assert.notEqual(snapshot.validation?.status,'pass');for(const dir of d.dirs)await assert.rejects(access(dir));}});

test('published pending content is immutable even if its independent reviewer requests repair',async()=>{const job=booking(),d=dependencies();await d.deps.generate(job);J.cacheNativePublication({bookingId:job.bookingId,attempt:job.attempts,publication:{receipt:{sourceHash:'a'.repeat(64)},sourceVersion:J.getNativeLessonJob(job.bookingId).snapshot.authored.version,archiveId:'synthetic'}});const before=JSON.stringify(J.getNativeLessonJob(job.bookingId).snapshot.authored);d.deps.review=async input=>report(input,'revise');await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_blocked/);assert.equal(d.counts().authored,1);assert.equal(JSON.stringify(J.getNativeLessonJob(job.bookingId).snapshot.authored),before);const current=J.getNativeLessonJob(job.bookingId);await assert.rejects(d.deps.generate(current,{parentVersion:current.snapshot.authored.version,findings:[]}),/native_authoring_locked/);assert.ok(J.getNativeLessonJob(job.bookingId).bundle.pendingPublication);});

test('cancellation or reclaimed lease during review cannot save a pass or overwrite newer snapshot state',async()=>{for(const mode of ['cancel','reclaim']){const job=booking(),d=dependencies();d.deps.review=async input=>{if(mode==='cancel')E.cancelBooking(job.bookingId);else{handle().prepare("UPDATE native_lesson_jobs SET lease_until='2000-01-01T00:00:00.000Z' WHERE id=?").run(job.id);assert.equal(J.claimNativeLessonJob({bookingId:job.bookingId}).attempts,2);}return report(input);};await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/paused/);const current=J.getNativeLessonJob(job.bookingId);assert.equal(current.snapshot.validation,undefined);assert.equal(current.state,mode==='cancel'?'cancelled':'preparing');assert.equal(current.attempts,mode==='cancel'?1:2);for(const dir of d.dirs)await assert.rejects(access(dir));}});

test('unmatched pass hashes and missing rendered-image coverage cannot be persisted',async()=>{for(const mode of ['hash','coverage']){const job=booking(),d=dependencies();d.deps.review=async input=>({...report(input),...(mode==='hash'?{contentHash:'f'.repeat(64)}:{reviewedImages:[]})});await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_invalid/);assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation,undefined);assert.equal(d.counts().authored,1);}});

test('generation approvals stay outside review and cached candidates keep their hashes',async()=>{
 const rule='HUMAN_APPROVED_PERCENTAGE_BRIDGE';
 const artifact=F.registerFeedbackArtifact({fileId:'policy-file-12345',title:'Synthetic',mimeType:'application/vnd.google-apps.presentation',kind:'slides',sourceVersion:'policy-source'});
 F.ingestFeedbackComments(artifact.fileId,[{id:'policy-comment',content:'Use a concrete percentage bridge.'}]);
 const queued=F.queueFeedbackReview(artifact.fileId,'source-revision',hash('content'));
 const claimed=F.claimFeedbackReview({id:queued.id});
 F.completeFeedbackReview({id:claimed.id,attempt:claimed.attempts,proposal:{
  patches:[{targetId:'slide-1',oldText:'old',newText:'new'}],summary:'Clarified bridge',policySuggestion:rule
 },validation:{status:'pass'}});
 const info=()=>({model:'same-model',cliVersion:'fixture'});
 const pendingJob=booking();
 const pending=await authorNativeLesson(pendingJob,async input=>{
  assert.deepEqual(input.rules,[]);
  input.onRunFolder({hash:hash('pending folder'),policyIds:[]});
  return visualDeckFixture();
 },info);
 const applying=F.beginFeedbackApply({id:claimed.id,sourceRevision:'source-revision',contentHash:hash('content')});
 F.finishFeedbackApply({id:applying.id,attempt:applying.attempts,result:{verified:true}});
 approveReplayedRule(applying.id);

 const nextJob=booking();
 const next=await authorNativeLesson(nextJob,async input=>{
  assert.ok(!JSON.stringify(input.context).includes(rule));
  assert.deepEqual(input.rules.map(r=>r.guidance),[rule]);
  input.onRunFolder({hash:hash('approved folder'),policyIds:input.rules.map(r=>r.id)});
  return visualDeckFixture();
 },info);
 assert.notEqual(next.feedbackPolicyHash,pending.feedbackPolicyHash);
 assert.notEqual(next.rulesHash,pending.rulesHash);
 assert.equal(J.getNativeLessonJob(nextJob.bookingId).snapshot.authored.runFolderHash,hash('approved folder'));

 const d=dependencies();
 d.deps.review=async input=>{
  assert.deepEqual(input.rules,[]);
  return report(input);
 };
 await prepareReviewedNativeLesson(nextJob,d.deps);
 await prepareReviewedNativeLesson(pendingJob,{...d.deps,review:async input=>{
  assert.deepEqual(input.rules,[]);
  return report(input);
 }});
 const cached=await authorNativeLesson(pendingJob,async()=>{throw Error('must use cached candidate');});
 assert.equal(cached.feedbackPolicyHash,pending.feedbackPolicyHash);
 assert.equal(cached.runFolderHash,hash('pending folder'));
 F.revokeFeedbackPolicy(applying.id);
});

test('author writes merge current snapshot fields and are fenced if cancellation happens during generation',async()=>{const job=booking();await authorNativeLesson(job,async()=>{handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.duringGenerationMarker','preserved') WHERE id=?`).run(job.id);return structuredClone(visualDeckFixture());},()=>({model:'same-model',cliVersion:'fixture'}));assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.duringGenerationMarker,'preserved');const cancelled=booking();await assert.rejects(authorNativeLesson(cancelled,async()=>{E.cancelBooking(cancelled.bookingId);return structuredClone(visualDeckFixture());},()=>({model:'same-model',cliVersion:'fixture'})),/paused/);assert.equal(J.getNativeLessonJob(cancelled.bookingId).snapshot.authored,undefined);assert.equal(J.getNativeLessonJob(cancelled.bookingId).state,'cancelled');});

test('unpublished approval is invalidated by renderer or reviewer-policy upgrades without rerunning the creator',async()=>{for(const mode of ['renderer','policy']){const job=booking(),d=dependencies();const first=await prepareReviewedNativeLesson(job,d.deps);const old=J.getNativeLessonJob(job.bookingId).snapshot.validationBinding;assert.equal(old.contentHash,first.version);const changed={...d.deps,...(mode==='renderer'?{rendererHash:hash('new-renderer')}:{reviewRulesHash:hash('new-review-policy'),review:async input=>({...report(input),rulesHash:hash('new-review-policy')})})};await prepareReviewedNativeLesson(job,changed);const next=J.getNativeLessonJob(job.bookingId).snapshot.validationBinding;assert.equal(d.counts().authored,1);assert.equal(d.counts().rendered,2);assert.notEqual(mode==='renderer'?old.rendererHash:old.reviewRulesHash,mode==='renderer'?next.rendererHash:next.reviewRulesHash);}});

test('renderer and review policy upgrades preserve a sealed pending publication and the resulting review draft',async()=>{
 const job=booking(),d=dependencies();
 const first=await prepareReviewedNativeLesson(job,d.deps);
 const receipt={sourceHash:hash('sealed-files'),slides:{id:'sealed-fixture-slide'}};
 J.cacheNativePublication({bookingId:job.bookingId,attempt:job.attempts,publication:{receipt,sourceVersion:first.version,archiveId:'synthetic'}});
 const original=J.getNativeLessonJob(job.bookingId);
 const again=await prepareReviewedNativeLesson(job,{...d.deps,rendererHash:hash('new-renderer'),reviewRulesHash:hash('new-review-policy'),
  generate:async()=>assert.fail('must retain the original candidate'),review:async()=>assert.fail('must retain the exact old reviewed files')});
 assert.equal(again.version,first.version);
 assert.deepEqual(d.counts(),{authored:1,reviewed:1,rendered:1});
 assert.deepEqual(J.getNativeLessonJob(job.bookingId).bundle,original.bundle);
 const reviewed=J.finishNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,state:'review',bundle:receipt});
 assert.equal(J.claimNativeLessonJob({bookingId:job.bookingId}),null);
 assert.deepEqual(J.getNativeLessonJob(job.bookingId),reviewed);
 assert.deepEqual(reviewed.snapshot.validationBinding,original.snapshot.validationBinding);
});

test('repair-child review context remains stable when a registration retry reuses its cached pass',async()=>{const job=booking(),d=dependencies();let n=0;d.deps.review=async input=>report(input,n++===0?'revise':'pass');const first=await prepareReviewedNativeLesson(job,d.deps);const restarted=retry(job);const cached=await prepareReviewedNativeLesson(restarted,d.deps);assert.equal(cached.version,first.version);assert.equal(n,2);assert.equal(d.counts().authored,2);assert.equal(d.counts().rendered,2);});

test('deterministic player failures retain safe target diagnostics without claiming an agent review',async()=>{const job=booking(),d=dependencies();d.deps.render=async()=>{throw Object.assign(Error('private renderer detail'),{kind:'native_player_layout',meta:{taskId:'question-one',state:'initial',viewport:390}});};await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/private renderer detail/);const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;assert.equal(snapshot.validation,undefined);assert.equal(snapshot.validationDiagnostics.kind,'native_player_layout');assert.equal(snapshot.validationDiagnostics.target,'question-one');assert.equal(snapshot.validationDiagnostics.checkedBy,'deterministic-renderer');assert.doesNotMatch(JSON.stringify(snapshot.validationDiagnostics),/private renderer/);});

test('historical repair quotes stay out of the serialized independent prompt after a preparation claim',async()=>{
 const job=booking(),d=dependencies();
 await d.deps.generate(job);
 const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;
 Object.assign(snapshot.brief,{
  familyReported:{studentId:8473001,materialLinks:['https://private.invalid/intake'],goals:'PRIVATE_FAMILY'},
  request:'להבין אחוזים',topic:'PRIVATE_TOPIC',priorKnowledge:'מבין ממוצע ומתקשה באחוזים',
  bookingRequest:{text:'PRIVATE_BOOKING'},reports:[{lessonAt:'PRIVATE_DATE'}],profileGoals:{text:'PRIVATE_PROFILE'},
  futureField:{value:'PRIVATE_FUTURE'}
 });
 const privateQuote='My family asked that this detail stay between us.';
 snapshot.reviewRepair={parentVersion:hash('private parent'),count:1,findings:[
  {severity:'PRIVATE_SEVERITY',target:'PRIVATE_TARGET',issue:'PRIVATE_ISSUE',requestedChange:'PRIVATE_CHANGE',extra:'PRIVATE_EXTRA'},
  {severity:'major',target:'slide-2',issue:privateQuote,requestedChange:'Teach using this quote: '+privateQuote}
 ]};
 snapshot.reviewParentValidation={contentHash:snapshot.reviewRepair.parentVersion,checks:{mathCorrect:'PRIVATE_CHECK',teachingClear:false}};
 snapshot.authoringPolicy={hash:'PRIVATE_HASH',guidance:[]};
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snapshot),job.id);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
 d.deps.render=async(_bundle,dir)=>{
  const path=join(dir,'slide.png');await writeFile(path,png);
  return [{name:'slide.png',path,sha256:hash(png)}];
 };
 const {reviewNativeCandidate}=await import('../../src/lib/server/native-learning/validation.ts');
 let calls=0;
 d.deps.review=input=>reviewNativeCandidate(input,{run:async({prompt,directory})=>{
  const guidance=await readFile(join(directory,'AGENTS.md'),'utf8');
  assert.doesNotMatch(guidance,/PRIVATE_/);
  const data=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"bundle":')));
  assert.deepEqual(data.context,{subject:'מתמטיקה',level:calls===0?'3 יחידות':null,durationMin:90,
   alignment:{goal:{status:'verified',clauses:[{action:'understand',concept:'percentages'}]},priorKnowledge:{status:'verified',clauses:[{action:'knows',concept:'mean'},{action:'needs-support',concept:'percentages'}]}},
   evidence:{track:calls===0?'math-3u':null,curriculum:[],prerequisiteDiagnostics:[],reports:[{source:'report',coverage:null,skills:[]}],homework:[],practice:[]},failedChecks:['teachingClear'],stage:PRE_LESSON_REVIEW_STAGE});
  assert.deepEqual(data.feedback,[{section:'lesson'},{section:'slides',position:2}]);
  assert.ok(!prompt.includes(privateQuote));
  assert.doesNotMatch(prompt,/PRIVATE_|8473001|https?:\/\/|familyReported|Private synthetic name|acceptedGuidance/);
  calls++;
  const {status,findings,checks,reviewedImages}=report(input);
  return {status,findings,checks,reviewedImages};
 }});
 const reviewed=await prepareReviewedNativeLesson(job,d.deps);
 assert.match(reviewed.validation.runFolderHash,/^[a-f0-9]{64}$/);
 const saved=J.getNativeLessonJob(job.bookingId).snapshot;
 assert.equal(saved.validation.runFolderHash,reviewed.validation.runFolderHash);
 assert.equal(saved.validationBinding.runFolderHash,reviewed.validation.runFolderHash);
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.level','PRIVATE_LEVEL') WHERE id=?").run(job.id);
 await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(calls,2);
});

test('a candidate covering only one of two confirmed goals cannot pass, even after a reviewer pass',async()=>{
 const job=booking({
  request:'לתרגל אחוזים ושברים',
  priorKnowledge:'knows addition but struggles with fractions',
 });
 const d=dependencies();
 // Review the candidate against the tutor context bound before the evidence refresh at claim.
 await d.deps.generate(job); // The candidate teaches percentages but leaves out fractions.
 let inspected=false;
 d.deps.review=async input=>{
  assert.deepEqual(input.context.alignment.goal.clauses,[{action:'practice',concept:'percentages'},{action:'practice',concept:'fractions'}]);
  assert.deepEqual(input.context.alignment.priorKnowledge.clauses,[{action:'knows',concept:'addition'},{action:'needs-support',concept:'fractions'}]);
  assert.equal(input.bundle.title,'התפלגות נורמלית');
  inspected=true;
  return report(input);
 };
 await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_blocked/);
 assert.ok(inspected);
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation,undefined);
});

test('a title alone cannot establish a second lesson goal',async()=>{
 const job=booking({request:'לתרגל אחוזים ושברים',priorKnowledge:'knows addition but struggles with fractions'});
 const d=dependencies(), candidate=await d.deps.generate(job);
 candidate.bundle.title+=' · fractions';
 candidate.version=hash(JSON.stringify(candidate.bundle));
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?")
  .run(JSON.stringify(candidate),job.id);
 await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_blocked/);
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation,undefined);
});

test('scope notes and unrelated percentage operations cannot satisfy teaching requirements',async()=>{
 for(const scenario of ['scope note','successive discounts']){
  const job=scenario==='scope note'
   ? booking({request:'לתרגל אחוזים ושברים',priorKnowledge:'knows addition but struggles with fractions'})
   : booking({request:'אחוזים',priorKnowledge:'מבין ממוצע ומתקשה באחוזים'});
  const d=dependencies(),candidate=await d.deps.generate(job),deck=candidate.bundle;
  if(scenario==='scope note'){
   deck.slides[0].blocks[0].text+=' Fractions are outside the scope of this lesson.';
  }else{
   deck.slides[0].blocks[0].text='10% + 5% = 15%.';
   deck.slides[1].taskId=deck.tasks[0].id;
   deck.tasks[0].prompt='Calculate the percentages after successive discounts of 20% and 10%.';
  }
  candidate.version=hash(JSON.stringify(deck));
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?")
   .run(JSON.stringify(candidate),job.id);
  await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_blocked/);
  assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation,undefined);
 }
});

test('independent fraction addition requires a demonstrated method for unlike denominators',async()=>{
 for(const [example,valid] of [
  ['To find fractions, add the numerators.',false],
  ['1/2 + 1/3 = 3/6 + 1/6 = 4/6',false],
  ['1/2 + 1/3 = 3/6 + 2/6 = 5/6',true],
 ]){
  const job=booking({request:'אחוזים',priorKnowledge:'knows addition but struggles with fractions'});
  const d=dependencies(),candidate=await d.deps.generate(job),deck=candidate.bundle;
  deck.slides[0].blocks[0].text=example;
  deck.slides[1].taskId=deck.tasks[0].id;
  deck.tasks[0].prompt='Add the fractions.';
  deck.tasks[0].givens='1/4 + 1/3';
  candidate.version=hash(JSON.stringify(deck));
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?")
   .run(JSON.stringify(candidate),job.id);
  const result=prepareReviewedNativeLesson(job,d.deps);
  if(valid)assert.equal((await result).validation.status,'pass');
  else{
   await assert.rejects(result,/native_review_blocked/);
   assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation,undefined);
  }
 }
});

test('a fully covered goal cannot pass with an explicit unsupported prerequisite at lesson entry',async()=>{
 for (const [priorKnowledge, practiceIndex, shouldPass, standalone] of [
  ['יודע ממוצע',0,true], ['אינו מבין ממוצע',0,false], ['אינו מבין ממוצע',1,true],
  ['יודע ממוצע',0,true,true], ['אינו מבין ממוצע',1,true,true],
 ]) {
  const job=booking({request:'אחוזים',priorKnowledge});
  const d=dependencies(),candidate=await d.deps.generate(job);
  const openingTask=candidate.bundle.tasks[0];
  openingTask.support='independent';
  openingTask.prompt='חשבו ממוצע בעצמכם ללא הסבר.';
  if (practiceIndex>0) candidate.bundle.slides[0].blocks[0].text='כדי למצוא ממוצע מחברים את הערכים ומחלקים במספרם. לדוגמה: (2+4)/2=3.';
  candidate.bundle.slides[practiceIndex].taskId=standalone ? null : openingTask.id;
  candidate.bundle.slides[practiceIndex].prompt=standalone ? 'על התלמיד לחשב את הממוצע.' : openingTask.prompt;
  candidate.version=hash(JSON.stringify(candidate.bundle));
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?")
   .run(JSON.stringify(candidate),job.id);
  const result=prepareReviewedNativeLesson(job,d.deps); // The independent reviewer returns pass in every case.
  if(shouldPass)assert.equal((await result).validation.status,'pass');
  else {
   await assert.rejects(result,/native_review_blocked/);
   assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation,undefined);
  }
 }
});

test('naming a missing prerequisite cannot authorize independent practice on any lesson surface',async t=>{
 const standalonePrompts = new Map([
  ['standalone slide prompt','חשבו את הממוצע בעצמכם.'],
  ['standalone calculation directive','יש לחשב את הממוצע.'],
  ['instruction addressed to the learner','על התלמיד לחשב את הממוצע.'],
  ['instruction with an intervening phrase','בשלב הבא מתבקשת כל קבוצה לחשב את הממוצע.'],
 ]);
 for(const surface of ['slide',...standalonePrompts.keys(),'incomplete mean procedure','unlinked task','homework','game']) await t.test(surface,async()=>{
  const job=booking({request:'אחוזים',priorKnowledge:'אינו מבין ממוצע'});
  const d=dependencies(),candidate=await d.deps.generate(job);
  const deck=candidate.bundle;
  deck.slides[0].blocks[0].text='ממוצע';
  deck.slides[0].presenterNotes.explanation='ממוצע';
  const prompt='חשבו את הממוצע.';
  if(standalonePrompts.has(surface)) {
   assert.equal(deck.slides[0].taskId,null);
   deck.slides[0].prompt=standalonePrompts.get(surface);
  } else if(surface==='incomplete mean procedure') {
   deck.slides[0].blocks[0].text='כדי למצוא ממוצע מחברים את הערכים.';
   deck.slides[1].taskId=deck.tasks[0].id;
   deck.tasks[0].prompt=prompt;
  } else if(surface==='slide') {
   deck.slides[1].taskId=deck.tasks[0].id;
   deck.tasks[0].prompt=prompt;
  } else if(surface==='unlinked task') {
   deck.tasks.push({...deck.tasks[0],id:'unlinked-mean',prompt});
  } else if(surface==='homework') deck.homework[0].prompt=prompt;
  else deck.games[0].rounds[0].prompt=prompt;
  candidate.version=hash(JSON.stringify(deck));
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?")
   .run(JSON.stringify(candidate),job.id);
  await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_blocked/);
  assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.validation,undefined);
 });
});

test('sealed receipts from all three earlier context formats survive without resending private findings',async()=>{
 for(const format of ['full-brief','booking','ordered-terms','pre-evidence']){
  const job=booking(),d=dependencies(),first=await prepareReviewedNativeLesson(job,d.deps);
  const snap=J.getNativeLessonJob(job.bookingId).snapshot;
  const finding={target:'PRIVATE_TARGET',severity:'major',issue:'PRIVATE_ISSUE',requestedChange:'PRIVATE_CHANGE'};
  snap.reviewRepair={count:1,parentVersion:hash('historical parent'),findings:[finding]};
  const context=format==='full-brief'?{brief:snap.brief,acceptedGuidance:snap.authoringPolicy??null}:{subject:'מתמטיקה',level:'3 יחידות',durationMin:90};
  const {severity,target,issue,requestedChange}=finding;
  snap.validationBinding.contextHash=hash(JSON.stringify({context,feedback:format==='full-brief'?[finding]:[{severity,target,issue,requestedChange}]}));
  if(format==='ordered-terms'){
   const alignment={goal:['area','percentages'],priorKnowledge:['knows','mean','struggles','percentages'],goalConcepts:['area','percentages'],priorInterpretable:true};
   snap.validationBinding.contextHash=hash(JSON.stringify({context:{...context,alignment,failedChecks:[]},feedback:[{section:'lesson'}],request:snap.brief.request,priorKnowledge:snap.brief.priorKnowledge,findings:[finding]}));
  }
  if(format==='pre-evidence'){
   const {tutorAlignment}=await import('../../src/lib/server/native-learning/review-alignment.ts');
   snap.validationBinding.contextHash=hash(JSON.stringify({context:{...context,alignment:tutorAlignment(snap.brief),failedChecks:[]},feedback:[{section:'lesson'}],request:snap.brief.request,priorKnowledge:snap.brief.priorKnowledge,findings:[finding]}));
  }
  handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snap),job.id);
  J.cacheNativePublication({bookingId:job.bookingId,attempt:job.attempts,publication:{sourceVersion:first.version,receipt:{sourceHash:hash('sealed')},archiveId:'fixture'}});
  const retained=await prepareReviewedNativeLesson(job,{...d.deps,review:()=>assert.fail('sealed receipt sent for review')});
  assert.deepEqual(retained.validation,snap.validation);
  assert.equal(d.counts().rendered,1);
 }
});

test('sealed publication resumes with its original hypothesis-era receipt and rejects a modified pin',async()=>{
 const job=booking(),d=dependencies(),first=await prepareReviewedNativeLesson(job,d.deps);
 const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;
 const text='# זיכרון למידה (למורה ולבודק)\n## השערות שטרם אושרו — לא לשימוש כעובדה\n- LEGACY_PIN (הכנת שיעור · 2026-12-01 · #9001)';
 snapshot.studentMemory={text,hash:hash(text),itemIds:[9001]};
 const submitted=nativeReviewSubmission(snapshot,first);
 assert.notEqual(submitted.historicalContextHash,submitted.contextHash);
 snapshot.validationBinding.contextHash=submitted.historicalContextHash;
 const save=handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?');
 save.run(JSON.stringify(snapshot),job.id);
 J.cacheNativePublication({bookingId:job.bookingId,attempt:job.attempts,publication:{sourceVersion:first.version,receipt:{sourceHash:hash('sealed')},archiveId:'fixture'}});
 const noModelOrRender={
  generate:()=>assert.fail('sealed creator'),
  render:()=>assert.fail('sealed render'),
  review:()=>assert.fail('sealed reviewer'),
 };

 const retained=await prepareReviewedNativeLesson(J.getNativeLessonJob(job.bookingId),noModelOrRender);
 assert.deepEqual(retained.validation,first.validation);
 assert.deepEqual(J.getNativeLessonJob(job.bookingId).snapshot,snapshot);

 const changed=text.replace('LEGACY_PIN','CHANGED_PIN');
 snapshot.studentMemory={...snapshot.studentMemory,text:changed,hash:hash(changed)};
 save.run(JSON.stringify(snapshot),job.id);
 await assert.rejects(prepareReviewedNativeLesson(J.getNativeLessonJob(job.bookingId),noModelOrRender),/native_review_blocked/);
});

test('natural Hebrew retains instructional scope, grammatical polarity, and prerequisite qualifiers',async()=>{
 const {tutorAlignment}=await import('../../src/lib/server/native-learning/review-alignment.ts');
 const parse=(request,priorKnowledge)=>tutorAlignment({readiness:'tutor-reported',request,priorKnowledge});
 assert.deepEqual(parse('תרגול פונקציות','מכיר גרפים בסיסיים'),{
  goal:{status:'verified',clauses:[{action:'practice',concept:'functions'}]},
  priorKnowledge:{status:'verified',clauses:[{action:'familiar-with',concept:'graphs',qualifier:'basic'}]}
 });
 assert.deepEqual(parse('להבין שטחים בעקומה','אֵינוֹ מֵבִין מְמוּצָע, אבל מבין אחוזים').priorKnowledge,
  {status:'verified',clauses:[{action:'not-understood',concept:'mean'},{action:'knows',concept:'percentages'}]});
});

test('the grade 7 branch and singular first-degree equation name share one goal',async()=>{
 const {parseGoal}=await import('../../src/lib/server/native-learning/review-alignment.ts');
 for(const text of ['משוואה ממעלה ראשונה','משוואות ממעלה ראשונה']){
  assert.deepEqual(parseGoal(text),{status:'verified',clauses:[{action:'teach',concept:'linear equations'}]});
 }
 assert.deepEqual(parseGoal('משוואות'),{status:'verified',clauses:[{action:'teach',concept:'equations'}]});
 assert.equal(parseGoal('להבין שטחים בעקומה ואחוזים').status,'ambiguous');
 assert.equal(parseGoal('הבן שלי מתקשה במשוואות ממעלה ראשונה ורוצה להתכונן למבחן').status,'unsupported');
});

test('grades 8 and 9 keep their equations goals',async()=>{
 const {parseGoal}=await import('../../src/lib/server/native-learning/review-alignment.ts');
 for(const [text,concept] of [
  ['משוואות ואי שוויונות','משוואות ואי שוויונות'],
  ['מערכת של שתי משוואות ממעלה ראשונה','מערכת של שתי משוואות ממעלה ראשונה'],
  ['משוואות','equations'],
  ['נוסחת השורשים','נוסחת השורשים'],
 ]){
  assert.deepEqual(parseGoal(text),{status:'verified',clauses:[{action:'teach',concept}]});
 }
});

test('unsupported fragments and ambiguous polarity block the entire alignment before external review',async()=>{
 const {tutorAlignment}=await import('../../src/lib/server/native-learning/review-alignment.ts');
 const job=booking(),d=dependencies();await d.deps.generate(job);
 for(const [field,text,status] of [
  ['request','אחוזים וגם PRIVATE_GOAL','unsupported'],
  ['priorKnowledge','מבין ממוצע אבל PRIVATE_PRIOR','unsupported'],
  ['priorKnowledge','אולי מבין ממוצע','unsupported'],
  ['priorKnowledge','אינו מבין ממוצע ואחוזים','ambiguous'],
  ['priorKnowledge','מבין ממוצע אבל אינו מבין ממוצע','ambiguous'],
  ['request','אחוזים / שברים','unsupported'],
 ]){
  const brief={...job.snapshot.brief,[field]:text};
  const result=tutorAlignment(brief);
  assert.deepEqual(result[field==='request'?'goal':'priorKnowledge'],{status});
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief',json(?)) WHERE id=?").run(JSON.stringify(brief),job.id);
  await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_blocked/);
 }
 assert.deepEqual(d.counts(),{authored:1,rendered:0,reviewed:0});
});

test('links in a schema-allowed nested text field and extra metadata both stop before rendering or reviewing',async()=>{
 const job=booking(),d=dependencies(),candidate=await d.deps.generate(job);
 const notes=candidate.bundle.slides[0].presenterNotes;
 const initial=notes.explanation,originalTitle=candidate.bundle.title;
 assert.equal(typeof initial,'string');
 // Positive control: the exact same schema path accepts ordinary Hebrew and maths.
 notes.explanation='דוגמה: היחס הוא 3:2.';
 const persist=()=>{
  candidate.version=hash(JSON.stringify(candidate.bundle));
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?").run(JSON.stringify(candidate),job.id);
 };
 persist();await prepareReviewedNativeLesson(job,d.deps);
 const rejected=dependencies();
 for(const link of ['https://private.invalid/material','//private.invalid/material','//intranet/path',
  'mailto:tutor@example.invalid','tel:+15550100','urn:example:private','data:text/plain,secret',
  'custom+lesson:v1','file:/private/lesson','www.private.invalid','［／／intranet/path］','mailto%3Aprivate','&#47;&#47;intranet']){
  for(const [object,key] of [[notes,'explanation'],[candidate.bundle,'title']]){
   object[key]='עיינו בחומר ('+link+')';persist();
   await assert.rejects(prepareReviewedNativeLesson(job,rejected.deps),/native_review_input/,link);
   notes.explanation=initial;candidate.bundle.title=originalTitle;
  }
 }
 notes.explanation=initial;notes.privateMetadata={name:'Synthetic name'};persist();
 await assert.rejects(prepareReviewedNativeLesson(job,rejected.deps),/native_review_input/);
 assert.deepEqual(rejected.counts(),{authored:0,rendered:0,reviewed:0});
});

test('authoring persists bounded diagnostics for both rejected Codex outputs after the job fails',async t=>{
 const job=booking();
 const invalid=visualDeckFixture();
 invalid.slides[0].blocks[0].type='equation';
 invalid.slides[0].blocks[0].text='\\privateFormula{private-lesson-body}';
 invalid.tasks[0].prompt='';
 invalid.tasks[0].hints=[];
 for(const game of invalid.games)for(const round of game.rounds)round.hints=[];
 const dir=await mkdtemp(join(tmpdir(),'native-rejected-output-'));
 const previousEnv={CODEX_BIN:process.env.CODEX_BIN,CODEX_HOME:process.env.CODEX_HOME};
 t.after(async()=>{
  for(const [key,value] of Object.entries(previousEnv)){
   if(value===undefined)delete process.env[key];
   else process.env[key]=value;
  }
  await rm(dir,{recursive:true,force:true});
 });
 const cli=join(dir,'codex-stub.mjs');
 await writeFile(cli,[
  '#!/usr/bin/env node',
  "import {copyFileSync} from 'node:fs';",
  'for await (const chunk of process.stdin) {}',
  "copyFileSync(new URL('./candidate.json',import.meta.url),process.argv[process.argv.indexOf('-o')+1]);",
 ].join('\n'),{mode:0o700});
 await writeFile(join(dir,'candidate.json'),JSON.stringify(invalid));
 process.env.CODEX_BIN=cli;
 process.env.CODEX_HOME=dir;
 const model='gpt-5.6-terra',cliVersion='codex-cli 0.149.0';
 await assert.rejects(authorNativeLesson(job,undefined,()=>({model,cliVersion})),error=>error.kind==='bad-output');
 const failed=J.failNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,code:'bad-output'});
 assert.equal(failed.state,'failed');
 const record=J.getNativeLessonJob(job.bookingId).snapshot.authoringDiagnostics;
 assert.equal(record.jobAttempt,job.attempts);
 assert.deepEqual(record.rejections.map(item=>item.attempt),[1,2]);
 for(const item of record.rejections){
  assert.equal(item.model,model);
  assert.equal(item.cliVersion,cliVersion);
  assert.equal(item.phase,'initial');
  assert.ok(Number.isInteger(item.elapsedMs)&&item.elapsedMs>=0);
  assert.equal(item.diagnostic.kind,'lesson_contract');
  const findings=item.diagnostic.violations;
  assert.equal(findings.length,20);
  assert.ok(findings.every(f=>f.reason.length<=160&&f.path.length<=160));
  assert.deepEqual(findings.slice(0,3),[
   {rule:'slide_formula',path:'slides[0].blocks[0].text',reason:'KaTeX ParseError: invalid or unsupported TeX'},
   {rule:'task_field',path:'tasks[0].prompt',reason:'Text is required'},
   {rule:'task_hints',path:'tasks[0].hints',reason:'Expected 1–3 hints'},
  ]);
 }
 const serialized=JSON.stringify(record);
 assert.doesNotMatch(serialized,/private-|privateFormula|received|KaTeX parse error:/);
 assert.ok(!serialized.includes(job.snapshot.brief.request)&&!serialized.includes(job.snapshot.brief.priorKnowledge));
});

test('an expired generation lease cannot write authoring diagnostics',async()=>{
 const stale=booking();
 await assert.rejects(authorNativeLesson(stale,async({onRejected})=>{
  handle().prepare("UPDATE native_lesson_jobs SET lease_until='2000-01-01' WHERE id=?").run(stale.id);
  await onRejected({attempt:1,elapsedMs:42,diagnostic:{kind:'empty_output',path:'$',reason:'Return a nonempty JSON object'},issues:[],response:''});
  assert.fail('expired lease accepted a diagnostic');
 },()=>({model:'fixture',cliVersion:'fixture'})),/paused/);
 assert.equal(J.getNativeLessonJob(stale.bookingId).snapshot.authoringDiagnostics,undefined);
});

test('a rejected review repair keeps the initial rejections from the same lease',async()=>{
 const job=booking(),d=dependencies();
 await assert.rejects(prepareReviewedNativeLesson(job,{
  ...d.deps,review:async input=>report(input,'revise'),
  generate:(current,feedback)=>authorNativeLesson(current,async({onRejected})=>{
   await onRejected({attempt:1,elapsedMs:25,diagnostic:{kind:'empty_output',path:'$',reason:'Return a nonempty JSON object'},issues:[],response:''});
   if(feedback)throw Object.assign(Error('bad-output'),{kind:'bad-output'});
   return visualDeckFixture();
  },()=>({model:'fixture',cliVersion:'codex-cli 0.149.0'}),feedback),
 }),/bad-output/);
 const {rejections}=J.getNativeLessonJob(job.bookingId).snapshot.authoringDiagnostics;
 assert.deepEqual(rejections.map(({phase,attempt})=>[phase,attempt]),[['initial',1],['review-repair',1]]);
});

test('a quota refusal during repair preserves the reviewed parent and permits a later repair', async t => {
 t.mock.timers.enable({apis:['Date'],now:Date.UTC(2027,0,1)});
 const job=booking(),d=dependencies();
 const quota=Object.assign(new Error('quota exhausted'),{kind:'engine-quota'});
 const interrupted={...d.deps,review:async input=>report(input,'revise'),
  generate:(current,feedback)=>feedback
   ? authorNativeLesson(current,async()=>{throw quota;},()=>({model:'same-model',cliVersion:'fixture'}),feedback)
   : d.deps.generate(current)};
 await assert.rejects(prepareReviewedNativeLesson(job,interrupted),e=>e===quota);
 const reset=new Date(Date.now()+3600_000).toISOString();
 const failure=J.failNativeLessonJob({bookingId:job.bookingId,attempt:job.attempts,code:'engine-quota',quota:{reset,lessonStart:job.snapshot.start}});
 assert.equal(failure.retryAt,reset);
 assert.equal(failure.snapshot.reviewRepair,undefined);
 assert.equal(failure.snapshot.validation.contentHash,failure.snapshot.authored.version);
 assert.equal(J.claimNativeLessonJob({bookingId:job.bookingId}),null);
 t.mock.timers.tick(3600_001);
 const resumed=J.claimNativeLessonJob({bookingId:job.bookingId});
 const result=await prepareReviewedNativeLesson(resumed,d.deps);
 assert.equal(result.validation.status,'pass');
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair.count,1);
});

test('booking context selects track and plan focus for each role and stores compiler lineage', async t => {
 const {createPlan}=await import('../../src/lib/server/plans/store.ts');
 const {templateById}=await import('../../src/lib/server/plans/templates.ts');
 const {compileRunFolder}=await import('../../src/lib/server/native-learning/run-folder.ts');
 const {reviewNativeCandidate}=await import('../../src/lib/server/native-learning/validation.ts');
 const {mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {selectRules}=await import('../../src/lib/server/learning-feedback/rules.ts');
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
 function approve(label, metadata) {
  const {fileId}=F.registerFeedbackArtifact({fileId:'scoped-policy-'+label,title:'Synthetic',mimeType:'application/vnd.google-apps.presentation',kind:'slides',sourceVersion:'v1'});
  F.ingestFeedbackComments(fileId,[{id:'fixture',content:'Synthetic suggestion'}]);
  const queued=F.queueFeedbackReview(fileId,'revision',hash(label));
  const claimed=F.claimFeedbackReview({id:queued.id});
  F.completeFeedbackReview({id:claimed.id,attempt:claimed.attempts,proposal:{patches:[],summary:label,policySuggestion:label,...metadata},validation:{status:'pass'}});
  const applying=F.beginFeedbackApply({id:claimed.id,sourceRevision:'revision',contentHash:hash(label)});
  F.finishFeedbackApply({id:applying.id,attempt:applying.attempts,result:{verified:true}});
  approveReplayedRule(applying.id);
  t.after(()=>F.revokeFeedbackPolicy(applying.id));
  return F.listFeedbackPolicies().find(rule=>rule.runId===applying.id).id;
 }
 const generator=approve('GENERATOR_SCOPED_FIXTURE',{level:2,scopeKey:'math-3u:stats.normal',target:'generator',artifactType:'slides'});
 const both=approve('BOTH_SCOPED_FIXTURE',{level:4,scopeKey:'math',target:'both'});
 const reviewer=approve('REVIEWER_SCOPED_FIXTURE',{level:3,scopeKey:'math-3u',target:'reviewer',artifactType:'homework'});
 approve('CHAT_SCOPED_FIXTURE',{level:5,scopeKey:null,artifactType:'chat'});
 const original=booking();
 createPlan({studentId:original.studentId,enrollmentId:original.snapshot.enrollmentId,template:templateById('math-3u'),
  goal:'Synthetic',focus:'stats.normal.curve'});
 const job=retry(original);
 assert.ok(selectRules({templateId:'math-3u',skillKeys:['stats.normal.curve'],subject:'math',artifactType:'slides',role:'generator'}).some(rule=>rule.id===generator));
 const directory=await mkdtemp(join(tmpdir(),'native-guidance-integration-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 let generation;
 let lateApproved=false;
 const d=dependencies({
  generate:current=>authorNativeLesson(current,async input=>{
   generation=await compileRunFolder(directory,{context:input.ruleContext,rules:input.rules});
   input.onRunFolder(generation);
   const contents=await readFile(join(directory,'AGENTS.md'),'utf8');
   assert.match(contents,/\[slides\] GENERATOR_SCOPED_FIXTURE/);
   assert.doesNotMatch(contents,/REVIEWER_SCOPED_FIXTURE|CHAT_SCOPED_FIXTURE/);
   return visualDeckFixture();
  },()=>({model:'fixture',cliVersion:'fixture'})),
  render:async(_bundle,dir)=>{
   if(!lateApproved){
    approve('LATE_REVIEWER_FIXTURE',{level:3,scopeKey:'math-3u',target:'reviewer'});
    lateApproved=true;
   }
   const path=join(dir,'slide.png');await writeFile(path,png);
   return [{name:'slide.png',path,sha256:hash(png)}];
  },
  review:input=>reviewNativeCandidate(input,{run:async({directory})=>{
   const contents=await readFile(join(directory,'AGENTS.md'),'utf8');
   assert.match(contents,/\[homework\] REVIEWER_SCOPED_FIXTURE/);
   assert.match(contents,/BOTH_SCOPED_FIXTURE/);
   assert.doesNotMatch(contents,/GENERATOR_SCOPED_FIXTURE|CHAT_SCOPED_FIXTURE|LATE_REVIEWER_FIXTURE/);
   const {status,findings,checks,reviewedImages}=report(input);
   return {status,findings,checks,reviewedImages};
  }}),
 });
 await prepareReviewedNativeLesson(job,d.deps);
 const saved=J.getNativeLessonJob(job.bookingId).snapshot;
 assert.deepEqual(saved.authored.feedbackPolicyIds,generation.policyIds);
 assert.ok(saved.authoringPolicy.rules.some(rule=>rule.id===generator));
 assert.ok(!saved.authoringPolicy.rules.some(rule=>rule.id===reviewer));
 assert.deepEqual(saved.reviewerPolicy.rules.map(rule=>rule.id),[both,reviewer]);
 assert.ok(saved.authored.feedbackPolicyIds.includes(generator));
 assert.equal(saved.authored.runFolderHash,generation.hash);
 assert.ok(saved.validation.feedbackPolicyIds.includes(reviewer));
 assert.ok(saved.validation.feedbackPolicyIds.includes(both));
 assert.ok(!saved.validation.feedbackPolicyIds.includes(generator));
 assert.deepEqual(saved.validationBinding.feedbackPolicyIds,saved.validation.feedbackPolicyIds);
});

test('authoring checks compiled UTF-8 bytes before invoking the engine',async()=>{
 const job=booking();
 const ids=Array.from({length:18},(_,i)=>acceptedPolicyProposal('א'.repeat(895)+i));
 const insert=handle().prepare('INSERT INTO learning_feedback_policies(run_id,guidance,created_at) VALUES(?,?,?)');
 ids.forEach((id,i)=>insert.run(id,'א'.repeat(895)+i,new Date().toISOString()));
 try{
  await assert.rejects(authorNativeLesson(job,async()=>{throw Error('unexpected model call');},()=>{throw Error('unexpected engine lookup');}),/native_feedback_policy_limit/);
 }finally{
  for(const id of ids)F.revokeFeedbackPolicy(id);
 }
});

function acceptedPolicyProposal(rule,metadata={}){
 const fileId='pinned-policy-'+(++serial);
 F.registerFeedbackArtifact({fileId,title:'Synthetic',mimeType:'application/vnd.google-apps.presentation',kind:'slides',sourceVersion:'policy-source'});
 F.ingestFeedbackComments(fileId,[{id:'comment',content:'Use a concrete bridge.'}]);
 const queued=F.queueFeedbackReview(fileId,'source-revision',hash('content'));
 const claimed=F.claimFeedbackReview({id:queued.id});
 F.completeFeedbackReview({id:claimed.id,attempt:claimed.attempts,proposal:{patches:[],summary:'Clarified bridge',policySuggestion:rule,...metadata},validation:{status:'pass'}});
 const applying=F.beginFeedbackApply({id:claimed.id,sourceRevision:'source-revision',contentHash:hash('content')});
 F.finishFeedbackApply({id:applying.id,attempt:applying.attempts,result:{verified:true}});
 return applying.id;
}

test('changed general guidance invalidates both saved unpublished verdicts',async()=>{
 for(const status of ['pass','blocked']){
  const job=booking(),d=dependencies();
  d.deps.review=async input=>({...report(input,status),runFolderHash:hash(JSON.stringify([['AGENTS.md','# Previous general teaching guidance\n']]))});
  if(status==='pass')await prepareReviewedNativeLesson(job,d.deps);
  else await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_review_blocked/);
  const savedHash=J.getNativeLessonJob(job.bookingId).snapshot.validationBinding.runFolderHash;
  const retryJob=retry(job);
  d.deps.review=async input=>({...report(input),runFolderHash:(await compileRunFolder(d.dirs.at(-1),{rules:input.rules,context:input.ruleContext})).hash});
  const result=await prepareReviewedNativeLesson(retryJob,d.deps);
  assert.equal(result.validation.status,'pass');
  assert.notEqual(result.validation.runFolderHash,savedHash);
  assert.equal(d.counts().authored,1);
  assert.equal(d.counts().rendered,2);
  await prepareReviewedNativeLesson(retryJob,d.deps);
  assert.equal(d.counts().rendered,2);
 }
});

test('revocation re-pins the affected unpublished candidate on its next attempt and preserves repair history',async()=>{
 const job=booking(),d=dependencies(),rule='PINNED_BRIDGE_TO_REVOKE';
 const id=acceptedPolicyProposal(rule);
 approveReplayedRule(id);
 let reviews=0;
 d.deps.review=async input=>report(input,reviews++===0?'revise':'pass');
 await prepareReviewedNativeLesson(job,d.deps);
 const before=J.getNativeLessonJob(job.bookingId);
 assert.ok(before.snapshot.authoringPolicy.rules.some(entry=>entry.guidance===rule));
 F.revokeFeedbackPolicy(id);
 assert.equal(J.getNativeLessonJob(job.bookingId).attempts,job.attempts);
 d.deps.review=async input=>{
  assert.ok(!input.rules.some(entry=>entry.guidance===rule));
  return report(input);
 };
 const restarted=retry(job);
 await prepareReviewedNativeLesson(restarted,d.deps);
 const after=J.getNativeLessonJob(job.bookingId);
 assert.equal(d.counts().authored,3);
 assert.ok(!after.snapshot.authoringPolicy.rules.some(entry=>entry.guidance===rule));
 assert.deepEqual(after.snapshot.reviewRepair,before.snapshot.reviewRepair);
 assert.deepEqual(after.snapshot.authoredParent,before.snapshot.authoredParent);
 assert.equal(after.attempts,job.attempts+1);
});


function approveFixture(t,rule,metadata){
 const runId=acceptedPolicyProposal(rule,metadata);
 approveReplayedRule(runId);
 t.after(()=>F.revokeFeedbackPolicy(runId));
 return {runId,policyId:F.listFeedbackPolicies().find(entry=>entry.runId===runId).id};
}

test('slide repair uses the original pin after approval and preserves untouched policy IDs',async t=>{
 const slides=approveFixture(t,'PINNED_SLIDES',{artifactType:'slides'});
 const homework=approveFixture(t,'PINNED_HOMEWORK',{artifactType:'homework'});
 const game=approveFixture(t,'PINNED_GAME',{artifactType:'game'});
 const job=booking(),d=dependencies();
 d.deps.generate=(current,feedback)=>authorNativeLesson(current,async input=>{
  const ids=input.rules.map(rule=>rule.id);
  input.onRunFolder({hash:hash(JSON.stringify(ids)),policyIds:ids});
  const bundle=visualDeckFixture();
  if(feedback){
   assert.deepEqual(ids,[slides.policyId]);
   bundle.slides[1].presenterNotes.transition='עכשיו נעבור לתרגול.';
  }
  return bundle;
 },()=>({model:'fixture',cliVersion:'fixture'}),feedback);
 let reviews=0;
 d.deps.review=async input=>{
  if(reviews++)return report(input);
  F.revokeFeedbackPolicy(slides.runId);
  approveFixture(t,'LATE_SLIDES',{artifactType:'slides'});
  const result=report(input,'revise');
  result.findings[0].target='slide-2';
  return result;
 };
 const result=await prepareReviewedNativeLesson(job,d.deps);
 assert.ok(result.feedbackPolicyIds.includes(slides.policyId));
 assert.ok(result.feedbackPolicyIds.includes(homework.policyId));
 assert.ok(result.feedbackPolicyIds.includes(game.policyId));
 assert.equal(result.runFolderHash,hash(JSON.stringify([slides.policyId])));
});

test('reviewer revocation invalidates only the reviewer receipt',async t=>{
 const revoked=approveFixture(t,'REVIEWER_REVOKED',{target:'reviewer'});
 const untouched=approveFixture(t,'GENERATOR_KEPT',{target:'generator'});
 const job=booking(),d=dependencies();
 const {teachingGuidanceHash}=await import('../../src/lib/server/native-learning/run-folder.ts');
 d.deps.review=async input=>({...report(input),runFolderHash:teachingGuidanceHash(input.ruleContext,input.rules),
  feedbackPolicyIds:input.rules.map(rule=>rule.id)});
 const first=await prepareReviewedNativeLesson(job,d.deps);
 assert.ok(first.validation.feedbackPolicyIds.includes(revoked.policyId));
 assert.ok(!first.validation.feedbackPolicyIds.includes(untouched.policyId));
 F.revokeFeedbackPolicy(revoked.runId);
 const late=approveFixture(t,'REVIEWER_LATE',{target:'reviewer'});
 const restarted=retry(job);
 const second=await prepareReviewedNativeLesson(restarted,d.deps);
 assert.equal(second.version,first.version);
 assert.equal(second.rulesHash,first.rulesHash);
 assert.equal(d.counts().authored,1);
 assert.equal(d.counts().rendered,2);
 assert.notEqual(second.validation.runFolderHash,first.validation.runFolderHash);
 assert.ok(!second.validation.feedbackPolicyIds.includes(revoked.policyId));
 assert.ok(!second.validation.feedbackPolicyIds.includes(late.policyId));
 await prepareReviewedNativeLesson(restarted,d.deps);
 assert.equal(d.counts().rendered,2);
});

test('generator rules hash changes only with selected instruction content',async t=>{
 const a=booking(),b=booking();
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.targetSkillKeys',json(?)) WHERE id=?")
  .run(JSON.stringify(['stats.normal.curve']),b.id);
 const d=dependencies();
 const before=await d.deps.generate(a);
 approveFixture(t,'REVIEWER_ONLY_DIGEST',{target:'reviewer'});
 const after=await d.deps.generate(b);
 const pinnedA=J.getNativeLessonJob(a.bookingId).snapshot.authoringPolicy;
 const pinnedB=J.getNativeLessonJob(b.bookingId).snapshot.authoringPolicy;
 assert.notDeepEqual(pinnedA.context.skillKeys,pinnedB.context.skillKeys);
 assert.equal(before.rulesHash,after.rulesHash);
});

test('legacy guidance is pinned for repair and excluded from the review instruction layer',async()=>{
 const job=booking(),d=dependencies();
 const candidate=await d.deps.generate(job);
 const policy={hash:hash('legacy policy'),guidance:['LEGACY_GENERATOR_GUIDANCE']};
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authoringPolicy',json(?)) WHERE id=?")
  .run(JSON.stringify(policy),job.id);
 let reviews=0;
 d.deps.review=async input=>{
  assert.deepEqual(input.rules,[]);
  return report(input,reviews++===0?'revise':'pass');
 };
 d.deps.generate=(current,feedback)=>authorNativeLesson(current,async input=>{
  assert.deepEqual(input.rules.map(rule=>rule.guidance),policy.guidance);
  const bundle=visualDeckFixture();
  bundle.title+=' · מתוקן';
  return bundle;
 },()=>({model:'fixture',cliVersion:'fixture'}),feedback);
 const result=await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(result.feedbackPolicyHash,policy.hash);
 assert.equal(result.rulesHash,hash(JSON.stringify({base:(await import('../../src/lib/learning/deck/rules.ts')).visualAuthoringRules({
  ...job.snapshot.brief,request:job.snapshot.brief.request+'\nתקנו את ממצאי הבדיקה העצמאית שבהיסטוריה. שמרו על מטרת השיעור והרמה. הפיקו חבילה מלאה ומתוקנת.'
 }),acceptedFeedback:policy})));
 assert.notEqual(result.version,candidate.version);
});

test('a known quota block refuses repair before reserving its slot',async t=>{
 const {noteEngineSuccess}=await import('../../src/lib/server/lesson/engine-health.ts');
 t.after(()=>noteEngineSuccess('codex'));
 const job=booking(),d=dependencies();
 d.deps.review=async input=>{
  handle().prepare('INSERT OR REPLACE INTO engine_status(engine,kind,until,at) VALUES(?,?,?,?)')
   .run('codex','engine-quota',new Date(Date.now()+1800_000).toISOString(),new Date().toISOString());
  return report(input,'revise');
 };
 await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/engine-quota/);
 assert.equal(d.counts().authored,1);
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair,undefined);
});

test('combined policy budget refuses repair before reserving its slot',async()=>{
 const job=booking(),d=dependencies();
 const rules=Array.from({length:18},(_,i)=>({
  id:i+1,runId:i+1,guidance:'א'.repeat(900)+i,level:4,scopeKey:'math',target:'generator',artifactType:'slides',revokedAt:null,
 }));
 d.deps.review=async input=>{
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authoringPolicy.rules',json(?)) WHERE id=?")
   .run(JSON.stringify(rules),job.id);
  return report(input,'revise');
 };
 await assert.rejects(prepareReviewedNativeLesson(job,d.deps),/native_feedback_policy_limit/);
 assert.equal(d.counts().authored,1);
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair,undefined);
});

test('creator, reviewer and repair share the pinned tutor memory after a live update',async()=>{
 const job=booking(),d=dependencies();
 const {seedMemory}=await import('./student-memory-seed.mjs');
 const store=await import('../../src/lib/server/student-memory/store.ts');
 const seed=(studentId,text)=>seedMemory(handle,store,{studentId,text,sourceRef:'fixture:'+text});
 seed(job.studentId,'Synthetic fraction strategy');
 seedMemory(handle,store,{studentId:job.studentId,tier:'confirmed',section:'tutor-private',
  sourceKind:'plan',sourceRef:'plan-event:21',text:'Synthetic plan evidence with a tutor note'});
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.observations',json(?)) WHERE id=?")
  .run(JSON.stringify([{eventId:21,kind:'status',topic:'Fractions',status:'with_help',at:new Date().toISOString()}]),job.id);
 seed(booking().studentId,'Other learner strategy');
 const factual=store.compileStudentMemory(job.studentId,'tutor');
 const legacyText=factual.text+'\n## השערות שטרם אושרו — לא לשימוש כעובדה\n- LEGACY_HYPOTHESIS (הכנת שיעור · 2026-12-01 · #9003)\n(2 פריטים ישנים יותר הושמטו מהסיכום)';
 const legacyPin={text:legacyText,hash:hash(legacyText),itemIds:[...factual.itemIds,9003],
  sources:[...factual.sources,{kind:'generation',ref:'fixture-legacy'}]};
 assert.deepEqual(store.factualPinnedMemory(legacyPin).sources,factual.sources);
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.studentMemory',json(?)) WHERE id=?").run(JSON.stringify(legacyPin),job.id);
 let pinned,round=0;
 d.deps.generate=(current,feedback)=>authorNativeLesson(current,async({context})=>{
  const memory=context.history.find(item=>item.kind==='student-memory');
  assert.match(memory.text,/Synthetic fraction strategy/);
  assert.doesNotMatch(memory.text,/Other learner strategy|Later memory change|LEGACY_HYPOTHESIS/);
  assert.match(memory.text,/2 פריטים ישנים יותר הושמטו/);
  const bundle=visualDeckFixture();
  if(feedback){
   assert.deepEqual(memory,pinned);
   bundle.title+=' · מתוקן';
  }else{
   pinned=memory;
   seed(job.studentId,'Later memory change');
  }
  return bundle;
 },()=>({model:'same-model',cliVersion:'fixture'}),feedback);
 d.deps.review=async input=>{
  assert.equal(input.context.studentMemory,pinned.text);
  assert.match(input.context.studentMemory,/Synthetic plan evidence with a tutor note/);
  return report(input,round++===0?'revise':'pass');
 };
 const result=await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(round,2);
 assert.equal(result.memoryHash,pinned.hash);
 assert.deepEqual(J.getNativeLessonJob(job.bookingId).snapshot.studentMemory,legacyPin);
 assert.doesNotMatch(JSON.stringify(result.bundle),/Synthetic fraction strategy/);
});

test('an unpublished legacy draft receives a new independent review with pinned memory',async()=>{
 const job=booking(),d=dependencies();
 await prepareReviewedNativeLesson(job,d.deps);
 handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_remove(snapshot,'$.studentMemory','$.authored.memoryHash') WHERE id=?`).run(job.id);
 const {seedMemory}=await import('./student-memory-seed.mjs');
 const store=await import('../../src/lib/server/student-memory/store.ts');
 seedMemory(handle,store,{studentId:job.studentId,text:'Synthetic prior practice',tier:'measured',sourceKind:'native-result',sourceRef:'fixture'});
 const restarted=retry(job);
 d.deps.review=async input=>{
  assert.match(input.context.studentMemory,/Synthetic prior practice/);
  return report(input);
 };
 const result=await prepareReviewedNativeLesson(restarted,d.deps);
 assert.equal(result.validation.status,'pass');
 assert.equal(d.counts().authored,1);
 assert.equal(d.counts().rendered,2);
 assert.match(J.getNativeLessonJob(job.bookingId).snapshot.studentMemory.text,/Synthetic prior practice/);
});

test('pre-evidence hashes cannot reuse an unsealed verdict; sealed unknown receipts remain verbatim',async()=>{
 const {tutorAlignment}=await import('../../src/lib/server/native-learning/review-alignment.ts');
 for(const sealed of [false,true]){
  const job=booking(),d=dependencies(),first=await prepareReviewedNativeLesson(job,d.deps);
  const snap=J.getNativeLessonJob(job.bookingId).snapshot;
  if(sealed){snap.brief.readiness='unknown';snap.brief.bookingRequest={text:'אחוזים',source:'family-request',from:'parent',scope:'booking',at:'fixture'};delete snap.brief.request;delete snap.brief.priorKnowledge;}
  snap.validationBinding.contextHash=hash(JSON.stringify({context:{subject:'מתמטיקה',level:'3 יחידות',durationMin:90,alignment:tutorAlignment(snap.brief),failedChecks:[]},feedback:[],request:snap.brief.request,priorKnowledge:snap.brief.priorKnowledge,findings:[]}));
  const historical=structuredClone(snap);
  handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE id=?').run(JSON.stringify(snap),job.id);
  if(sealed)J.cacheNativePublication({bookingId:job.bookingId,attempt:job.attempts,publication:{sourceVersion:first.version,receipt:{sourceHash:hash('sealed')},archiveId:'fixture'}});
  await prepareReviewedNativeLesson(job,{...d.deps,...(sealed?{generate:()=>assert.fail('sealed creator'),render:()=>assert.fail('sealed render'),review:()=>assert.fail('sealed reviewer')}:{})});
  const after=J.getNativeLessonJob(job.bookingId).snapshot;
  if(sealed){assert.deepEqual(after,historical);assert.deepEqual(d.counts(),{authored:1,reviewed:1,rendered:1});}
  else{assert.equal(d.counts().reviewed,2);assert.notEqual(after.validationBinding.contextHash,historical.validationBinding.contextHash);}
 }
});

test('a changed pinned memory invalidates an unpublished saved verdict and the reviewer reads the new pin, not live memory',async()=>{
 const job=booking(),d=dependencies();
 const reviewed=[];
 d.deps.review=async input=>{reviewed.push(input.context.studentMemory);return report(input);};
 await prepareReviewedNativeLesson(job,d.deps);
 const first=J.getNativeLessonJob(job.bookingId).snapshot;
 assert.equal(first.validation.status,'pass');
 assert.deepEqual(d.counts(),{authored:1,reviewed:0,rendered:1});
 // Same pin: the saved verdict stands.
 await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(d.counts().rendered,1);
 const {proposeStudentMemory}=await import('../../src/lib/server/student-memory/index.ts');
 proposeStudentMemory({studentId:job.studentId,text:'LIVE_ONLY_MEMORY',sourceKind:'generation',sourceRef:'fixture'});
 const factualText='# זיכרון למידה (למורה ולבודק)\n- REPINNED_MEMORY';
 const legacyText=factualText+'\n## פרטי למורה · השערה שאושרה על ידי המורה\n- CONFIRMED_HYPOTHESIS (בדיקה · 2026-12-01 · #9002)\n## השערות שטרם אושרו — לא לשימוש כעובדה\n- [השערה, לא אושרה] PROPOSED_HYPOTHESIS (הכנת שיעור · 2026-12-01 · #9003)';
 const pin={text:legacyText,hash:hash(legacyText),itemIds:[9001,9002,9003]};
 handle().prepare(`UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.studentMemory',json(?)) WHERE id=?`).run(JSON.stringify(pin),job.id);
 await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(d.counts().authored,1,'the creator is not rerun');
 assert.equal(d.counts().rendered,2,'the saved verdict was invalidated and re-reviewed');
 assert.equal(reviewed.at(-1),factualText);
 assert.doesNotMatch(reviewed.join('\n'),/LIVE_ONLY_MEMORY/);
 assert.notEqual(J.getNativeLessonJob(job.bookingId).snapshot.validationBinding.contextHash,first.validationBinding.contextHash);
});

test('with no memory items the creator and reviewer receive no memory section and no memory instruction',async()=>{
 const job=booking(),d=dependencies();
 const family={source:'family-intake',studentId:job.studentId,grade:'כיתה י',bagrutUnits:3,schoolTopics:'אחוזים',difficulties:null,goals:'FAMILY_GOAL_KEPT',upcomingExamDate:null,upcomingExamNote:null};
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.familyReported',json(?)) WHERE id=?").run(JSON.stringify(family),job.id);
 d.deps.generate=current=>authorNativeLesson(current,async({context})=>{
  assert.equal(context.history.some(item=>item.kind==='student-memory'),false);
  assert.equal(context.preparationEvidence.familyReported.goals,'FAMILY_GOAL_KEPT','without memory the family report stays whole');
  return structuredClone(visualDeckFixture());
 },()=>({model:'same-model',cliVersion:'fixture'}));
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
 d.deps.render=async(_bundle,dir)=>{const path=join(dir,'slide.png');await writeFile(path,png);return [{name:'slide.png',path,sha256:hash(png)}];};
 const {reviewNativeCandidate}=await import('../../src/lib/server/native-learning/validation.ts');
 let prompts=0;
 d.deps.review=input=>{
  assert.equal(Object.hasOwn(input.context,'studentMemory'),false);
  return reviewNativeCandidate(input,{run:async({prompt})=>{
   prompts++;
   assert.doesNotMatch(prompt,/Student memory|studentMemory|זיכרון למידה/);
   const {status,findings,checks,reviewedImages}=report(input);
   return {status,findings,checks,reviewedImages};
  }});
 };
 const result=await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(prompts,1);
 assert.equal(result.validation.status,'pass');
 const pin=J.getNativeLessonJob(job.bookingId).snapshot.studentMemory;
 assert.deepEqual(pin.itemIds,[]);
 assert.equal(result.memoryHash,pin.hash,'the empty compile is still pinned and hashed');
});

test('the creator reads each fact once: pinned memory replaces the brief observations and family fields it already carries',async()=>{
 const job=booking(),d=dependencies();
 const {seedMemory}=await import('./student-memory-seed.mjs');
 const store=await import('../../src/lib/server/student-memory/store.ts');
 seedMemory(handle,store,{studentId:job.studentId,tier:'confirmed',section:'tutor-private',sourceKind:'plan',sourceRef:'plan-event:31',text:'DUPLICATED_PLAN_EVENT with a tutor note'});
 seedMemory(handle,store,{studentId:job.studentId,tier:'family',section:'tutor-private',sourceKind:'intake',sourceRef:'intake:goals',text:'מטרות לפי המשפחה: DUPLICATED_FAMILY_GOAL'});
 // A tutor note whose reference only looks like an intake field never suppresses the family report.
 seedMemory(handle,store,{studentId:job.studentId,tier:'confirmed',section:'tutor-private',sourceKind:'tutor',sourceRef:'intake:school-topics',text:'Tutor note'});
 const family={source:'family-intake',studentId:job.studentId,grade:'כיתה י',bagrutUnits:3,schoolTopics:'FAMILY_TOPICS_KEPT',difficulties:null,goals:'DUPLICATED_FAMILY_GOAL',upcomingExamDate:null,upcomingExamNote:null};
 const at=new Date().toISOString();
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.brief.familyReported',json(?),'$.brief.observations',json(?)) WHERE id=?")
  .run(JSON.stringify(family),JSON.stringify([{eventId:31,kind:'status',topic:'DUPLICATED_TOPIC',status:'with_help',at},{eventId:32,kind:'status',topic:'UNIQUE_TOPIC',status:'started',at}]),job.id);
 let rounds=0;
 d.deps.generate=(current,feedback)=>authorNativeLesson(current,async({context})=>{
  const memory=context.history.find(item=>item.kind==='student-memory');
  assert.match(memory.text,/DUPLICATED_PLAN_EVENT/);
  assert.match(memory.text,/DUPLICATED_FAMILY_GOAL/);
  const topics=context.history.filter(item=>item.kind==='status').map(item=>item.topic);
  assert.deepEqual(topics,['UNIQUE_TOPIC']);
  assert.equal(context.preparationEvidence.familyReported.goals,null);
  assert.equal(context.preparationEvidence.familyReported.schoolTopics,'FAMILY_TOPICS_KEPT');
  assert.equal(context.preparationEvidence.familyReported.grade,'כיתה י');
  const bundle=structuredClone(visualDeckFixture());
  if(feedback)bundle.title+=' · מתוקן';
  return bundle;
 },()=>({model:'same-model',cliVersion:'fixture'}),feedback);
 d.deps.review=async input=>{
  assert.match(input.context.studentMemory,/DUPLICATED_PLAN_EVENT/,'the reviewer still sees the plan evidence through memory');
  return report(input,rounds++===0?'revise':'pass');
 };
 await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(rounds,2,'the repair reads the same deduplicated context');
 const pin=J.getNativeLessonJob(job.bookingId).snapshot.studentMemory;
 assert.deepEqual(pin.sources.map(s=>s.ref).sort(),['intake:goals','intake:school-topics','plan-event:31']);
});

test('a legacy pin without sources leaves the creator context exactly as before',async()=>{
 const job=booking();
 const {bookingGenerationContext}=await import('../../src/lib/server/native-learning/authoring.ts');
 const brief={...J.getNativeLessonJob(job.bookingId).snapshot.brief,
  observations:[{eventId:31,kind:'status',topic:'T',status:'started',at:'2026-12-01T00:00:00Z'}],
  familyReported:{source:'family-intake',studentId:job.studentId,grade:null,bagrutUnits:null,schoolTopics:null,difficulties:null,goals:'G',upcomingExamDate:null,upcomingExamNote:null}};
 const legacy={text:'- old',hash:hash('- old'),itemIds:[1]};
 const context=bookingGenerationContext(brief,legacy);
 assert.deepEqual(context.history.filter(item=>item.kind==='status'),[{kind:'status',topic:'T',status:'started'}]);
 assert.equal(context.preparationEvidence.familyReported.goals,'G');
});

test('TeX row breaks reach review unchanged, while real links inside maths stay blocked',async()=>{
 const rows=String.raw`3(x-2)=9\\3x-6=9\\3x=15\\x=5`,system=String.raw`פתרו: \(\begin{cases}x+y=3\\x-y=1\end{cases}\)`;
 const spaced=String.raw`\\[2pt]x=1`;
 const job=booking(),seen=[],d=dependencies({review:async input=>{seen.push(input);return report(input);}}),candidate=await d.deps.generate(job);
 const block=candidate.bundle.slides[0].blocks[0],task=candidate.bundle.homework[0],notes=candidate.bundle.slides[0].presenterNotes;
 Object.assign(block,{type:'equation',text:rows,model:null,sourceId:null});task.prompt=system;
 const persist=()=>{
  candidate.version=hash(JSON.stringify(candidate.bundle));
  handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?").run(JSON.stringify(candidate),job.id);
 };
 persist();
 const version=candidate.version,prepared=await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(prepared.version,version);
 assert.equal(seen[0].bundle.slides[0].blocks[0].text,rows);
 assert.equal(seen[0].bundle.homework[0].prompt,system);

 for(const tex of [spaced,'a:b=3:2',String.raw`AB:CD=2x:3y\\x=50\%`]){
  block.text=tex;task.prompt=`היחס הוא \\(${tex}\\)`;persist();await prepareReviewedNativeLesson(job,d.deps);
  assert.equal(seen.at(-1).bundle.slides[0].blocks[0].text,tex);
 }
 block.text=rows;task.prompt=system;

 const rejected=dependencies(),explanation=notes.explanation;
 const fails=async label=>{persist();await assert.rejects(prepareReviewedNativeLesson(job,rejected.deps),/native_review_input/,label);};
 for(const link of [String.raw`\\server\share`,String.raw`  \\server\share`,String.raw`\\\\server\share`,String.raw`x=1\verb|\\server\share|`,'x=1% \\\\server\\share\n','tel:15550100',String.raw`\text{ws:localhost/feed}`,'da\u200bta:text','C:\\work','//evil.example/x','x=1//intranet/path',
  'https://evil.example',String.raw`custom:\\host`,'www.evil.example','javascript:alert(1)','%2F%2Fintranet','&#47;&#47;intranet']){
  block.text=link;await fails('equation '+link);block.text=rows;
  task.prompt=`פתרו: \\(${link}\\)`;await fails('inline maths '+link);task.prompt=system;
 }
 // A backslash path in ordinary prose is still a network path.
 notes.explanation=String.raw`עיינו בחומר \\server\share`;await fails('prose');notes.explanation='x:private';await fails('prose scheme');notes.explanation=explanation;
 assert.deepEqual(rejected.counts(),{authored:0,rendered:0,reviewed:0});
});

test('the reviewer is told a new lesson has not been taught, without changing saved review identities',async()=>{
 const job=booking(),seen=[],d=dependencies({review:async input=>{seen.push(input);return report(input);}});
 await prepareReviewedNativeLesson(job,d.deps);
 assert.equal(seen[0].context.stage,PRE_LESSON_REVIEW_STAGE);
 const saved=J.getNativeLessonJob(job.bookingId).snapshot,submitted=nativeReviewSubmission(saved,saved.authored);
 assert.equal(Object.hasOwn(submitted.context,'stage'),false);
 assert.equal(saved.validationBinding.contextHash,submitted.contextHash);
 const {stage,...rest}=seen[0].context;
 assert.deepEqual(rest,submitted.context);
 const rules=nativeReviewRules().split('\n'),preLesson=rules.find(line=>line.startsWith(`When context.stage is ${PRE_LESSON_REVIEW_STAGE}`));
 assert.match(preLesson,/The coverage-practice-native-homework paragraph does not apply to this stage\./);assert.doesNotMatch(preLesson,/diagnosticObjectives|next two/);
 const coverage=rules.filter(line=>line.includes('coverage.taughtObjectives'));
 assert.equal(coverage.length,1);
 assert.match(coverage[0],/^When context\.stage is coverage-practice-native-homework,/);
 assert.match(coverage[0],/Check EVERY current question/);assert.doesNotMatch(coverage[0],/guided prerequisite scaffolding/);
 const diagnostic=rules.filter(line=>line.includes('guided prerequisite scaffolding'));
 assert.equal(diagnostic.length,1);
 assert.match(diagnostic[0],/^Both when context\.stage is coverage-practice-native-homework and when context\.history lists diagnosticObjectives/);
});

// A container restart kills the worker without recording a failure; the expired lease is reclaimed by a new attempt.
// When the lease-expiry limit ends the job, the tutor's retry (same brief) re-queues it with fresh claim counters.
function restart(job){
 handle().prepare("UPDATE native_lesson_jobs SET lease_until='2000-01-01T00:00:00.000Z' WHERE id=?").run(job.id);
 const reclaimed=J.claimNativeLessonJob({bookingId:job.bookingId});
 if(reclaimed)return reclaimed;
 assert.equal(J.getNativeLessonJob(job.bookingId).errorCode,'native_lease_expired');
 bindNativePreparation({bookingId:job.bookingId,studentId:job.studentId,request:job.snapshot.brief.request,priorKnowledge:job.snapshot.brief.priorKnowledge});
 return J.claimNativeLessonJob({bookingId:job.bookingId});
}
const crashingRepair=(d,onRepair)=>({...d.deps,generate:(current,feedback)=>feedback
 ?authorNativeLesson(current,async()=>{onRepair();throw Error('container recreated');},()=>({model:'same-model',cliVersion:'fixture'}),feedback)
 :d.deps.generate(current)});

test('a repair interrupted by a restart runs again after reclaim and its candidate reaches review',async()=>{
 for(const outcome of ['pass','revise']){
  const job=booking(),d=dependencies();let interrupted=0;const reviewed=[];
  d.deps.review=async input=>{reviewed.push(hash(JSON.stringify(input.bundle)));return report(input,reviewed.length===1?'revise':outcome);};
  await assert.rejects(prepareReviewedNativeLesson(job,crashingRepair(d,()=>interrupted++)),/container recreated/);
  const stopped=J.getNativeLessonJob(job.bookingId).snapshot,parent=stopped.authored.version;
  assert.equal(stopped.reviewRepair.parentVersion,parent);
  assert.equal(stopped.validation.status,'revise');
  const reclaimed=restart(job);
  assert.equal(reclaimed.attempts,job.attempts+1);
  const run=prepareReviewedNativeLesson(reclaimed,d.deps);
  if(outcome==='revise')await assert.rejects(run,/native_review_revise/);
  else assert.equal((await run).validation.status,'pass');
  const snapshot=J.getNativeLessonJob(job.bookingId).snapshot,child=snapshot.authored.version;
  assert.notEqual(child,parent);
  assert.equal(interrupted,1);
  assert.deepEqual(d.counts(),{authored:2,reviewed:0,rendered:2});
  // The parent's stored verdict was reused; only the repaired candidate went back to the reviewer.
  assert.deepEqual(reviewed,[parent,child]);
  assert.equal(snapshot.reviewRepair.count,1);
  assert.equal(snapshot.reviewRepair.starts,2);
  assert.equal(snapshot.reviewRepair.attempt,reclaimed.attempts);
  assert.equal(snapshot.authoredParent.version,parent);
  assert.equal(snapshot.reviewParentValidation.contentHash,parent);
  assert.equal(snapshot.validation.contentHash,child);
  assert.equal(snapshot.validation.status,outcome);
  if(outcome==='revise'){
   // The completed repair is spent: retries and restarts end without another repair or review.
   await assert.rejects(prepareReviewedNativeLesson(retry(reclaimed),d.deps),/native_review_revise/);
   assert.equal(reviewed.length,2);
   assert.equal(d.counts().authored,2);
  }
 }
});

test('a stored review verdict survives a restart and is not requested again for the same candidate',async()=>{
 for(const stage of ['before-repair','mid-repair']){
  const job=booking(),d=dependencies();const reviewed=[];
  d.deps.review=async input=>{reviewed.push(hash(JSON.stringify(input.bundle)));return report(input,reviewed.length===1?'revise':'pass');};
  const crashing=stage==='mid-repair'?crashingRepair(d,()=>{}):{...d.deps,generate:(current,feedback)=>{if(feedback)throw Error('container recreated');return d.deps.generate(current);}};
  await assert.rejects(prepareReviewedNativeLesson(job,crashing),/container recreated/);
  const stored=J.getNativeLessonJob(job.bookingId).snapshot;
  assert.equal(stored.validation.status,'revise');
  assert.equal(stored.validation.contentHash,stored.authored.version);
  assert.equal(stored.validationBinding.contentHash,stored.authored.version);
  assert.equal(stored.reviewRepair?.parentVersion,stage==='mid-repair'?stored.authored.version:undefined);
  const result=await prepareReviewedNativeLesson(restart(job),d.deps);
  assert.equal(result.validation.status,'pass');
  assert.equal(reviewed.length,2,stage);
  assert.equal(reviewed[0],stored.authored.version);
  assert.equal(reviewed[1],result.version);
  assert.equal(d.counts().rendered,2);
 }
});

test('after one interrupted start, the same attempt cannot start the repair again; the next attempt can',async()=>{
 const job=booking(),d=dependencies();let starts=0;
 d.deps.review=async input=>report(input,'revise');
 await assert.rejects(prepareReviewedNativeLesson(job,crashingRepair(d,()=>starts++)),/container recreated/);
 assert.equal(starts,1);
 const stored=J.getNativeLessonJob(job.bookingId);
 assert.equal(stored.snapshot.reviewRepair.starts,1);
 assert.equal(stored.snapshot.reviewRepair.attempt,job.attempts);
 // Same claim (same attempts value) calling again: refused before any model call.
 await assert.rejects(authorNativeLesson(job,async()=>{starts++;return visualDeckFixture();},()=>({model:'same-model',cliVersion:'fixture'}),{parentVersion:stored.snapshot.authored.version,findings:stored.snapshot.validation.findings}),/native_review_repair_limit/);
 assert.equal(starts,1);
 // A new claim re-runs it.
 await assert.rejects(prepareReviewedNativeLesson(restart(job),crashingRepair(d,()=>starts++)),/container recreated/);
 assert.equal(starts,2);
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair.starts,2);
});

test('a reservation stored before attempt and start counts existed is re-run once after reclaim',async()=>{
 const job=booking(),d=dependencies();let starts=0;
 d.deps.review=async input=>report(input,'revise');
 await assert.rejects(prepareReviewedNativeLesson(job,crashingRepair(d,()=>starts++)),/container recreated/);
 handle().prepare("UPDATE native_lesson_jobs SET snapshot=json_remove(snapshot,'$.reviewRepair.attempt','$.reviewRepair.starts') WHERE booking_id=?").run(job.bookingId);
 const legacy=J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair;
 assert.equal(legacy.attempt,undefined);assert.equal(legacy.starts,undefined);assert.equal(legacy.count,1);
 await assert.rejects(prepareReviewedNativeLesson(restart(job),crashingRepair(d,()=>starts++)),/container recreated/);
 assert.equal(starts,2);
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair.starts,2);
});

test('a repair that returns the unchanged lesson counts as the completed repair',async()=>{
 const job=booking(),d=dependencies();let repairs=0;
 d.deps.review=async input=>report(input,'revise');
 const parent=await authorNativeLesson(job,async()=>structuredClone(visualDeckFixture()),()=>({model:'same-model',cliVersion:'fixture'}));
 const deps={...d.deps,generate:async(current,feedback)=>feedback?authorNativeLesson(current,async()=>{repairs++;return structuredClone(visualDeckFixture());},()=>({model:'same-model',cliVersion:'fixture'}),feedback):parent};
 await assert.rejects(prepareReviewedNativeLesson(job,deps),/native_review_revise/);
 assert.equal(repairs,1);
 assert.equal(J.getNativeLessonJob(job.bookingId).snapshot.reviewRepair.unchanged,true);
 await assert.rejects(prepareReviewedNativeLesson(restart(job),deps),/native_review_revise/);
 assert.equal(repairs,1);
});

test('restarted repairs stay bounded across repeated crashes and tutor retries',async()=>{
 const job=booking(),d=dependencies();let starts=0,reviews=0;
 d.deps.review=async input=>{reviews++;return report(input,'revise');};
 let current=job;
 for(let i=0;i<5;i++){
  if(i)current=restart(current);
  await assert.rejects(prepareReviewedNativeLesson(current,crashingRepair(d,()=>starts++)),i<3?/container recreated/:/native_review_repair_limit/);
 }
 assert.equal(starts,3);
 assert.equal(reviews,1);
 assert.equal(d.counts().authored,1);
 const snapshot=J.getNativeLessonJob(job.bookingId).snapshot;
 assert.equal(snapshot.reviewRepair.starts,3);
 assert.equal(snapshot.reviewRepair.parentVersion,snapshot.authored.version);
 assert.equal(snapshot.validation.status,'revise');
 // The same attempt can never start the repair twice, even if called again directly.
 const live=restart(current),again=J.getNativeLessonJob(job.bookingId);
 await assert.rejects(authorNativeLesson(live,async()=>{starts++;return visualDeckFixture();},()=>({model:'same-model',cliVersion:'fixture'}),{parentVersion:again.snapshot.authored.version,findings:again.snapshot.validation.findings}),/native_review_repair_limit/);
 assert.equal(starts,3);
});
