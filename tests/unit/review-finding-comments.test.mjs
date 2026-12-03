import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'finding-comments-')),'db.sqlite');
const S=await import('../../src/lib/server/learning-feedback/store.ts');
const F=await import('../../src/lib/server/learning-feedback/findings.ts');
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
 const deck={fileId:'finding-deck-'+n+'-xxxx',title:'מצגת למורה',mimeType:SLIDES,kind:'slides',parentId:'parent12345',bookingId:null,version,model:'fixture',bundle};
 const homework={fileId:'finding-homework-'+n+'-xx',title:'שיעורי בית',mimeType:DOC,kind:'homework',parentId:'parent12345',bookingId:null,version,model:'fixture',bundle};
 const files={[deck.fileId]:{snapshot:{fileId:deck.fileId,mimeType:SLIDES,revision:'revision-1',contentHash:'content-1',targets:deckTargets(bundle),pageCount:41},comments:[]},
  [homework.fileId]:{snapshot:{fileId:homework.fileId,mimeType:DOC,revision:'doc-1',contentHash:'doc-content-1',targets:[{id:'doc:body:0',text:'1. שאלה ראשונה',kind:'doc',startIndex:1,endIndex:15,editable:true}]},comments:[]}};
 const origin=homeworkRun?homework:deck;
 files[origin.fileId].comments.push({id:'tutor1',content:'הניסוח לא ברור',quotedText:'השטח מלמד',resolved:false,deleted:false,replies:[]});
 let commentSerial=0,command=null,reviewQueue=[revising(version)],failStore=false;
 const calls={proposals:0,reviews:0,creates:[],replies:[],reviewInputs:[]};
 const proposal=homeworkRun?{patches:[{targetId:'doc:body:0',oldText:'שאלה ראשונה',newText:'שאלה פותחת'}],summary:'ניסוח'}:{patches:[{targetId:'slide:shape1',oldText:'השטח מלמד',newText:'השטח מסביר'}],summary:'ניסוח ידידותי'};
 const sources=[deck,homework];
 const services={enabled:()=>true,assertCurrent(){},sources:async()=>sources,
  comments:async s=>structuredClone(files[s.fileId].comments).map(({me,...c})=>c),read:async s=>structuredClone(files[s.fileId].snapshot),
  sheet:async()=>({commands:command?[command]:[]}),ack:async()=>{command=null;},
  propose:async()=>{calls.proposals++;return structuredClone(proposal);},
  review:async input=>{calls.reviews++;calls.reviewInputs.push(structuredClone(input.context));return structuredClone(reviewQueue.shift()??passing(version));},
  evidence:async()=>[{name:'native.png',path:'/private/fixture.png',sha256:'c'.repeat(64)}],
  apply:async()=>{throw Error('not used');},
  reply:async()=>{},
  findingComments:{
   list:async s=>files[s.fileId].comments.filter(c=>c.me).map(c=>({id:c.id,content:c.content,me:true,deleted:!!c.deleted})),
   create:async(s,content,anchor)=>{const id='bot'+(++commentSerial);files[s.fileId].comments.push({id,content,me:true,resolved:false,deleted:false,replies:[]});calls.creates.push({fileId:s.fileId,content,anchor});if(failStore){failStore=false;throw Error('google_response');}return id;},
  },
  findingReply:async(s,commentId,key,text,resolve)=>{const c=files[s.fileId].comments.find(c=>c.id===commentId);calls.replies.push({fileId:s.fileId,commentId,key,text,resolve,runState:S.listFeedbackReviews(origin.fileId)[0]?.state});if(!c.replies.some(r=>r.key===key))c.replies.push({id:'agent-'+key,key,content:`[MeaBeclick agent ${key}]\n${text}`,agent:true,deleted:false});if(resolve)c.resolved=true;},
 };
 const flow=feedbackWorkflow(services);
 return{flow,services,calls,deck,homework,origin,files,
  get bot(){return files[deck.fileId].comments.filter(c=>c.me);},
  reply(commentId,content,{agent=false}={}){const c=files[deck.fileId].comments.find(c=>c.id===commentId);c.replies.push({id:'r'+(++commentSerial),content,agent,deleted:false});},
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
 assert.equal(body.content,'🤖 בודק: גוף');assert.deepEqual(JSON.parse(body.anchor),{r:'head',a:[{page:{p:7,mp:41}}]});assert.deepEqual(body.quotedFileContent,{mimeType:'text/plain',value:'כותרת'});
 await FG.createFindingComment(api,'deck-file-123456','גוף',{kind:'file',label:'כל המצגת'});assert.equal(JSON.parse(requests[1].init.body).anchor,undefined);
 const listed=await FG.listAgentFindingComments(api,'deck-file-123456');assert.deepEqual(listed.map(c=>[c.id,c.me,c.deleted]),[['c1',true,false],['c2',true,true],['c3',false,false]]);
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

test('accepted findings and free-text corrections join the existing feedback proposal flow on the deck',async()=>{
 const h=harness();h.command('ready');await h.cycle();
 h.reply(findingFor(h,'הכותרת לא תואמת').id,'נכון');h.reply(findingFor(h,'ניסוח ארוך').id,'בנו ולא סמנו בשאלה הראשונה');await h.cycle();
 const feedback=S.listFeedbackComments(h.deck.fileId);assert.equal(feedback.length,3);assert.ok(feedback.some(c=>c.id==='tutor1'));
 const accepted=feedback.find(c=>c.content.includes('הכותרת לא תואמת')),correction=feedback.find(c=>c.content.includes('בנו ולא סמנו'));
 assert.match(accepted.content,/אושר/);assert.match(correction.content,/תיקון של המורה/);assert.equal(correction.location,'שיעורי בית, שאלה 1');
 const corrected=F.listFindingComments({fileId:h.deck.fileId}).find(r=>r.disposition==='correction');assert.match(h.calls.replies.find(r=>r.commentId===corrected.commentId).text,/תיקון/);
 // The tutor's existing "ready" is still the trigger; the proposal sees both requests.
 const proposals=h.calls.proposals;h.command('ready');await h.cycle();assert.equal(h.calls.proposals,proposals+1);
 const ids=h.run().comments.map(c=>c.id);assert.ok(ids.includes(accepted.id)&&ids.includes(correction.id));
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
 const resolving=h.calls.replies.filter(r=>r.resolve);assert.equal(resolving.length,2);assert.ok(resolving.every(r=>r.runState==='awaiting-review'));
 const grants=grantsOf(h);assert.equal(grants.length,1);assert.equal(grants[0].state,'completed');assert.equal(grants[0].outcome,'pass');
 await h.cycle();assert.equal(h.calls.reviews,reviews+1);assert.equal(h.calls.replies.filter(r=>r.resolve).length,2);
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
 const bundle=visualDeckFixture(),version=digest(bundle),deck={fileId:'job-deck-file-1',title:'מצגת',mimeType:SLIDES,kind:'slides',parentId:'p',bookingId,version,model:'fixture',bundle};
 const validation={...passing(version),findings:[{severity:'minor',target:'class-check',issue:'אפשר לקצר',requestedChange:'קצרו'}]};
 handle().prepare(`UPDATE native_lesson_jobs SET state='failed',snapshot=json_set(snapshot,'$.validation',json(?)) WHERE booking_id=?`).run(JSON.stringify(validation),bookingId);
 assert.deepEqual(F.findingScopes([deck]),[],'no native files, no comments');
 handle().prepare(`UPDATE native_lesson_jobs SET state='review',bundle=? WHERE booking_id=?`).run(JSON.stringify({slides:{id:'another-deck-123'}}),bookingId);
 assert.deepEqual(F.findingScopes([deck]),[],'only the deck in this job receipt');
 handle().prepare(`UPDATE native_lesson_jobs SET bundle=? WHERE booking_id=?`).run(JSON.stringify({slides:{id:deck.fileId}}),bookingId);
 const [scope]=F.findingScopes([deck]);assert.match(scope.scope,/^job:\d+:[a-f0-9]{64}$/);assert.equal(scope.deck.fileId,deck.fileId);assert.equal(scope.findings.length,1);assert.equal(scope.runId,null);
 assert.deepEqual(F.findingScopes([{...deck,version:'f'.repeat(64)}]),[],'findings of another candidate are never posted');
});

test('finding storage is append-only for counterexamples and a recheck grant is unique per request',()=>{
 const sql=handle().prepare("SELECT sql FROM sqlite_master WHERE name IN ('review_finding_comments','review_finding_counterexamples','review_finding_rechecks')").all().map(r=>r.sql).join('\n');
 assert.match(sql,/disposition TEXT NOT NULL DEFAULT 'pending' CHECK\(disposition IN \('pending','accepted','disputed','correction'\)\)/);
 assert.match(sql,/run_id INTEGER NOT NULL UNIQUE/);
 assert.match(sql,/UNIQUE\(finding_id,tutor_reply_id\)/);
});
