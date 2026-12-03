import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
process.env.NATIVE_PREP_HORIZON_HOURS=String(24*365*30); // Future synthetic bookings remain eligible for the real claim fence.
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'feedback-flow-')),'db.sqlite');
const S=await import('../../src/lib/server/learning-feedback/store.ts');
const{handle}=await import('../../src/lib/server/db.ts');
const{feedbackWorkflow}=await import('../../src/lib/server/learning-feedback/worker.ts');
const{checkedFeedbackProposal}=await import('../../src/lib/server/learning-feedback/proposal.ts');
const{visualDeckFixture}=await import('../visual-deck-fixture.mjs');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');let serial=0;
function harness(){
 const id='feedback-file-'+(++serial),bundle=visualDeckFixture(),version=digest(bundle),source={fileId:id,title:'Synthetic review',mimeType:'application/vnd.google-apps.presentation',kind:'slides',parentId:'parent12345',bookingId:null,version,model:'fixture',bundle};
 let snapshot={fileId:id,mimeType:source.mimeType,revision:'revision-1',contentHash:'content-1',targets:[{id:'shape1',text:'השטח מלמד על חלק מהקבוצה',kind:'slide',pageId:'page123',editable:true}]},comments=[{id:'comment1',content:'הניסוח לא ברור',quotedText:'השטח מלמד',resolved:false,deleted:false,replies:[]}],command=null,display=[],calls={proposals:0,reviews:0,applies:0,replies:0,acks:0};
 const proposal={patches:[{targetId:'shape1',oldText:'השטח מלמד',newText:'השטח מסביר'}],summary:'ניסוח ידידותי'};
 const services={enabled:()=>true,assertCurrent(){},sources:async()=>[source],comments:async()=>structuredClone(comments),read:async()=>structuredClone(snapshot),sheet:async rows=>{display=rows;return{commands:command?[command]:[]};},ack:async c=>{calls.acks++;if(c.command==='accept')assert.equal(S.listFeedbackReviews(id)[0].state,'applying','human acceptance is durable before ack');command=null;},propose:async()=>{calls.proposals++;return structuredClone(proposal);},review:async input=>{calls.reviews++;return{version:1,status:'pass',model:'fixture',provider:'openai',session:'fresh',contentHash:version,rulesHash:'a'.repeat(64),evidenceHash:'b'.repeat(64),checks:{mathCorrect:true,studentAnswersHidden:true,teachingClear:true,brandConsistent:true,visualEvidenceReviewed:true,feedbackAddressed:true},reviewedImages:['native.png'],findings:[]};},evidence:async()=>[{name:'native.png',path:'/private/fixture.png',sha256:'c'.repeat(64)}],apply:async(old,patches)=>{calls.applies++;assert.equal(old.revision,'revision-1');snapshot={...snapshot,revision:'revision-2',contentHash:'content-2',targets:[{...snapshot.targets[0],text:'השטח מסביר על חלק מהקבוצה'}]};return structuredClone(snapshot);},reply:async(_s,_c,_r,_t,resolve)=>{calls.replies++;if(resolve)comments[0].resolved=true;}};
 const flow=feedbackWorkflow(services);
 return{flow,services,calls,id,source,proposal,get snapshot(){return snapshot;},editNative(){snapshot={...snapshot,revision:'human-edited',contentHash:'human-edited'};},setComment(text){comments[0].content=text;},command(action,token){command={fileId:id,command:action,value:action,reviewToken:token??String(display[0]?.runId??''),row:1,sheetId:1};},async cycle(){flow.queue();await flow.settled();},run:()=>S.listFeedbackReviews(id)[0]};
}
test('human-ready -> fresh proposal review -> exact human accept -> native verification, no replayed edits',async()=>{
 const h=harness();h.command('ready');await h.cycle();assert.equal(h.run().state,'awaiting-review');assert.equal(h.calls.applies,0);assert.equal(h.calls.reviews,1);
 h.command('accept');await h.cycle();assert.equal(h.run().state,'accepted');assert.equal(h.calls.applies,1);assert.equal(h.calls.reviews,2);assert.equal(h.calls.proposals,1);
 await h.cycle();assert.equal(h.run().state,'accepted');assert.equal(h.calls.applies,1);assert.equal(h.calls.reviews,2);assert.equal(h.calls.replies,2);
});
test('stale human approval cannot accept a different review attempt',async()=>{const h=harness();h.command('ready');await h.cycle();h.command('accept','999.1');await h.cycle();assert.equal(h.run().state,'awaiting-review');assert.equal(h.calls.applies,0);});
test('new human feedback while proposal model runs invalidates its result',async()=>{const h=harness();h.services.propose=async()=>{h.setComment('נוסף פירוט חדש');return h.proposal;};h.command('ready');await h.cycle();assert.equal(h.run().state,'stale');assert.equal(h.calls.applies,0);});
test('failed independent native verification never accepts or resolves a changed file',async()=>{const h=harness();h.command('ready');await h.cycle();h.services.review=async()=>({status:'revise'});h.command('accept');await h.cycle();assert.equal(h.run().state,'blocked');assert.equal(h.run().errorCode,'feedback_validation');assert.equal(h.calls.applies,1);assert.equal(h.calls.replies,1);assert.equal(h.run().result.finalOutcome,'blocked');assert.equal(h.run().result.validation.status,'revise');});
test('proposal boundary rejects changed maths, ambiguous targets and injected executable metadata',()=>{const h=harness();const snap={...h.snapshot,targets:[{id:'shape1',text:'נתונים 25 תלמידים',editable:true}]};assert.throws(()=>checkedFeedbackProposal({patches:[{targetId:'shape1',oldText:'25 תלמידים',newText:'26 תלמידים'}],summary:'bad'},snap),/invalid/);assert.throws(()=>checkedFeedbackProposal({patches:[],summary:'bad',command:'rm files'},snap),/invalid/);assert.equal(checkedFeedbackProposal({patches:[],summary:'needs illustration',policySuggestion:null},snap).summary,'needs illustration');});

test('native edits during a proposal review prevent stale proposal approval',async()=>{const h=harness();const review=h.services.review;h.services.review=async input=>{const r=await review(input);h.editNative();return r;};h.command('ready');await h.cycle();assert.equal(h.run().state,'blocked');assert.equal(h.run().errorCode,'feedback_conflict');assert.equal(h.calls.applies,0);});
test('native edits during post-apply review never become accepted or resolve comments',async()=>{const h=harness();h.command('ready');await h.cycle();const review=h.services.review;h.services.review=async input=>{const r=await review(input);h.editNative();return r;};h.command('accept');await h.cycle();assert.equal(h.run().state,'blocked');assert.equal(h.run().errorCode,'feedback_conflict');assert.equal(h.calls.replies,1);});
test('structural requests keep an actionable blocked proposal without a false fix',async()=>{const h=harness();h.services.propose=async()=>({patches:[],summary:'נדרשת המחשה חדשה ושינוי בעיצוב'});h.command('ready');await h.cycle();assert.equal(h.run().state,'blocked');assert.match(h.run().proposal.summary,/המחשה/);assert.equal(h.run().validation.kind,'requires-generator-change');assert.equal(h.calls.reviews,0);assert.equal(h.calls.applies,0);});

test('accepted proof survives comment delivery failure without repeating the edit or model',async()=>{const h=harness();h.command('ready');await h.cycle();h.services.reply=async()=>{throw Error('google_response');};h.command('accept');await h.cycle();assert.equal(h.run().state,'accepted');assert.equal(h.run().result.validation.status,'pass');assert.notEqual(h.run().result.finalOutcome,'blocked');assert.equal(h.calls.applies,1);assert.equal(h.calls.reviews,2);});

test('late accepted notification cannot resolve new human feedback or rerun a model',async()=>{const h=harness();h.command('ready');await h.cycle();h.services.reply=async()=>{throw Error('lost reply response');};h.command('accept');await h.cycle();assert.equal(h.run().state,'accepted');const run=h.run();handle().prepare("UPDATE learning_feedback_notifications SET lease_until='2000-01-01T00:00:00Z' WHERE run_id=? AND phase LIKE 'accepted-%'").run(run.id);h.setComment('הוספתי שאלה חדשה אחרי האישור');const resolved=[];h.services.reply=async(_s,_c,_r,_t,resolve)=>{resolved.push(resolve);};await h.cycle();assert.deepEqual(resolved,[false]);assert.equal(h.calls.reviews,2);assert.equal(h.calls.applies,1);});

test('correcting the current explanation and adopting it for future booking generation require separate decisions', async () => {
 const E = await import('../../src/lib/server/entities.ts');
 const J = await import('../../src/lib/server/native-learning/jobs.ts');
 const {bindNativePreparation} = await import('../../src/lib/server/native-learning/context.ts');
 const {authorNativeLesson} = await import('../../src/lib/server/native-learning/authoring.ts');
 const h = harness();
 const rule = 'פתחו בשאלה על משמעות השטח לפני הצגת החישוב.';
 const beforeText = h.snapshot.targets[0].text;
 h.proposal.policySuggestion = rule;
 const info = () => ({model: 'cycle-fixture', cliVersion: 'fixture'});
 const account = E.createAccount({name:'Synthetic', credential:'cycle-account'});
 async function draft(day) {
 const student = E.createStudent({name:'Synthetic', code:'cycle-student-'+day, accountId:account.id, credential:'cycle-student-'+day});
 const enrollment = E.upsertEnrollment({studentId:student.id, subject:'מתמטיקה', level:'3 יחידות', teacherId:null});
  const date = '2030-11-' + day;
  const bookingId = E.reserveBooking({studentId:student.id, enrollmentId:enrollment.id,
   start:date+'T10:00:00.000Z', end:date+'T11:30:00.000Z', durationMin:90});
  J.enqueueNativeLesson({bookingId, studentId:student.id});
  bindNativePreparation({bookingId, studentId:student.id, request:'הסתברות ושטח', priorKnowledge:'מכיר את הממוצע'});
  const job = J.claimNativeLessonJob({bookingId});
  let guidance;
  const result = await authorNativeLesson(job, async ({context}) => {
   guidance = context.history.find(entry => entry.kind === 'human-approved-generation-guidance')?.guidance ?? [];
   return visualDeckFixture();
  }, info);
  return {guidance, result, job};
 }
 h.command('ready');
 await h.cycle();
 assert.equal(h.run().state,'awaiting-review');
 assert.equal(h.snapshot.targets[0].text,beforeText);
 h.command('accept');
 await h.cycle();
 assert.equal(h.run().state,'accepted');
 assert.equal(h.run().result.validation.status,'pass');
 assert.equal(h.run().result.editorialParent,h.source.version);
 assert.equal(h.run().result.policyActive,false);
 assert.equal(h.snapshot.targets[0].text,'השטח מסביר על חלק מהקבוצה');
 const baseline = await draft('01');
 assert.deepEqual(baseline.guidance,[]);
 h.command('accept-policy');
 await h.cycle();
 const future = await draft('02');
 assert.deepEqual(future.guidance,[rule]);
 assert.notEqual(future.result.feedbackPolicyHash,baseline.result.feedbackPolicyHash);
 assert.notEqual(future.result.rulesHash,baseline.result.rulesHash);
 h.command('revoke-policy');
 await h.cycle();
 assert.deepEqual((await draft('03')).guidance,[]);
 for (const previous of [baseline, future]) {
  const cached = await authorNativeLesson(previous.job, async () => assert.fail('previously authored content regenerated'));
  assert.deepEqual(cached,previous.result);
 }
 assert.equal(h.calls.applies,1);
 assert.equal(h.calls.reviews,2);
});

test('a private correction stops when the tutor has released the exact material',async()=>{
 const h=harness();
 h.command('ready');await h.cycle();
 h.services.assertEditable=async()=>{throw Error('feedback_assigned_material');};
 // The guard consumes the obsolete acceptance before any native application.
 h.services.ack=async()=>{};
 h.command('accept');await h.cycle();
 assert.equal(h.calls.applies,0);
 assert.equal(h.run().state,'blocked');
 assert.equal(h.run().acceptedAt,null);
 assert.equal(h.run().errorCode,'feedback_assigned_material');
});


test('only the uniquely registered draft with draft assignments permits a correction',async()=>{
 const {assertEditableBookingMaterial}=await import('../../src/lib/server/learning-feedback/worker.ts');
 const {workspaceTables}=await import('../../src/lib/learning/workspace.ts');
 const material={material_id:'native-7-homework',title:'Synthetic',kind:'homework',provider:'google_docs',url:'https://docs.google.com/document/d/homeworkAAAAAA/edit',review_status:'review',publication_status:'draft',audience:'student',topic:'Synthetic',is_demo:false};
 const assignment={assignment_id:'synthetic-assignment',student_id:'student-1',lesson_id:'booking-1',material_id:material.material_id,status:'draft',is_demo:false};
 const grid=(name,rows)=>[workspaceTables[name].map(c=>c.key),...rows.map(row=>workspaceTables[name].map(c=>row[c.key]??''))];
 const check=(materials=[material],assignments=[assignment])=>assertEditableBookingMaterial({Materials:grid('Materials',materials),Assignments:grid('Assignments',assignments)},7,'homework','homeworkAAAAAA');
 check();
 for(const change of [{review_status:'approved'},{publication_status:'published'},{release_id:'released'},{url:'https://docs.google.com/document/d/otherDocument/edit'}])assert.throws(()=>check([{...material,...change}]),/feedback_assigned_material/);
 for(const status of ['assigned','submitted','reviewed','cancelled'])assert.throws(()=>check([material],[{...assignment,status}]),/feedback_assigned_material/);
 assert.throws(()=>check([material],[]),/feedback_assigned_material/);
 assert.throws(()=>check([material,material]),/feedback_assigned_material/);
 assert.throws(()=>check([material],[assignment,{...assignment,is_demo:'invalid'}]),/feedback_assigned_material/);
});

test('discovery reads exact Sheet assignments before registering booking materials or spending reviews',async()=>{
 const E=await import('../../src/lib/server/entities.ts'),J=await import('../../src/lib/server/native-learning/jobs.ts');
 const {registeredSources}=await import('../../src/lib/server/learning-feedback/worker.ts');
 const {workspaceTables}=await import('../../src/lib/learning/workspace.ts');
 const account=E.createAccount({name:'Synthetic',credential:'discovery'}),student=E.createStudent({name:'Synthetic',code:'discovery-h1',accountId:account.id,credential:'synthetic'});
 const bookingId=E.reserveBooking({studentId:student.id,start:'2034-01-01T10:00:00Z',end:'2034-01-01T11:30:00Z',durationMin:90});
 handle().prepare("UPDATE bookings_v2 SET status='confirmed' WHERE id=?").run(bookingId);
 const job=J.enqueueNativeLesson({bookingId,studentId:student.id}),docId='discoveryDocAAAA';
 handle().prepare("UPDATE native_lesson_jobs SET state='review',snapshot=?,bundle=? WHERE id=?").run(JSON.stringify({authored:{bundle:{},version:'exact-version'}}),JSON.stringify({sourceHash:'registered-export-version',reviewFolderId:'reviewFolderAAAA',homework:{id:docId}}),job.id);
 const material={material_id:`native-${job.id}-homework`,title:'Synthetic',kind:'homework',provider:'google_docs',url:`https://docs.google.com/document/d/${docId}/edit`,review_status:'review',publication_status:'draft',audience:'student',topic:'Synthetic',student_id:`student-${student.id}`,content_sha256:'registered-export-version',is_demo:false};
 const assignment={assignment_id:'discovery-assignment',student_id:`student-${student.id}`,lesson_id:`booking-${bookingId}`,material_id:material.material_id,status:'draft',is_demo:false};
 const api={scope:'fixture',ownerEmail:'fixture@example.test',async request(){throw Error('unexpected write');},async json(raw,init){assert.equal(init,undefined);const url=new URL(raw);
  if(url.hostname==='www.googleapis.com')return{id:'syntheticIndexAAAA',mimeType:'application/vnd.google-apps.spreadsheet',version:'1',parents:['workspaceParentAAAA'],owners:[{emailAddress:this.ownerEmail}],permissions:[{type:'user'}],appProperties:{meaCentralScope:this.scope}};
  if(url.pathname.endsWith('/values:batchGet'))return{valueRanges:url.searchParams.getAll('ranges').map(range=>{const name=range.match(/Native (\w+)/)[1],rows=name==='Materials'?[material]:name==='Assignments'?[assignment]:[];return{range,values:[workspaceTables[name].map(c=>c.key),...rows.map(row=>workspaceTables[name].map(c=>row[c.key]??''))]};})};
  return{sheets:['Materials','Assignments'].map(name=>({properties:{title:'Native '+name}}))};
 }};
 const discover=async()=> (await registeredSources({indexId:'syntheticIndexAAAA'},api)).filter(s=>s.fileId===docId);
 assert.equal((await discover()).length,1);
 Object.assign(material,{review_status:'approved',publication_status:'published',release_id:'released'});assignment.status='assigned';
 assert.equal(S.feedbackDeliveryStarted(docId),false,'no local delivery row exists yet');
 assert.equal((await discover()).length,0);
 Object.assign(material,{review_status:'review',publication_status:'draft',release_id:''});assignment.status='draft';assignment.student_id='other-student';
 assert.equal((await discover()).length,0,'exact learner binding must match');
});
test('homework verification holds the entire document and carries older unresolved edits to independent review',async()=>{
 const h=harness();h.source.kind='homework';h.source.mimeType='application/vnd.google-apps.document';
 h.command('ready');await h.cycle();
 const review=h.services.review;h.services.review=async input=>{assert.equal(S.feedbackHomeworkHeld(h.id),true);return{...await review(input),status:'revise'};};
 h.command('accept');await h.cycle();assert.equal(S.feedbackHomeworkHeld(h.id),true);const old=h.run();
 h.services.apply=async()=>structuredClone(h.snapshot);h.proposal.patches[0]={targetId:'shape1',oldText:'השטח מסביר',newText:'השטח מתאר'};h.setComment('Fresh explicit feedback for full document review');h.services.review=review;h.command('ready');await h.cycle();
 let reviewed=false;h.services.review=async input=>{assert.equal(S.feedbackHomeworkHeld(h.id),true);assert.equal(input.context.unverifiedHomework[0].id,old.id);reviewed=true;return review(input);};
 h.command('accept');await h.cycle();assert.equal(reviewed,true);assert.equal(h.run().state,'accepted');assert.equal(S.feedbackHomeworkHeld(h.id),false);
 assert.ok(h.run().result.homeworkReviewedRuns.some(r=>r.id===old.id&&r.attempt===old.attempts),'clearance records exact independently reviewed attempts');
 const {apply}=await import('../../src/lib/server/migrations/069_booking_event_calendar.ts');
 // Force the weaker released-main reconciliation path; neither timestamps nor
 // a newer accepted row can supply the missing exact review provenance.
 handle().exec('DROP INDEX learning_feedback_homework_hold');
 handle().prepare("UPDATE schema_version SET applied_at='2099-01-01T00:00:00Z' WHERE version=67").run();
 apply(handle());apply(handle());assert.equal(S.feedbackHomeworkHeld(h.id),false,'exact full-Doc review clearance survives either lineage and clock ordering');
});
test('homework with a lost write acknowledgement stays held before any post-apply proof exists',async()=>{
 const h=harness();h.source.kind='homework';h.source.mimeType='application/vnd.google-apps.document';
 h.command('ready');await h.cycle();h.services.apply=async()=>{throw Error('google_response');};
 h.command('accept');await h.cycle();assert.equal(h.run().state,'blocked');assert.equal(S.feedbackHomeworkHeld(h.id),true);assert.equal(h.calls.reviews,1);
});


test('H1 review: every released alias of the exact Doc prevents private-draft correction',async()=>{
 const {assertEditableBookingMaterial}=await import('../../src/lib/server/learning-feedback/worker.ts');
 const {workspaceTables}=await import('../../src/lib/learning/workspace.ts');
 const id='homeworkAliasAAA';
 const material={material_id:'native-7-homework',kind:'homework',provider:'google_docs',url:`https://docs.google.com/document/d/${id}/edit`,review_status:'review',publication_status:'draft',audience:'student',student_id:'student-1',content_sha256:'v1',is_demo:false};
 const assignment={assignment_id:'a',student_id:'student-1',lesson_id:'booking-1',material_id:material.material_id,status:'draft',is_demo:false};
 const grid=(name,rows)=>[workspaceTables[name].map(c=>c.key),...rows.map(r=>workspaceTables[name].map(c=>r[c.key]??''))];
 const check=(ms,as)=>assertEditableBookingMaterial({Materials:grid('Materials',ms),Assignments:grid('Assignments',as)},7,'homework',id,{studentId:1,bookingId:1,version:'v1'});
 check([material],[assignment]);
 const alias={...material,material_id:'archived-alias',url:material.url+'?tab=t.0'};
 assert.throws(()=>check([material,{...alias,publication_status:'published',release_id:'r'}],[assignment]),/feedback_assigned_material/);
 assert.throws(()=>check([material,alias],[assignment,{...assignment,assignment_id:'b',material_id:alias.material_id,status:'assigned'}]),/feedback_assigned_material/);
});

test('collector reports a processing failure even after it persisted the blocked review', async () => {
 const h=harness();
 h.services.propose=async()=>{throw Object.assign(Error('private provider detail'),{kind:'engine-quota'});};
 h.command('ready');
 await h.cycle();
 assert.equal(h.run().state,'blocked');
 assert.equal(h.flow.status().lastCycle.status,'partial');
 assert.deepEqual(h.flow.status().lastCycle.errors,{'engine-quota':1});
});
