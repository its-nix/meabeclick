import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'feedback-flow-')),'db.sqlite');
const S=await import('../../src/lib/server/learning-feedback/store.ts');
const{handle}=await import('../../src/lib/server/db.ts');
const{assertFeedbackPolicyApproval,feedbackWorkflow}=await import('../../src/lib/server/learning-feedback/worker.ts');
const{checkedFeedbackProposal}=await import('../../src/lib/server/learning-feedback/proposal.ts');
const{visualDeckFixture}=await import('../visual-deck-fixture.mjs');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');let serial=0;
function harness(kind = 'slides'){
 const id=(kind==='guide'?'guide-rule-':'feedback-file-')+(++serial),bundle=visualDeckFixture(),version=digest(bundle),source={fileId:id,title:'Synthetic review',mimeType:kind==='guide'?'application/vnd.google-apps.document':'application/vnd.google-apps.presentation',kind,parentId:'parent12345',bookingId:null,version,model:'fixture',bundle};
 let snapshot={fileId:id,mimeType:source.mimeType,revision:'revision-1',contentHash:'content-1',targets:[{id:'shape1',text:'השטח מלמד על חלק מהקבוצה',kind:'slide',pageId:'page123',editable:true}]},comments=[{id:'comment1',content:'הניסוח לא ברור',quotedText:'השטח מלמד',resolved:false,deleted:false,replies:[]}],command=null,display=[],calls={proposals:0,reviews:0,applies:0,replies:0,acks:0};
 const proposal={patches:[{targetId:'shape1',oldText:'השטח מלמד',newText:'השטח מסביר'}],summary:'ניסוח ידידותי'};
 const services={enabled:()=>true,assertCurrent(){},sources:async()=>[source],comments:async()=>structuredClone(comments),read:async()=>structuredClone(snapshot),sheet:async rows=>{display=rows;return{commands:command?[command]:[]};},ack:async c=>{calls.acks++;if(c.command==='accept')assert.equal(S.listFeedbackReviews(id)[0].state,'applying','human acceptance is durable before ack');command=null;},propose:async()=>{calls.proposals++;return structuredClone(proposal);},review:async input=>{calls.reviews++;return{version:1,status:'pass',model:'fixture',provider:'openai',session:'fresh',contentHash:version,rulesHash:'a'.repeat(64),evidenceHash:'b'.repeat(64),checks:{mathCorrect:true,studentAnswersHidden:true,teachingClear:true,brandConsistent:true,visualEvidenceReviewed:true,feedbackAddressed:true},reviewedImages:['native.png'],findings:[]};},evidence:async()=>[{name:'native.png',path:'/private/fixture.png',sha256:'c'.repeat(64)}],apply:async(old,patches)=>{calls.applies++;assert.equal(old.revision,'revision-1');snapshot={...snapshot,revision:'revision-2',contentHash:'content-2',targets:[{...snapshot.targets[0],text:'השטח מסביר על חלק מהקבוצה'}]};return structuredClone(snapshot);},reply:async(_s,_c,_r,_t,resolve)=>{calls.replies++;if(resolve)comments[0].resolved=true;}};
 services.assertPolicyApproval = async () => {};
 const flow=feedbackWorkflow(services);
 return{flow,services,calls,id,source,proposal,get snapshot(){return snapshot;},get display(){return display;},editNative(){snapshot={...snapshot,revision:'human-edited',contentHash:'human-edited'};},setComment(text){comments[0].content=text;},command(action,token){command={fileId:id,command:action,value:action,reviewToken:token??String(display[0]?.runId??''),row:1,sheetId:1};},async cycle(){flow.queue();await flow.settled();},run:()=>S.listFeedbackReviews(id)[0]};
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

test('guidance-only acceptance is bound to the native revision reviewed', async () => {
 const h = harness();
 h.services.propose = async () => ({patches: [], summary: 'Clarify the opening question', policySuggestion: 'State the opening question explicitly'});
 h.command('ready');
 await h.cycle();
 assert.equal(h.run().state, 'awaiting-review');
 h.editNative();
 h.command('accept');
 await h.cycle();
 assert.equal(h.run().state, 'blocked');
 assert.equal(h.run().errorCode, 'feedback_conflict');
 assert.equal(h.calls.applies, 0);
 assert.equal(h.calls.reviews, 1);
 assert.deepEqual(S.acceptedFeedbackRules().guidance, []);
});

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
  const start = Date.now() + Number(day) * 8 * 3_600_000;
  const bookingId = E.reserveBooking({studentId:student.id, enrollmentId:enrollment.id,
   start:new Date(start).toISOString(), end:new Date(start + 90*60_000).toISOString(), durationMin:90});
  J.enqueueNativeLesson({bookingId, studentId:student.id});
  bindNativePreparation({bookingId, studentId:student.id, request:'הסתברות ושטח', priorKnowledge:'מכיר את הממוצע'});
  const job = J.claimNativeLessonJob({bookingId});
  let guidance;
  const result = await authorNativeLesson(job, async ({rules}) => {
   guidance = rules.map(rule=>rule.guidance);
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
 assert.equal(h.snapshot.targets[0].text,'השטח מסביר על חלק מהקבוצה');
 const baseline = await draft('01');
 assert.deepEqual(baseline.guidance,[]);
 h.command('accept-policy');
 await h.cycle();
 const future = await draft('02');
 assert.deepEqual(future.guidance,[rule]);
 assert.notEqual(future.result.feedbackPolicyHash,baseline.result.feedbackPolicyHash);
 assert.notEqual(future.result.rulesHash,baseline.result.rulesHash);
 assert.equal(S.learningFeedbackEvidence().lessonsWithCurrentPolicy,1);
 h.command('revoke-policy');
 await h.cycle();
 assert.deepEqual((await draft('03')).guidance,[]);
 const cached = await authorNativeLesson(baseline.job, async () => assert.fail('unaffected candidate regenerated'));
 assert.deepEqual(cached,baseline.result);
 const refreshed = await authorNativeLesson(future.job, async ({rules}) => {
  assert.deepEqual(rules,[]);
  return visualDeckFixture();
 }, info);
 assert.equal(refreshed.feedbackPolicyHash,baseline.result.feedbackPolicyHash);
 assert.equal(h.calls.applies,1);
 assert.equal(h.calls.reviews,2);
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

test('proposal policy metadata validates curriculum scopes and strict enum values', () => {
 const h = harness();
 const proposal = {patches: [], summary: 'Explain the curve', policySuggestion: 'Draw the curve first'};
 for (const metadata of [
  {level: 2, scopeKey: 'math-3u:stats.normal'},
  {level: 2, scopeKey: 'math-3u:stats.normal.curve'},
  {level: 3, scopeKey: 'math-3u'},
  {level: 5, scopeKey: null, target: 'both', artifactType: 'chat'},
 ]) {
  const checked = checkedFeedbackProposal({...proposal, ...metadata}, h.snapshot);
  for (const [key, value] of Object.entries(metadata)) assert.equal(checked[key], value);
 }
 for (const metadata of [
  {level: '2', scopeKey: 'math-3u:stats.normal'}, {level: 1},
  {level: 2}, {level: 2, scopeKey: 'math-3u:stats.norm'},
  {level: 3, scopeKey: 'math-99u'}, {level: 3, scopeKey: 'math-3u:stats.normal'},
  {level: 5, scopeKey: 'math'}, {level: 4, scopeKey: null},
  {level: 4, scopeKey: 'maht'}, {level: 4, artifactType: 'chat'},
  {level: 5, artifactType: 'chat', target: 'reviewer'},
  {target: 'chat'}, {artifactType: 'pdf'}, {scopeKey: ['math']},
 ]) assert.throws(() => checkedFeedbackProposal({...proposal, ...metadata}, h.snapshot), /feedback_proposal_invalid/);
});

test('valid text patches survive unusable policy metadata',()=>{
 const h=harness();
 const patch={targetId:'shape1',oldText:'Old sentence',newText:'Clear sentence'};
 const snapshot={...h.snapshot,targets:[{id:'shape1',text:'Old sentence',editable:true}]};
 const proposal={patches:[patch],summary:'Clarify the sentence'};
 for(const policy of [
  {target:'reviewer',artifactType:'slides'},
  {policySuggestion:null,target:'reviewer',artifactType:'slides'},
  {policySuggestion:'Explain first',level:null,scopeKey:'math'},
  {policySuggestion:'Explain first',level:2,scopeKey:'math-3u:unknown'},
 ]){
  assert.deepEqual(checkedFeedbackProposal({...proposal,...policy},snapshot),{scope:'artifact',...proposal});
 }
});

test('Google commands display and persist the proposed rule metadata', async () => {
 const h = harness();
 h.services.propose = async () => ({
  patches: [], summary: 'Explain the curve', policySuggestion: 'Draw the curve first',
  level: 2, scopeKey: 'math-3u:stats.normal', target: 'reviewer', artifactType: 'slides',
 });
 h.command('ready');
 await h.cycle();
 assert.equal(h.run().state, 'awaiting-review');
 assert.match(h.display.find(row => row.fileId === h.id).summary, /2.*math-3u:stats.normal.*reviewer.*slides/);
 h.command('accept');
 await h.cycle();
 h.command('accept-policy');
 await h.cycle();
 const saved = handle().prepare('SELECT level,scope_key,target,artifact_type FROM learning_feedback_policies WHERE run_id=?').get(h.run().id);
 assert.deepEqual(Object.values(saved), [2, 'math-3u:stats.normal', 'reviewer', 'slides']);
 assert.match(h.display.find(row => row.fileId === 'policy:' + h.run().id).summary, /2.*math-3u:stats.normal.*reviewer.*slides/);
 h.command('revoke-policy');
 await h.cycle();
 assert.ok(handle().prepare('SELECT revoked_at FROM learning_feedback_policies WHERE run_id=?').get(h.run().id).revoked_at);
});

test('a rejected policy approval clears the Sheet command and displays the size limit',async()=>{
 const accepted=[];
 async function acceptSuggestion(text){
  const h=harness();
  h.services.propose=async()=>({patches:[],summary:'Proposed rule',policySuggestion:text});
  h.command('ready');await h.cycle();
  h.command('accept');await h.cycle();
  assert.equal(h.run().state,'accepted');
  return h;
 }
 try{
  for(let i=0;i<17;i++){
   const h=await acceptSuggestion('א'.repeat(895)+i);
   S.approveFeedbackPolicy(h.run().id);
   accepted.push(h.run().id);
  }
  const h=await acceptSuggestion('ב'.repeat(900));
  const sheet=h.services.sheet;
  let rows;
  h.services.sheet=async value=>{rows=value;return sheet(value);};
  const priorAcks=h.calls.acks;
  h.command('accept-policy');await h.cycle();
  assert.equal(h.calls.acks,priorAcks+1);
  assert.match(rows.find(row=>row.fileId===h.id).summary,/32,000 בתים/);
  assert.ok(!S.listFeedbackPolicies().some(rule=>rule.runId===h.run().id));
 }finally{for(const id of accepted)S.revokeFeedbackPolicy(id);}
});

test('the existing review row shows replay status before a separate policy approval', async () => {
 const h = harness();
 h.services.propose = async () => ({ patches: [], summary: 'Show the opening step', policySuggestion: 'Show a worked example.' });
 h.command('ready');
 await h.cycle();
 assert.match(h.display[0].summary, /replay not run/);
 const before = S.listFeedbackPolicies().length;
 h.command('accept');
 await h.cycle();
 assert.equal(S.listFeedbackPolicies().length, before);
 h.command('accept-policy');
 await h.cycle();
 assert.equal(S.listFeedbackPolicies().length, before + 1);
 S.revokeFeedbackPolicy(h.run().id);
});


test('an editor-queued policy command is stale after writes narrow to the owner', async t => {
 process.env.LEARNING_RULE_REPLAY_ENABLED = '1';
 t.after(() => delete process.env.LEARNING_RULE_REPLAY_ENABLED);
 const h = harness();
 h.services.propose = async () => ({ patches: [], summary: 'Show the opening step', policySuggestion: 'Show a worked example.' });
 h.services.replay = async run => {
  const candidate = { before: 'pass', after: 'pass' };
  handle().prepare('UPDATE learning_feedback_runs SET rule_replay=? WHERE id=?').run(JSON.stringify({
   inputHash: digest([run.fingerprint, { level: 4, scopeKey: 'math', target: 'generator', artifactType: 'any',
    id: Number.MAX_SAFE_INTEGER, runId: run.id, guidance: run.proposal.policySuggestion, revokedAt: null },
    S.acceptedFeedbackRules().hash, manifest.fingerprint, renderer.rendererHash]),
   refs: [], expiresAt: 0, result: { candidates: [candidate], wouldPass: 1, newlyFail: 0, passToRevise: 0, reviseToPass: 0, blocked: 0 },
  }), run.id);
 };
 const { default: manifest } = await import('../../src/lib/server/native-learning/authoring-manifest.json', { with: { type: 'json' } });
 const { default: renderer } = await import('../../src/lib/server/native-learning/renderer-manifest.json', { with: { type: 'json' } });
 const { FEEDBACK_SHEET } = await import('../../src/lib/server/learning-feedback/google.ts');
 const indexId = 'index-fixture', parentId = 'parent-fixture', ownerEmail = 'owner@example.test';
 let writers = ['owner', 'writer'], confirmation;
 const api = { scope: 'test', async json(url) {
  if (url.includes('/comments?')) return { comments: confirmation ? [confirmation] : [] };
  return { id: indexId, mimeType: FEEDBACK_SHEET, parents: [parentId], owners: [{ emailAddress: ownerEmail, me: true }],
   permissions: writers.map(role => ({ type: 'user', role })) };
 } };
 h.services.assertPolicyApproval = command => assertFeedbackPolicyApproval(api, indexId, parentId, ownerEmail, command);
 h.command('ready'); await h.cycle();
 h.command('accept'); await h.cycle();
 const run = h.run(), token = h.display[0].runId;
 assert.match(token, /\.r[a-f0-9]{16}$/);
 const saved = () => S.listFeedbackPolicies().some(rule => rule.runId === run.id);
 h.command('accept-policy', token);
 confirmation = { content: 'accept-policy ' + token, author: { me: false, emailAddress: ownerEmail } };
 writers = ['owner'];
 await h.cycle();
 assert.equal(saved(), false);
 assert.match(h.display[0].summary, /האישור התייחס לבדיקה קודמת/);

 confirmation = { content: 'accept-policy ' + token, author: { me: true } };
 h.command('accept-policy', token);
 await h.cycle();
 assert.equal(saved(), true);
 S.revokeFeedbackPolicy(run.id);
});

test('editing a guide comment invalidates its accepted proposal before policy approval', async () => {
 const h = harness('guide');
 h.services.propose = async () => ({
  patches: [], summary: 'Show the opening step', policySuggestion: 'Show a worked example.',
 });
 h.command('ready');
 await h.cycle();
 h.command('accept');
 await h.cycle();
 assert.equal(h.run().state, 'accepted');

 h.setComment('Use a different example');
 h.command('accept-policy');
 await h.cycle();
 assert.match(h.display.find(row => row.fileId === h.id).summary, /האישור התייחס לבדיקה קודמת/);
 assert.ok(!S.listFeedbackPolicies().some(rule => rule.runId === h.run().id));
});
