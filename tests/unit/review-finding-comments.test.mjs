import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'finding-comments-')),'db.sqlite');
const S=await import('../../src/lib/server/learning-feedback/store.ts');
const F=await import('../../src/lib/server/learning-feedback/findings.ts');
const G=await import('../../src/lib/server/learning-feedback/google.ts');
const FG=await import('../../src/lib/server/learning-feedback/findings-google.ts');
const{handle}=await import('../../src/lib/server/db.ts');
const{feedbackWorkflow}=await import('../../src/lib/server/learning-feedback/worker.ts');
const{visualDeckFixture}=await import('../visual-deck-fixture.mjs');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const SLIDES='application/vnd.google-apps.presentation',DOC='application/vnd.google-apps.document';
const passing=version=>({version:1,status:'pass',model:'fixture',provider:'openai',session:'fresh',contentHash:version,rulesHash:'a'.repeat(64),evidenceHash:'b'.repeat(64),checks:{mathCorrect:true,studentAnswersHidden:true,teachingClear:true,brandConsistent:true,visualEvidenceReviewed:true,feedbackAddressed:true},reviewedImages:['native.png'],findings:[]});
const FINDINGS=[
 {severity:'major',target:'class-check',issue:'התשובה הנכונה מופיעה בנתונים',requestedChange:'הסירו את התשובה מהנתונים'},
 {severity:'minor',target:'homework-1',issue:'ניסוח ארוך',requestedChange:'קצרו את השאלה'},
 {severity:'major',target:'slide-3',issue:'הכותרת לא תואמת',requestedChange:'התאימו את הכותרת להסבר'},
];
const revising=version=>({...passing(version),status:'revise',checks:{...passing(version).checks,teachingClear:false},findings:structuredClone(FINDINGS)});
/** The live deck mirrors the native renderer footer: "N · נושא i/M · צעד s/T · title". */
function deckTargets(bundle,offset=0){
 const targets=[{id:'slide:shape1',text:'השטח מלמד על חלק מהקבוצה',kind:'slide',slideNumber:1,pageId:'page-1',objectId:'shape1',editable:true}];
 let n=0;for(const [i,scene] of bundle.slides.entries())for(let step=1;step<=2;step++){n++;const slideNumber=n+offset;targets.push({id:`slide:foot${n}`,text:`${n} · נושא ${i+1}/${bundle.slides.length} · צעד ${step}/2 · ${scene.title}\n`,kind:'slide',slideNumber,pageId:`page-${slideNumber}`,objectId:`foot${n}`,editable:true});}
 return targets;
}
let serial=0;
function harness({homeworkRun=false}={}){
 const n=++serial,bundle=visualDeckFixture(),version=digest(bundle);
 const deck={staffOnly:true,fileId:'finding-deck-'+n+'-xxxx',title:'מצגת למורה',mimeType:SLIDES,kind:'slides',parentId:'parent12345',bookingId:null,version,model:'fixture',bundle};
 const homework={fileId:'finding-homework-'+n+'-xx',title:'שיעורי בית',mimeType:DOC,kind:'homework',parentId:'parent12345',bookingId:null,version,model:'fixture',bundle};
 const files={[deck.fileId]:{snapshot:{fileId:deck.fileId,mimeType:SLIDES,revision:'revision-1',contentHash:'content-1',targets:deckTargets(bundle),pageCount:41},comments:[]},
  [homework.fileId]:{snapshot:{fileId:homework.fileId,mimeType:DOC,revision:'doc-1',contentHash:'doc-content-1',targets:[{id:'doc:body:0',text:'1. שאלה ראשונה',kind:'doc',startIndex:1,endIndex:15,editable:true}]},comments:[]}};
 const origin=homeworkRun?homework:deck;
 files[origin.fileId].comments.push({id:'tutor1',content:'הניסוח לא ברור',quotedText:'השטח מלמד',resolved:false,deleted:false,replies:[]});
 let commentSerial=0,command=null,reviewQueue=[revising(version)],failStore=false;
 const calls={proposals:0,reviews:0,creates:[],replies:[],ordinaryReplies:[],reviewInputs:[]};
 const proposal=homeworkRun?{patches:[{targetId:'doc:body:0',oldText:'שאלה ראשונה',newText:'שאלה פותחת'}],summary:'ניסוח'}:{patches:[{targetId:'slide:shape1',oldText:'השטח מלמד',newText:'השטח מסביר'}],summary:'ניסוח ידידותי'};
 const sources=[deck,homework];
 const services={enabled:()=>true,assertCurrent(){},sources:async()=>sources,
  comments:async s=>structuredClone(files[s.fileId].comments).map(({me,...c})=>c),read:async s=>structuredClone(files[s.fileId].snapshot),
  sheet:async()=>({commands:command?[command]:[]}),ack:async()=>{command=null;},
  propose:async()=>{calls.proposals++;return structuredClone(proposal);},
  review:async input=>{calls.reviews++;calls.reviewInputs.push(structuredClone(input.context));return structuredClone(reviewQueue.shift()??passing(version));},
  evidence:async()=>[{name:'native.png',path:'/private/fixture.png',sha256:'c'.repeat(64)}],
  apply:async()=>{throw Error('not used');},
  reply:async(s,...args)=>{calls.ordinaryReplies.push({fileId:s.fileId,args});},
  findingComments:{
   read:async s=>({threads:structuredClone(files[s.fileId].comments),tutorEmails:new Set(['assigned@example.test'])}),
   list:async s=>files[s.fileId].comments.filter(c=>c.me).map(c=>({id:c.id,content:c.content,me:true,deleted:!!c.deleted})),
   create:async(s,content,anchor)=>{const id='bot'+(++commentSerial);files[s.fileId].comments.push({id,content,me:true,resolved:false,deleted:false,replies:[]});calls.creates.push({fileId:s.fileId,content,anchor});if(failStore){failStore=false;throw Error('google_response');}return id;},
  },
  findingReply:async(s,commentId,key,text,resolve,beforeSend)=>{if(beforeSend&&!await beforeSend())return;const c=files[s.fileId].comments.find(c=>c.id===commentId);calls.replies.push({fileId:s.fileId,commentId,key,text,resolve,runState:S.listFeedbackReviews(origin.fileId)[0]?.state});if(!c.replies.some(r=>r.key===key))c.replies.push({id:'agent-'+key,key,content:`[MeaBeclick agent ${key}]\n${text}`,agent:true,deleted:false});if(resolve)c.resolved=true;},
 };
 const flow=feedbackWorkflow(services);
 return{flow,services,calls,deck,homework,origin,files,
  get bot(){return files[deck.fileId].comments.filter(c=>c.me);},
  reply(commentId,content,{agent=false,me=true,authorEmail}={}){const c=files[deck.fileId].comments.find(c=>c.id===commentId);c.replies.push({id:'r'+(++commentSerial),content,agent,me,authorEmail,createdTime:new Date(commentSerial*1000).toISOString(),deleted:false});return c.replies.at(-1);},
  queueReview(...reports){reviewQueue.push(...reports);},failNextStore(){failStore=true;},
  command(action){const run=S.listFeedbackReviews(origin.fileId)[0];command={fileId:origin.fileId,command:action,value:action,reviewToken:run?`${run.id}.${run.attempts}`:'',row:1,sheetId:1};},
  async cycle(){flow.queue();await flow.settled();},run:()=>S.listFeedbackReviews(origin.fileId)[0],version};
}
const findingFor=(h,issue)=>h.bot.find(c=>c.content.includes(issue));
const countersOf=h=>F.listFindingCounterexamples().filter(c=>c.evidence.fileId===h.deck.fileId);
const grantsOf=h=>F.listFindingRechecks().filter(g=>g.runId===h.run().id);

test('reply keywords: exact Hebrew/English, normalized, negation and mixed text are not acceptance',()=>{
 for(const text of ['נכון',' נכון. ','Correct','CORRECT!','‏נכון‏'])assert.equal(F.parseFindingReply(text),'accepted',text);
 for(const text of ['שגוי','wrong','Wrong.','לא נכון','לא  נכון!','incorrect','‫שגוי‬'])assert.equal(F.parseFindingReply(text),'disputed',text);
 for(const text of ['נכון, אבל גם הכותרת צריכה תיקון','correct but also fix slide 4','שגוי — זה דווקא בסדר כי זו דוגמה פתורה','בנו ולא סמנו'])assert.equal(F.parseFindingReply(text),'correction',text);
 for(const text of ['','   ','👍','...'])assert.equal(F.parseFindingReply(text),null,JSON.stringify(text));
});

test('anchors: task and scene ids resolve to the first slide of the scene; homework, games and unknown targets fall back to file-level',()=>{
 const bundle=visualDeckFixture(),snapshot={fileId:'x',mimeType:SLIDES,revision:'r',contentHash:'c',targets:deckTargets(bundle,3)};
 const task=F.resolveFindingAnchor(bundle,snapshot,'class-check');
 assert.equal(task.kind,'slide');assert.equal(task.slideNumber,40);assert.equal(task.pageId,'page-40');assert.match(task.label,/^שקף 40 · משימה 1$/);assert.equal(task.quote,bundle.slides[18].title);
 const scene=F.resolveFindingAnchor(bundle,snapshot,'slide-3');assert.deepEqual([scene.kind,scene.slideNumber,scene.label],['slide',8,'שקף 8']);
 assert.deepEqual(F.resolveFindingAnchor(bundle,snapshot,'homework-2'),{kind:'file',label:'שיעורי בית, שאלה 2'});
 assert.deepEqual(F.resolveFindingAnchor(bundle,snapshot,'axis-game'),{kind:'file',label:'משחק 2'});
 assert.deepEqual(F.resolveFindingAnchor(bundle,snapshot,'lesson'),{kind:'file',label:'כל המצגת'});
 // Footers removed by hand: the scene still names itself, but the comment is file-level.
 const bare={...snapshot,targets:snapshot.targets.filter(t=>!t.id.startsWith('slide:foot'))};
 assert.deepEqual(F.resolveFindingAnchor(bundle,bare,'slide-3'),{kind:'file',label:'נושא 3'});
 // A footer for a different deck size is not trusted.
 const foreign={...snapshot,targets:snapshot.targets.map(t=>({...t,text:t.text.replace(/\/20 ·/,'/21 ·')}))};
 assert.equal(F.resolveFindingAnchor(bundle,foreign,'slide-3').kind,'file');
});

test('the Drive boundary sends an anchored, marked comment and lists only its own markers',async()=>{
 const requests=[];const api={scope:'s',async json(url,init){requests.push({url,init});if(init)return{id:'created-comment-1'};return new URL(url).searchParams.has('pageToken')?{comments:[{id:'c3',content:'tutor note',author:{me:false}}]}:{comments:[{id:'c1',content:'🤖 בודק: x\n[MeaBeclick finding '+'a'.repeat(32)+']',author:{me:true}},{id:'c2',content:'deleted',author:{me:true},deleted:true}],nextPageToken:'p2'};}};
 const id=await FG.createFindingComment(api,'deck-file-123456','🤖 בודק: גוף',{kind:'slide',slideNumber:8,pageId:'page-8',pageCount:41,label:'שקף 8',quote:'כותרת'});
 assert.equal(id,'created-comment-1');const body=JSON.parse(requests[0].init.body);
 assert.match(body.content,/docs\.google\.com\/presentation\/d\/deck-file-123456\/edit#slide=id.page-8/);assert.match(body.content,/כותרת/);assert.deepEqual(JSON.parse(body.anchor),{r:'head',a:[{page:{p:7,mp:41}}]});assert.deepEqual(body.quotedFileContent,{mimeType:'text/plain',value:'כותרת'});
 await FG.createFindingComment(api,'deck-file-123456','גוף',{kind:'file',label:'כל המצגת'});assert.equal(JSON.parse(requests[1].init.body).anchor,undefined);
 const listed=await FG.listAgentFindingComments(api,'deck-file-123456');assert.deepEqual(listed.map(c=>[c.id,c.me,c.deleted]),[['c1',true,false]]);
 await assert.rejects(FG.createFindingComment(api,'bad id','x',{kind:'file',label:'x'}),/conflict/);
});

test('reviewer findings become anchored "🤖 בודק" comments on the private deck, once per finding, with a file-level fallback',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 assert.equal(h.run().state,'blocked');assert.equal(h.run().errorCode,'feedback_validation');
 assert.equal(h.calls.creates.length,3);assert.ok(h.calls.creates.every(c=>c.fileId===h.deck.fileId));
 const task=findingFor(h,'התשובה הנכונה');assert.match(task.content,/^🤖 בודק: התשובה הנכונה מופיעה בנתונים\nתיקון מבוקש: הסירו את התשובה מהנתונים\nמיקום: שקף 37 · משימה 1/);assert.match(task.content,/\[MeaBeclick finding [a-f0-9]{32}\]$/);
 assert.equal(h.calls.creates.find(c=>c.content===task.content).anchor.slideNumber,37);
 const homework=findingFor(h,'ניסוח ארוך');assert.match(homework.content,/מיקום: שיעורי בית, שאלה 1/);assert.equal(h.calls.creates.find(c=>c.content===homework.content).anchor.kind,'file');
 // Own comments are never tutor feedback and do not change the feedback fingerprint.
 assert.deepEqual(S.listFeedbackComments(h.deck.fileId).map(c=>c.id),['tutor1']);
 await h.cycle();await h.cycle();assert.equal(h.calls.creates.length,3,'retries never duplicate');
 const rows=F.listFindingComments({fileId:h.deck.fileId});assert.equal(rows.length,3);assert.ok(rows.every(r=>r.state==='posted'&&r.commentId&&r.disposition==='pending'));
 assert.equal(new Set(rows.map(r=>r.commentId)).size,3);
});

test('a lost create response is recovered from the comment marker, not posted twice',async()=>{
 const h=harness();h.failNextStore();h.command('ready');await h.cycle();
 assert.equal(h.calls.creates.length,1,'posting stops after the uncertain write');
 await h.cycle();
 assert.equal(h.calls.creates.length,3);assert.equal(h.bot.length,3);
 assert.ok(F.listFindingComments({fileId:h.deck.fileId}).every(r=>r.state==='posted'));
});

test('findings of a homework review are posted on the tutor deck and never on the student-visible homework Doc',async()=>{
 const h=harness({homeworkRun:true});h.command('ready');await h.cycle();
 assert.equal(h.run().state,'blocked');assert.equal(h.calls.creates.length,3);
 assert.ok(h.calls.creates.every(c=>c.fileId===h.deck.fileId));assert.equal(h.files[h.homework.fileId].comments.filter(c=>c.me).length,0);
 // Without a private deck in the same lesson nothing is posted at all.
 const lone=harness({homeworkRun:true});lone.services.sources=async()=>[lone.homework];lone.command('ready');await lone.cycle();
 assert.equal(lone.run().state,'blocked');assert.equal(lone.calls.creates.length,0);
 // A deck that fails the privacy check receives nothing.
 const shared=harness();shared.services.read=async s=>{if(s.kind==='slides'&&shared.run()?.state==='blocked')throw Error('privacy');return structuredClone(shared.files[s.fileId].snapshot);};shared.command('ready');await shared.cycle();
 assert.equal(shared.calls.creates.length,0);
 assert.throws(()=>F.assertPrivateDeck({...h.homework}),/privacy/);
});

test('the latest tutor reply decides; agent replies and empty replies are ignored',async()=>{
 const h=harness();h.command('ready');await h.cycle();const thread=findingFor(h,'הכותרת לא תואמת');
 h.reply(thread.id,'[MeaBeclick agent x.y]\nנכון',{agent:true});await h.cycle();
 assert.equal(F.listFindingComments({fileId:h.deck.fileId}).find(r=>r.commentId===thread.id).disposition,'pending');
 h.reply(thread.id,'נכון');h.reply(thread.id,'   ');h.reply(thread.id,'[MeaBeclick agent finding.zz]\nשגוי',{agent:true});await h.cycle();
 const row=F.listFindingComments({fileId:h.deck.fileId}).find(r=>r.commentId===thread.id);
 assert.equal(row.disposition,'accepted');assert.equal(row.tutorReply,'נכון');
 const ack=h.calls.replies.filter(r=>r.commentId===thread.id);assert.equal(ack.length,1);assert.equal(ack[0].resolve,false,'never resolved before the outcome is applied');assert.match(ack[0].text,/נכון/);
 await h.cycle();assert.equal(h.calls.replies.filter(r=>r.commentId===thread.id).length,1,'acknowledged once per tutor reply');
});

test('accepted findings and homework corrections enter their respective artifact queues',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 h.reply(findingFor(h,'הכותרת לא תואמת').id,'נכון');h.reply(findingFor(h,'ניסוח ארוך').id,'בנו ולא סמנו בשאלה הראשונה');await h.cycle();
 const deck=S.listFeedbackComments(h.deck.fileId),hw=S.listFeedbackComments(h.homework.fileId);
 assert.equal(deck.filter(c=>!c.deleted).length,2);
 assert.match(deck.find(c=>c.content.includes('הכותרת לא תואמת')).content,/אושר/);
 const correction=hw.find(c=>c.content.includes('בנו ולא סמנו'));
 assert.match(correction.content,/תיקון של המורה/);assert.equal(correction.location,'שיעורי בית, שאלה 1');
 const proposals=h.calls.proposals;h.command('ready');await h.cycle();assert.equal(h.calls.proposals,proposals+1);
 assert.ok(h.run().comments.every(c=>c.id!==correction.id));
});

test('disputing every serious finding records counterexamples and allows exactly one review-only recheck',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 const before=h.run(),proposals=h.calls.proposals,reviews=h.calls.reviews;
 h.reply(findingFor(h,'התשובה הנכונה').id,'שגוי');await h.cycle();
 assert.equal(h.run().state,'blocked','one serious finding is still undisputed');assert.equal(h.calls.reviews,reviews);
 assert.equal(countersOf(h).length,1);
 h.queueReview(passing(h.version));h.reply(findingFor(h,'הכותרת לא תואמת').id,'wrong');await h.cycle();
 const after=h.run();
 assert.equal(after.id,before.id);assert.equal(after.state,'awaiting-review');assert.equal(after.attempts,before.attempts+1,'attempts move forward, never reset');
 assert.equal(h.calls.proposals,proposals,'no creator call');assert.equal(h.calls.reviews,reviews+1);
 assert.deepEqual(after.proposal.patches,before.proposal.patches);
 const context=h.calls.reviewInputs.at(-1);assert.equal(context.stage,'disputed-review-recheck');assert.equal(context.reviewerDisputes.length,2);assert.ok(context.reviewerDisputes.every(d=>d.tutorReply&&d.finding.issue));
 const counter=countersOf(h);assert.equal(counter.length,2);
 for(const c of counter){assert.equal(c.evidence.fileId,h.deck.fileId);assert.ok(c.evidence.commentId);assert.equal(c.evidence.sourceRevision,'revision-1');assert.ok(c.finding.requestedChange);assert.ok(c.tutorReply);}
 // The outcome is recorded before any thread is resolved.
 const resolving=h.calls.replies.filter(r=>r.resolve);assert.equal(resolving.length,0);assert.ok(h.calls.replies.some(r=>r.key.startsWith('recheck.')));
 const grants=grantsOf(h);assert.equal(grants.length,1);assert.equal(grants[0].state,'completed');assert.equal(grants[0].outcome,'pass');
 await h.cycle();assert.equal(h.calls.reviews,reviews+1);assert.equal(h.calls.replies.filter(r=>r.resolve).length,0);
});

test('a second round of disputes on the same request never earns a second recheck',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 h.queueReview(revising(h.version));
 h.reply(findingFor(h,'התשובה הנכונה').id,'שגוי');h.reply(findingFor(h,'הכותרת לא תואמת').id,'שגוי');await h.cycle();
 assert.equal(h.run().state,'blocked');const reviews=h.calls.reviews;
 assert.equal(grantsOf(h)[0].outcome,'revise');
 assert.ok(h.calls.replies.filter(r=>r.key.startsWith('recheck.')).every(r=>!r.resolve),'a failed recheck leaves the threads open');
 // The recheck's own findings are posted under the new attempt and can be disputed, but the grant is spent.
 const fresh=h.bot.filter(c=>c.content.includes('התשובה הנכונה'));assert.equal(fresh.length,2);
 const second=fresh.find(c=>!c.replies.length);
 h.reply(second.id,'שגוי');h.reply(h.bot.filter(c=>c.content.includes('הכותרת לא תואמת')).find(c=>!c.replies.length).id,'שגוי');await h.cycle();await h.cycle();
 assert.equal(h.calls.reviews,reviews,'never a second recheck');assert.equal(h.run().state,'blocked');assert.equal(grantsOf(h).length,1);
 assert.match(h.calls.replies.find(r=>r.commentId===second.id).text,/כבר/);
});

test('job-scope findings come from a review-state native job once its native files exist',async()=>{
 const E=await import('../../src/lib/server/entities.ts');const J=await import('../../src/lib/server/native-learning/jobs.ts');
 const account=E.createAccount({name:'Synthetic',credential:'finding-account'});
 const student=E.createStudent({name:'Synthetic',code:'finding-student',accountId:account.id,credential:'finding-student'});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'3 יחידות',teacherId:null});
 const start=Date.now()+86_400_000;const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start:new Date(start).toISOString(),end:new Date(start+90*60_000).toISOString(),durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:student.id});
 const bundle=visualDeckFixture(),version=digest(bundle),deck={staffOnly:true,fileId:'job-deck-file-1',title:'מצגת',mimeType:SLIDES,kind:'slides',parentId:'parent12345',bookingId,version,model:'fixture',bundle};
 const validation={...passing(version),findings:[{severity:'minor',target:'class-check',issue:'אפשר לקצר',requestedChange:'קצרו'}]};
 handle().prepare(`UPDATE native_lesson_jobs SET state='failed',snapshot=json_set(snapshot,'$.validation',json(?)) WHERE booking_id=?`).run(JSON.stringify(validation),bookingId);
 assert.deepEqual(F.findingScopes([deck]),[],'no native files, no comments');
 handle().prepare(`UPDATE native_lesson_jobs SET state='review',bundle=? WHERE booking_id=?`).run(JSON.stringify({slides:{id:'another-deck-123'}}),bookingId);
 assert.deepEqual(F.findingScopes([deck]),[],'only the deck in this job receipt');
 handle().prepare(`UPDATE native_lesson_jobs SET bundle=? WHERE booking_id=?`).run(JSON.stringify({slides:{id:deck.fileId}}),bookingId);
 assert.deepEqual(F.findingScopes([deck]),[],'legacy deck can be registered with student audience');
 handle().prepare(`UPDATE native_lesson_jobs SET bundle=? WHERE booking_id=?`).run(JSON.stringify({version:1,state:'draft',notesLocation:'slides',reviewFolderId:deck.parentId,slides:{id:deck.fileId,mimeType:SLIDES}}),bookingId);
 const [scope]=F.findingScopes([deck]);assert.match(scope.scope,/^job:\d+:[a-f0-9]{64}$/);assert.equal(scope.deck.fileId,deck.fileId);assert.equal(scope.findings.length,1);assert.equal(scope.runId,null);
 assert.deepEqual(F.findingScopes([{...deck,version:'f'.repeat(64)}]),[],'findings of another candidate are never posted');
});

test('migration 073 upgrades a database already stamped with the rule-level migration',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {migrate}=await import('../../src/lib/server/migrations/index.ts');
 const {MIGRATIONS}=await import('../../src/lib/server/migrations/list.ts');
 const db=new DatabaseSync(':memory:');
 // PR #221 may be installed before this branch reaches main.
 const levels=MIGRATIONS.find(m=>m.name==='072_learning_feedback_rule_levels')??{version:72,name:'072_learning_feedback_rule_levels',sql:`
 ALTER TABLE learning_feedback_policies ADD COLUMN level INTEGER NOT NULL DEFAULT 4 CHECK (level IN (2,3,4,5));
 ALTER TABLE learning_feedback_policies ADD COLUMN scope_key TEXT DEFAULT 'math'
  CHECK ((level = 5 AND scope_key IS NULL) OR (level < 5 AND scope_key IS NOT NULL AND length(scope_key) > 0));
 ALTER TABLE learning_feedback_policies ADD COLUMN target TEXT NOT NULL DEFAULT 'generator' CHECK (target IN ('generator','reviewer','both'));
 ALTER TABLE learning_feedback_policies ADD COLUMN artifact_type TEXT NOT NULL DEFAULT 'any' CHECK (artifact_type IN ('slides','homework','game','chat','any'));
 ALTER TABLE learning_feedback_policies ADD COLUMN promoted_from INTEGER;
 `};
 migrate(db,[...MIGRATIONS.filter(m=>m.version<72),levels]);
 const prior=db.prepare('SELECT applied_at FROM schema_version WHERE version=72').get().applied_at;
 migrate(db);migrate(db);
 assert.ok(db.prepare('SELECT 1 FROM schema_version WHERE version=73').get());
 assert.equal(db.prepare('SELECT applied_at FROM schema_version WHERE version=72').get().applied_at,prior);
 assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='review_finding_comments'").get());
 assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='review_finding_counterexamples'").get());
 assert.ok(db.prepare("SELECT 1 FROM pragma_table_info('learning_feedback_policies') WHERE name='level'").get());
 db.close();
});

test('Drive staff ACL rejects unlisted and unidentifiable grants even on later permission pages',async()=>{
 const owner={type:'user',emailAddress:'owner@example.test',role:'owner'};
 let grant={type:'user',emailAddress:'assigned@example.test',role:'writer',permissionDetails:[{inherited:true}]};
 const api={scope:'s',async json(raw){
  const url=new URL(raw);
  if(!url.pathname.endsWith('/permissions'))return{id:'deck-file-123456',name:'deck',mimeType:SLIDES,parents:['parent12345'],owners:[{emailAddress:owner.emailAddress,me:true}],permissions:[owner]};
  return url.searchParams.has('pageToken')?{permissions:[grant]}:{permissions:[owner],nextPageToken:'second'};
 }};
 const verify=()=>G.verifyStaffDeck(api,'deck-file-123456','parent12345',owner.emailAddress,new Set(['assigned@example.test']));
 await verify();
 for(const untrusted of [
  {...grant,emailAddress:'student@example.test'},{...grant,emailAddress:'family@example.test'},{...grant,emailAddress:undefined},
  {...grant,type:'group'},{...grant,type:'domain'},{...grant,type:'anyone'}
 ]){grant=untrusted;await assert.rejects(verify,/privacy/);}
});

test('a reply with only a display name leaves the finding pending and gets an identity notice',async()=>{
 const h=harness();h.command('ready');await h.cycle();const thread=h.bot[0];
 h.reply(thread.id,'נכון',{me:false});await h.cycle();
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'pending');
 assert.ok(h.calls.replies.some(r=>r.commentId===thread.id&&r.key.startsWith('identity.')));
 h.reply(thread.id,'נכון',{me:false,authorEmail:'ASSIGNED@example.test'});await h.cycle();
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'accepted');
});

test('Drive ownership is preserved on parsed replies',async()=>{
 const api={scope:'s',async json(url){
  return url.includes('/replies')?{replies:[{id:'r1',content:'נכון',author:{me:true,displayName:'Owner'}}]}:{comments:[{id:'c1',content:'finding'}]};
 }};
 const [thread]=await G.listFeedbackComments(api,'deck-file-123456');
 assert.equal(thread.replies[0].me,true);
 assert.equal(thread.replies[0].authorEmail,undefined);
});

test('editing or deleting the deciding reply reconciles the stored disposition',async()=>{
 const h=harness();h.command('ready');await h.cycle();const thread=h.bot[0];
 h.reply(thread.id,'נכון');const deciding=h.reply(thread.id,'נכון');await h.cycle();
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'accepted');
 deciding.content='שגוי';await h.cycle();
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'disputed');
 assert.equal(countersOf(h).length,1);
 deciding.deleted=true;await h.cycle();await h.cycle();
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'pending');
});

test('two workers cannot repeat an in-flight or ambiguous POST before the marker appears',async()=>{
 const h=harness();h.command('ready');
 let started,timeout;const inFlight=new Promise(resolve=>{started=resolve;});
 const original=h.services.findingComments.create;let first,posts=0;
 h.services.findingComments.create=async(...args)=>{
  if(++posts!==1)return original(...args);
  first=args;started();return new Promise((_,reject)=>{timeout=reject;});
 };
 const worker1=h.cycle();await inFlight;
 const worker2=feedbackWorkflow(h.services);worker2.queue();await worker2.settled();
 assert.equal(posts,1,'the second worker stops at the unresolved write');
 timeout(Error('google'));await worker1;
 await h.cycle();assert.equal(posts,1,'an empty list does not confirm failure');
 await original(...first);await h.cycle();
 assert.equal(posts,3);assert.equal(h.bot.length,3);
 assert.ok(F.listFindingComments({fileId:h.deck.fileId}).every(r=>r.state==='posted'));
});

test('an identical patch under a replacement feedback fingerprint keeps the spent lesson recheck budget',async()=>{
 const h=harness();h.command('ready');await h.cycle();const original=h.run();
 for(const thread of h.bot)if(!thread.content.includes('ניסוח ארוך'))h.reply(thread.id,'שגוי');
 await h.cycle();
 h.files[h.deck.fileId].comments[0].content+='.';
 h.queueReview(revising(h.version));h.command('ready');await h.cycle();
 assert.notEqual(h.run().id,original.id);assert.deepEqual(h.run().proposal.patches,original.proposal.patches);
 const reviews=h.calls.reviews;
 for(const thread of h.bot.filter(c=>!c.replies.length&&!c.content.includes('ניסוח ארוך')))h.reply(thread.id,'שגוי');
 await h.cycle();assert.equal(h.calls.reviews,reviews);
});

test('expired recheck leases never enter the creator queue',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 for(const thread of h.bot)if(!thread.content.includes('ניסוח ארוך'))h.reply(thread.id,'שגוי');
 let signal,stop;const started=new Promise(r=>{signal=r;});
 h.services.review=async()=>{signal();return new Promise(r=>{stop=r;});};
 const oldWorker=h.cycle();await started;
 handle().prepare("UPDATE learning_feedback_runs SET lease_until='2000-01-01' WHERE id=?").run(h.run().id);
 assert.equal(S.claimFeedbackReview({id:h.run().id}),null);
 const proposals=h.calls.proposals;const recovery=feedbackWorkflow(h.services);recovery.queue();await recovery.settled();
 assert.equal(h.run().state,'blocked');assert.equal(h.calls.proposals,proposals);
 stop(passing(h.version));await oldWorker;
 assert.equal(h.run().state,'blocked');
});

test('homework recheck outcomes are delivered only on private deck threads',async()=>{
 const h=harness({homeworkRun:true});h.command('ready');await h.cycle();const before=h.calls.ordinaryReplies.length;
 for(const thread of h.bot)if(!thread.content.includes('ניסוח ארוך'))h.reply(thread.id,'שגוי');
 await h.cycle();
 assert.equal(h.run().state,'awaiting-review');
 assert.equal(h.calls.ordinaryReplies.length,before);
 assert.ok(h.calls.replies.filter(r=>r.key.startsWith('recheck.')).every(r=>r.fileId===h.deck.fileId&&!r.resolve));
});


function applyFixture(h){
 h.services.apply=async(snapshot,patches)=>{
  const targets=snapshot.targets.map(t=>{
   const patch=patches.find(p=>p.targetId===t.id);
   return patch?{...t,text:t.text.replace(patch.oldText,patch.newText)}:t;
  });
  return h.files[snapshot.fileId].snapshot={...snapshot,revision:'applied',contentHash:digest(targets),targets};
 };
}

test('a passing homework recheck resolves only after acceptance and verified application',async()=>{
 const h=harness({homeworkRun:true});h.command('ready');await h.cycle();
 for(const thread of h.bot)if(!thread.content.includes('ניסוח ארוך'))h.reply(thread.id,'שגוי');
 await h.cycle();
 assert.equal(h.calls.replies.filter(r=>r.resolve).length,0);
 applyFixture(h);h.command('accept');await h.cycle();
 assert.equal(h.run().state,'accepted');
 const resolved=h.calls.replies.filter(r=>r.resolve);
 assert.equal(resolved.length,2);
 assert.ok(resolved.every(r=>r.runState==='accepted'&&r.fileId===h.deck.fileId));
});

test('a disposition removed immediately before delivery keeps its thread open',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 const thread=findingFor(h,'הכותרת לא תואמת');
 const decision=h.reply(thread.id,'שגוי');
 h.reply(findingFor(h,'התשובה הנכונה').id,'שגוי');await h.cycle();
 applyFixture(h);const reply=h.services.findingReply;
 h.services.findingReply=async(...args)=>{
  if(args[1]===thread.id&&args[4])decision.deleted=true;
  return reply(...args);
 };
 h.command('accept');await h.cycle();
 assert.equal(h.run().state,'accepted');
 assert.equal(thread.resolved,false);
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'pending');
});

test('a missing decision tombstone cannot revive an older reply',async()=>{
 const h=harness();h.command('ready');await h.cycle();const thread=h.bot[0];
 h.reply(thread.id,'נכון');const deciding=h.reply(thread.id,'נכון');await h.cycle();
 thread.replies=thread.replies.filter(r=>r.id!==deciding.id);
 await h.cycle();
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'pending');
 h.reply(thread.id,'שגוי');await h.cycle();
 assert.equal(F.findingForComment(h.deck.fileId,thread.id).disposition,'disputed');
});

test('an API-confirmed rejection releases the write for a later retry',async()=>{
 const h=harness();const create=h.services.findingComments.create;
 h.services.findingComments.create=async()=>{throw new FG.FindingWriteRejected();};
 h.command('ready');await h.cycle();assert.equal(h.bot.length,0);
 h.services.findingComments.create=create;await h.cycle();assert.equal(h.bot.length,3);
});

test('normal comment pagination excludes finding threads before the collection cap',async()=>{
 let replyReads=0;
 const marker=F.findingMarker('a'.repeat(32));
 const api={scope:'s',async json(raw){
  const url=new URL(raw);
  if(url.pathname.endsWith('/replies')){replyReads++;return{replies:[]};}
  const page=Number(url.searchParams.get('pageToken')??0);
  if(page===6)return{comments:[{id:'tutor',content:'ordinary'}]};
  return{comments:Array.from({length:100},(_,i)=>({id:`finding-${page}-${i}`,content:marker})),nextPageToken:String(page+1)};
 }};
 const ordinary=await G.listFeedbackComments(api,'deck-file-123456',undefined,row=>!F.findingIdFromContent(row.content));
 assert.deepEqual(ordinary.map(c=>c.id),['tutor']);
 assert.equal(replyReads,1);
});

test('a native Slides target ID points to and quotes the live shape',()=>{
 const h=harness(),snapshot=h.files[h.deck.fileId].snapshot;
 const anchor=F.resolveFindingAnchor(h.deck.bundle,snapshot,'slide:shape1');
 assert.equal(anchor.pageId,'page-1');
 assert.equal(anchor.quote,snapshot.targets[0].text);
});

test('homework review quotes the addressed paragraph in the private deck comment',async()=>{
 const h=harness({homeworkRun:true});
 h.queueReview({...revising(h.version),findings:[{...FINDINGS[0],target:'doc:body:0'}]});
 h.command('ready');await h.cycle();
 h.files[h.homework.fileId].comments[0].content+='.';
 h.command('ready');await h.cycle();
 const comment=h.calls.creates.at(-1);
 assert.equal(comment.anchor.label,'שיעורי בית, פסקה 1');
 assert.equal(comment.anchor.quote,'1. שאלה ראשונה');
 assert.equal(comment.fileId,h.deck.fileId);
});

test('only active assigned tutors without a student or family identity enter the deck allowlist',async()=>{
 const E=await import('../../src/lib/server/entities.ts');
 const account=E.createAccount({name:'Synthetic ACL',credential:'finding-acl-account'});
 const student=E.createStudent({name:'Synthetic ACL',code:'finding-acl-student',accountId:account.id,credential:'finding-acl-student'});
 const teacher=(email,active=true)=>{
  const row=E.createTeacher({name:'Synthetic Tutor'});
  handle().prepare('UPDATE teachers SET email=?,active=? WHERE id=?').run(email,Number(active),row.id);
  return row.id;
 };
 const assigned=teacher('assigned-acl@example.test');
 const inactive=teacher('inactive-acl@example.test',false);
 const studentIdentity=teacher('student-acl@example.test');
 const familyIdentity=teacher('family-acl@example.test');
 teacher('unassigned-acl@example.test');
 const enroll=(subject,teacherId)=>E.upsertEnrollment({studentId:student.id,subject,teacherId});
 const primary=enroll('Math',assigned);
 enroll('Physics',inactive);enroll('Biology',studentIdentity);enroll('History',familyIdentity);
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run('family-acl@example.test',account.id);
 handle().prepare("INSERT INTO google_identities(subject,scope_kind,scope_id,email,created_at) VALUES('acl-subject','student',?,?,'2026-12-03')").run(student.id,'student-acl@example.test');
 const start=Date.now()+172_800_000;
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:primary.id,start:new Date(start).toISOString(),end:new Date(start+90*60_000).toISOString(),durationMin:90});
 assert.deepEqual([...F.assignedTutorEmails(bookingId)],['assigned-acl@example.test']);
 assert.throws(()=>F.assignedTutorEmails(-1),/privacy/);
});

test('a failed recheck keeps earlier findings without reposting them under the new attempt',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 for(const thread of h.bot)if(!thread.content.includes('ניסוח ארוך'))h.reply(thread.id,'שגוי');
 h.services.review=async()=>{throw Error('engine-quota');};
 await h.cycle();
 assert.equal(h.run().state,'blocked');
 assert.equal(h.bot.length,3);
 assert.equal(grantsOf(h)[0].outcome,'failed');
 const outcome=h.calls.replies.find(r=>r.key.startsWith('recheck.'));
 assert.match(outcome.text,/לא הושלמה/);
 assert.equal(outcome.resolve,false);
});

test('homework recheck carries pending verification along with the dispute instructions',async()=>{
 const h=harness({homeworkRun:true});h.command('ready');await h.cycle();
 const previous=h.run();
 handle().prepare('UPDATE learning_feedback_runs SET homework_edit_pending=1 WHERE id=?').run(previous.id);
 h.files[h.homework.fileId].comments[0].content+='.';
 h.queueReview(revising(h.version));h.command('ready');await h.cycle();
 for(const thread of h.bot.slice(3))if(!thread.content.includes('ניסוח ארוך'))h.reply(thread.id,'שגוי');
 await h.cycle();
 const context=h.calls.reviewInputs.at(-1);
 assert.equal(context.stage,'disputed-review-recheck');
 assert.equal(context.unverifiedHomework[0].id,previous.id);
 assert.match(context.instruction,/previous independent review/);
 assert.match(context.instruction,/previous unresolved edits/);
});
