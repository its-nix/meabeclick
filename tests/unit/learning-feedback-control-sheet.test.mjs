import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {fakeControlSheet} from '../google-control-fixture.mjs';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'feedback-control-')),'db.sqlite');
const S=await import('../../src/lib/server/learning-feedback/store.ts');
const G=await import('../../src/lib/server/learning-feedback/google.ts');
const C=await import('../../src/lib/server/learning-feedback/control.ts');
const R=await import('../../src/lib/server/learning-feedback/rules.ts');
const E=await import('../../src/lib/server/entities.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const{handle}=await import('../../src/lib/server/db.ts');
const index='teaching-index-12345',RULES='כללים מוצעים',QUALITY='איכות';
const row=(extra={})=>({runId:7,sourceFileId:'feedback-file-12345',text:'להציג דוגמה לפני תרגול',level:'2 · נושא',scope:'math-3u:stats',target:'מחולל',artifactType:'מצגות',evidence:2,replay:'לא הורץ',status:'ממתין לאישור כלל',command:{command:'accept-policy',token:'7.2'},...extra});
const topic=(extra={})=>({scope:'math-3u:stats',title:'סטטיסטיקה',reviewed:3,firstPass:{passed:2,of:3},findings:4,ruleSet:'1 כללים · abc',...extra});

test('rule and quality tabs are added once with Hebrew headers beside the existing tabs',async()=>{
 const api=fakeControlSheet();
 await G.syncFeedbackSheet(api,index,[],[]);
 await G.syncControlSheet(api,index,[row()],[topic()]);
 assert.deepEqual(api.sheets.map(s=>s.properties.title),['Learning Reviews','Learning Feedback',RULES,QUALITY]);
 const rules=api.tab(RULES),quality=api.tab(QUALITY);
 assert.deepEqual(rules.rows[0],['מזהה','כלל','רמה','תחולה','יעד','סוג חומר','ראיות','בדיקת שחזור','פעולה','מצב']);
 assert.deepEqual(rules.rows[1].filter((_,i)=>i!==8),['rule:7','להציג דוגמה לפני תרגול','2 · נושא','math-3u:stats','מחולל','מצגות','2','לא הורץ','ממתין לאישור כלל']);
 assert.deepEqual(quality.rows,[['תחולה','נושא','שיעורים שנבדקו','אישור בבדיקה ראשונה','ממצאי בדיקה','סט כללים פעיל'],['math-3u:stats','סטטיסטיקה','3','67% (2/3)','4','1 כללים · abc']]);
 assert.equal(rules.properties.rightToLeft,true);assert.equal(quality.properties.rightToLeft,true);assert.equal(quality.protected,true);
 const writes=api.requests.length;
 await G.syncControlSheet(api,index,[row()],[topic()]);
 await G.syncFeedbackSheet(api,index,[],[]);
 assert.equal(api.requests.length,writes,'an unchanged sync writes nothing');
 assert.equal(api.sheets.length,4);
});

test('a lost tab creation response is reconciled without duplicate tabs or rows',async()=>{
 const api=fakeControlSheet();api.lost=true;
 await assert.rejects(G.syncControlSheet(api,index,[row()],[topic()]),/lost sheet response/);
 await G.syncControlSheet(api,index,[row()],[topic()]);
 assert.equal(api.sheets.filter(s=>s.properties.title===RULES).length,1);
 assert.equal(api.tab(RULES).rows.filter(r=>r?.[0]==='rule:7').length,1);
});

test('a human tab with the same name is never claimed',async()=>{
 const api=fakeControlSheet();api.sheets.push({properties:{sheetId:5,title:QUALITY},developerMetadata:[],rows:[['שלי']],validation:new Map()});
 await assert.rejects(G.syncControlSheet(api,index,[],[]),/conflict/);
 assert.deepEqual(api.tab(QUALITY).rows,[['שלי']]);
});

test('every rule dropdown value maps to an existing owner command bound to its run',async()=>{
 const api=fakeControlSheet();
 const rows=[row(),row({runId:9,status:'פעיל',command:{command:'revoke-policy',token:'9.1'}}),row({runId:11,status:'בוטל',command:undefined})];
 const {commands}=await G.syncControlSheet(api,index,rows,[]);assert.deepEqual(commands,[]);
 const tab=api.tab(RULES);
 assert.deepEqual(tab.validation.get(1),['אישור כלל להמשך · בדיקה 7.2']);
 assert.deepEqual(tab.validation.get(2),['ביטול כלל להמשך · בדיקה 9.1']);
 assert.equal(tab.validation.get(3),undefined);
 tab.rows[1][8]=tab.validation.get(1)[0];tab.rows[2][8]=tab.validation.get(2)[0];
 const observed=await G.syncControlSheet(api,index,rows,[]);
 assert.deepEqual(observed.commands.map(c=>[c.fileId,c.command,c.reviewToken,c.row,c.sheetId]),[
  ['feedback-file-12345','accept-policy','7.2',1,tab.properties.sheetId],
  ['policy:9','revoke-policy','9.1',2,tab.properties.sheetId]]);
 for(const command of observed.commands)await G.ackFeedbackCommand(api,index,command);
 assert.equal(tab.rows[1][8],'');assert.equal(tab.rows[2][8],'');
 // Other actions typed into this tab are never forwarded.
 tab.rows[1][8]='אישור · בדיקה 7.2';tab.rows[2][8]='מוכן לסוכן';
 assert.deepEqual((await G.syncControlSheet(api,index,rows,[])).commands,[]);
});

test('a pending rule command freezes the displayed rule and a vanished rule is marked inactive',async()=>{
 const api=fakeControlSheet();await G.syncControlSheet(api,index,[row()],[]);
 const tab=api.tab(RULES);tab.rows[1][8]='אישור כלל להמשך · בדיקה 7.2';tab.rows[1][10]='הערה אנושית';
 const pending=await G.syncControlSheet(api,index,[row({text:'נוסח אחר',command:{command:'accept-policy',token:'7.3'}})],[]);
 assert.equal(tab.rows[1][1],'להציג דוגמה לפני תרגול');assert.equal(pending.commands[0].reviewToken,'7.2');
 tab.rows[1][8]='';
 await G.syncControlSheet(api,index,[row({runId:8})],[]);
 assert.equal(tab.rows[1][9],'ההצעה אינה בתוקף');assert.equal(tab.validation.get(1),undefined);
 assert.equal(tab.rows[1][10],'הערה אנושית');assert.equal(tab.rows[2][0],'rule:8');
});

test('the quality tab is overwritten each sync, shows unknown values as a dash and verifies readback',async()=>{
 const api=fakeControlSheet();
 await G.syncControlSheet(api,index,[],[topic(),topic({scope:'math-3u:prob',title:'הסתברות'})]);
 const tab=api.tab(QUALITY);tab.rows[1][2]='999';
 await G.syncControlSheet(api,index,[],[topic({reviewed:0,firstPass:null,findings:null,ruleSet:null})]);
 assert.deepEqual(tab.rows[1],['math-3u:stats','סטטיסטיקה','0','—','—','—']);
 assert.ok(!tab.rows.slice(2).some(r=>r?.some(Boolean)),'rows that left the data are cleared');
 api.dropWrites=true;
 await assert.rejects(G.syncControlSheet(api,index,[],[topic()]),/conflict/);
});

let serial=0;
function review(suggestion,comments,scope={level:2,scopeKey:'math-3u:stats',target:'generator',artifactType:'slides'}){
 const fileId='control-artifact-'+(++serial);
 S.registerFeedbackArtifact({fileId,title:'מצגת',mimeType:G.FEEDBACK_SLIDES,kind:'slides',sourceVersion:'v1'});
 S.ingestFeedbackComments(fileId,comments.map((content,i)=>({id:'comment'+i,content})));
 S.queueFeedbackReview(fileId,'revision','content');
 const run=S.claimFeedbackReview();
 const proposal={patches:[],summary:'הצעה',scope:'future-guidance',policySuggestion:suggestion,...scope};
 S.completeFeedbackReview({id:run.id,attempt:run.attempts,proposal,validation:{status:'pass'}});
 return {fileId,id:run.id,accept(){const applying=S.beginFeedbackApply({id:run.id,sourceRevision:'revision',contentHash:'content'});S.finishFeedbackApply({id:run.id,attempt:applying.attempts,result:{}});return S.getFeedbackReview(run.id);}};
}

test('the rule board follows each rule from proposal to approval and revocation',()=>{
 const waiting=review('כלל ממתין',['א','ב']);
 const accepted=review('כלל מאושר',['ג']);accepted.accept();
 const active=review('כלל פעיל',['ד','ה','ו']);active.accept();S.approveFeedbackPolicy(active.id);
 const repeat=review('כלל פעיל',['ז']);
 const revoked=review('כלל מבוטל',['ח']);revoked.accept();S.approveFeedbackPolicy(revoked.id);S.revokeFeedbackPolicy(revoked.id);
 const sources=new Set([waiting,accepted,active,repeat,revoked].map(r=>r.fileId));
 const board=new Map(C.ruleBoard(sources).map(r=>[r.runId,r]));
 assert.equal(board.get(waiting.id).command,undefined);assert.match(board.get(waiting.id).status,/ממתין לאישור ההצעה/);assert.equal(board.get(waiting.id).evidence,2);
 assert.deepEqual(board.get(accepted.id).command,{command:'accept-policy',token:accepted.id+'.2'});
 assert.deepEqual(board.get(active.id).command,{command:'revoke-policy',token:active.id+'.2'});
 assert.match(board.get(active.id).text,/^\[כלל #\d+\] כלל פעיל$/);assert.equal(board.get(active.id).status,'פעיל');assert.equal(board.get(active.id).evidence,4,'equivalent suggestions share their evidence');
 assert.equal(board.get(revoked.id).status,'בוטל');assert.equal(board.get(revoked.id).command,undefined);
 for(const value of board.values())assert.equal(value.replay,'לא הורץ');
 assert.deepEqual([board.get(waiting.id).level,board.get(waiting.id).scope,board.get(waiting.id).target,board.get(waiting.id).artifactType],['2 · נושא','math-3u:stats','מחולל','מצגות']);
 const offline=C.ruleBoard(new Set()).find(r=>r.runId===accepted.id);
 assert.equal(offline.command,undefined,'a proposal whose source is gone cannot be approved from the board');
});

function lesson(validation,parent,skillKeys=['stats']){
 const n=++serial,account=E.createAccount({name:'Synthetic',credential:'quality-account-'+n});
 const student=E.createStudent({name:'Synthetic',code:'quality-student-'+n,accountId:account.id,credential:'quality-student-'+n});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'3 יחידות',teacherId:null});
 const start=Date.now()+n*8*3_600_000;
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start:new Date(start).toISOString(),end:new Date(start+90*60_000).toISOString(),durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:student.id});
 const context={subject:'math',templateId:'math-3u',skillKeys,artifactTypes:['slides','homework','game'],role:'reviewer'};
 const report=(status,findings,hash)=>({status,contentHash:hash,findings:Array.from({length:findings},()=>({severity:'major',target:'x',issue:'x',requestedChange:'x'}))});
 const snapshot={...J.getNativeLessonJob(bookingId).snapshot,reviewerPolicy:{context,rules:[],hash:'x'},...(validation?{validation:report(...validation)}:{}),...(parent?{reviewParentValidation:report(...parent)}:{})};
 handle().prepare('UPDATE native_lesson_jobs SET snapshot=? WHERE booking_id=?').run(JSON.stringify(snapshot),bookingId);
}

test('quality metrics come from stored lesson reviews and stay unknown without them',()=>{
 lesson(['pass',1,'a']);
 lesson(['pass',0,'c'],['revise',3,'b']);
 lesson(['revise',2,'d'],['revise',2,'d']); // a reserved repair that has not been reviewed yet
 lesson(null,null);
 lesson(null,null,['prob']);
 const quality=new Map(C.topicQuality().map(q=>[q.scope,q]));
 const stats=quality.get('math-3u:stats');
 assert.deepEqual([stats.reviewed,stats.firstPass,stats.findings],[3,{passed:1,of:3},6]);
 assert.equal(stats.title,'מתמטיקה 3 יח"ל · סטטיסטיקה והתפלגות נורמלית');
 const prob=quality.get('math-3u:prob');
 assert.deepEqual([prob.reviewed,prob.firstPass,prob.findings],[0,null,null]);
 const rules=R.selectRunRules({subject:'math',templateId:'math-3u',skillKeys:['math-3u:stats'],artifactTypes:['slides','homework','game'],role:'generator'});
 assert.equal(stats.ruleSet,`${rules.length} כללים · ${R.feedbackPolicyHash(rules).slice(0,12)}`);
});

test('a rule whose curriculum key was renamed stays on the board and can still be revoked',()=>{
 const active=review('כלל פעיל עם מפתח ישן',['א']);active.accept();S.approveFeedbackPolicy(active.id);
 const revoked=review('כלל מבוטל עם מפתח ישן',['ב']);revoked.accept();S.approveFeedbackPolicy(revoked.id);S.revokeFeedbackPolicy(revoked.id);
 const pending=review('הצעה עם מפתח ישן',['ג']);pending.accept();
 const gone='math-3u:gone';
 for(const run of [active,revoked,pending])handle().prepare("UPDATE learning_feedback_runs SET proposal=json_set(proposal,'$.scopeKey',?) WHERE id=?").run(gone,run.id);
 for(const run of [active,revoked])handle().prepare('UPDATE learning_feedback_policies SET scope_key=? WHERE run_id=?').run(gone,run.id);
 const board=new Map(C.ruleBoard(new Set([active.fileId,revoked.fileId,pending.fileId])).map(r=>[r.runId,r]));
 assert.deepEqual([board.get(active.id).status,board.get(active.id).scope,board.get(active.id).command],['פעיל',gone,{command:'revoke-policy',token:active.id+'.2'}]);
 assert.equal(board.get(active.id).evidence,1);
 assert.deepEqual([board.get(revoked.id).status,board.get(revoked.id).command],['בוטל',undefined]);
 assert.equal(board.get(pending.id).scope,gone);assert.match(board.get(pending.id).status,/התחולה אינה קיימת/);
 assert.equal(board.get(pending.id).command,undefined,'an approval that must fail is never offered');
});
