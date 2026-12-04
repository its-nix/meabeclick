import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {fakeControlSheet,fakeGuideDoc} from '../google-control-fixture.mjs';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'feedback-guide-')),'db.sqlite');
const S=await import('../../src/lib/server/learning-feedback/store.ts');
const G=await import('../../src/lib/server/learning-feedback/google.ts');
const D=await import('../../src/lib/server/learning-feedback/guidelines.ts');
const C=await import('../../src/lib/server/learning-feedback/control.ts');
const{feedbackWorkflow}=await import('../../src/lib/server/learning-feedback/worker.ts');
const{checkedFeedbackProposal,proposeFeedbackFix}=await import('../../src/lib/server/learning-feedback/proposal.ts');
const{handle}=await import('../../src/lib/server/db.ts');
const grants=(file,extra)=>({permissions:extra??(file.permissions??[]).map(p=>({role:p.emailAddress==='owner@example.test'?'owner':'writer',...p}))});
const ownedByUs=[{emailAddress:'owner@example.test',me:true}];
const rule=(id,level,scopeKey,artifactType,guidance,target='generator')=>({id,runId:100+id,guidance,level,scopeKey,target,artifactType,createdAt:'2026-12-03T10:00:00.000Z',revokedAt:null});

test('the guidelines render active rules by level, track, topic and artifact with stable markers',()=>{
 const paragraphs=D.renderGuidelines([
  rule(1,2,'math-3u:stats','slides','כלל נושא'),
  rule(2,3,'math-3u','homework','כלל מסלול'),
  rule(3,4,'math','any','כלל מתמטיקה'),
  rule(4,5,null,'slides','כלל כללי למצגות','both'),
  rule(5,5,null,'any','כלל כללי\nבשתי שורות','reviewer'),
  {...rule(6,5,null,'any','כלל שבוטל'),revokedAt:'2026-12-03T11:00:00.000Z'},
 ]);
 assert.deepEqual(paragraphs.slice(2).map(p=>[p.style,p.text]),[
  ['HEADING_1','כללי'],
  ['HEADING_3','כל החומרים'],['NORMAL_TEXT','[כלל #5 · 2026-12-03] כלל כללי בשתי שורות · יעד: בודק'],
  ['HEADING_3','מצגות'],['NORMAL_TEXT','[כלל #4 · 2026-12-03] כלל כללי למצגות · יעד: מחולל ובודק'],
  ['HEADING_1','מתמטיקה'],
  ['HEADING_3','כל החומרים'],['NORMAL_TEXT','[כלל #3 · 2026-12-03] כלל מתמטיקה · יעד: מחולל'],
  ['HEADING_1','מתמטיקה 3 יח"ל'],
  ['HEADING_3','שיעורי בית'],['NORMAL_TEXT','[כלל #2 · 2026-12-03] כלל מסלול · יעד: מחולל'],
  ['HEADING_2','סטטיסטיקה והתפלגות נורמלית'],
  ['HEADING_3','מצגות'],['NORMAL_TEXT','[כלל #1 · 2026-12-03] כלל נושא · יעד: מחולל'],
 ]);
 assert.deepEqual(paragraphs[0],{style:'TITLE',text:'מדריך ההוראה'});
 assert.doesNotMatch(paragraphs[1].text,/כלל #\d/);
 assert.match(D.renderGuidelines([]).at(-1).text,/אין כרגע כללים פעילים/);
});

test('a rule is dated by the day in Israel on which it was approved',()=>{
 const late={...rule(8,5,null,'any','כלל שאושר אחרי חצות'),createdAt:'2026-12-02T22:30:00.000Z'};
 assert.match(D.renderGuidelines([late]).at(-1).text,/^\[כלל #8 · 2026-12-03\]/);
});

test('the guide Doc is regenerated one way with a revision guard, readback and minimal rewrites',async()=>{
 const api=fakeGuideDoc(),verified=[];const verify=async()=>{verified.push(api.batches.length);};
 const first=D.renderGuidelines([rule(1,5,null,'any','כלל ראשון'),rule(2,4,'math','any','כלל שני')]);
 await G.syncGuideDoc(api,api.documentId,first,verify);
 assert.equal(api.text(),first.map(p=>p.text+'\n').join('')+'\n');
 assert.deepEqual(api.paragraphs().slice(0,3).map(p=>[p.style,p.direction]),[['TITLE','RIGHT_TO_LEFT'],['NORMAL_TEXT','RIGHT_TO_LEFT'],['HEADING_1','RIGHT_TO_LEFT']]);
 assert.equal(api.batches[0].writeControl.requiredRevisionId,'r1');assert.deepEqual(verified,[0,0],'readers are checked before reading and again before writing');
 await G.syncGuideDoc(api,api.documentId,first,verify);assert.equal(api.batches.length,1,'unchanged guidelines are not rewritten');
 const changed=D.renderGuidelines([rule(1,5,null,'any','כלל ראשון'),rule(3,4,'math','any','כלל שלישי')]);
 const kept=api.paragraphs().find(p=>p.text.includes('כלל ראשון'));
 await G.syncGuideDoc(api,api.documentId,changed,verify);
 assert.ok(api.batches[1].requests.find(r=>r.deleteContentRange).deleteContentRange.range.startIndex>=kept.endIndex,'unchanged rules keep their comment anchors');
 assert.equal(api.text(),changed.map(p=>p.text+'\n').join('')+'\n');
 // Appending, truncating and hand edits all converge on the same text.
 api.type('טקסט שנוסף ביד');await G.syncGuideDoc(api,api.documentId,changed,verify);assert.equal(api.text(),changed.map(p=>p.text+'\n').join('')+'\n');
 const empty=D.renderGuidelines([]);await G.syncGuideDoc(api,api.documentId,empty,verify);assert.equal(api.text(),empty.map(p=>p.text+'\n').join('')+'\n');
 await G.syncGuideDoc(api,api.documentId,first,verify);assert.equal(api.text(),first.map(p=>p.text+'\n').join('')+'\n');
 api.lost=true;await assert.rejects(G.syncGuideDoc(api,api.documentId,empty,verify),/lost doc response/);
 const writes=api.batches.length;await G.syncGuideDoc(api,api.documentId,empty,verify);assert.equal(api.batches.length,writes);
 api.humanEdit=true;await assert.rejects(G.syncGuideDoc(api,api.documentId,first,verify),/conflict/);assert.equal(api.batches.length,writes);
});

test('only the owner and assigned tutors may share the guide before any write',async()=>{
 const docId='teaching-guide-doc-12345',parent='teaching-workspace-1';let change={};
 const owner={type:'user',emailAddress:'owner@example.test'},tutor={type:'user',emailAddress:'Tutor@example.test'};
 let effective;const file=()=>({id:docId,mimeType:G.FEEDBACK_DOC,parents:[parent],owners:ownedByUs,permissions:[owner,tutor],appProperties:{meaCentralScope:'scope'},...change});
 const api={scope:'scope',json:async url=>url.includes('/permissions?')?(assert.match(url,/includePermissionsForView=published/),grants(file(),effective)):file()};
 const verify=()=>G.verifyGuideDoc(api,docId,parent,'owner@example.test',['tutor@example.test']);
 await verify();
 for(const [value,error]of [[{permissions:[owner,{type:'user',emailAddress:'family@example.test'}]},'privacy'],[{permissions:[owner,{type:'anyone'}]},'privacy'],[{permissions:[owner,{type:'domain',emailAddress:'tutor@example.test'}]},'privacy'],[{permissions:[owner,{type:'group',emailAddress:'tutor@example.test'}]},'privacy'],[{permissions:[owner,{type:'user'}]},'privacy'],[{permissions:undefined},'privacy'],[{owners:[{emailAddress:'tutor@example.test'}]},'ownership'],[{parents:['elsewhere-folder']},'conflict'],[{trashed:true},'conflict'],[{appProperties:{}},'conflict'],[{mimeType:G.FEEDBACK_SHEET},'conflict']]){change=value;await assert.rejects(verify(),new RegExp(error));}
 change={};await verify();
 const held={...owner,role:'owner'};
 for(const value of [[held,{type:'user',role:'reader',emailAddress:'family@example.test'}],[held,{type:'anyone',role:'reader',view:'published'}],[held,{...tutor,role:'reader',view:'published'}],[{...tutor,role:'writer'}]]){effective=value;await assert.rejects(verify(),/privacy/);}
 effective=undefined;
 for(const value of [{owners:[{emailAddress:'owner@example.test',me:false}]},{parents:[parent,'second-folder-1']}]){change=value;await assert.rejects(verify(),/privacy/);}
 change={permissions:[owner,{type:'user',emailAddress:'family@example.test'}]};const doc=fakeGuideDoc(docId);
 await assert.rejects(G.syncGuideDoc(doc,docId,D.renderGuidelines([]),verify),/privacy/);assert.equal(doc.batches.length,0);
});

test('the guide Doc is only created inside a folder shared with nobody but the owner and tutors',async()=>{
 const docId='teaching-guide-doc-12345',folderId='teaching-workspace-1',rootId='learning-root-12345';
 const owner={type:'user',emailAddress:'owner@example.test'},tutor={type:'user',emailAddress:'tutor@example.test'};
 let folder={},doc={},created=0,inherited;
 const folderFile=()=>({id:folderId,mimeType:'application/vnd.google-apps.folder',parents:[rootId],owners:ownedByUs,permissions:[owner,tutor],...folder});
 const docFile=()=>({id:docId,mimeType:G.FEEDBACK_DOC,parents:[folderId],owners:ownedByUs,permissions:[owner,tutor],appProperties:{meaCentralScope:'scope'},...doc});
 const api={scope:'scope',
  async json(url){const file=url.includes(`/${folderId}`)?folderFile():docFile();return url.includes('/permissions?')?grants(file,file.id===folderId?inherited:undefined):file;},
  async native(key,name,type,parent){created++;assert.deepEqual([key,name,type,parent],['teaching-guidelines','מדריך ההוראה',G.FEEDBACK_DOC,folderId]);return{file:{id:docId}};}};
 const open=()=>D.openGuideDoc(api,{folderId,parentId:rootId,ownerEmail:'owner@example.test',tutorEmails:['tutor@example.test']});
 for(const[value,error]of [[{permissions:[owner,{type:'user',emailAddress:'family@example.test'}]},'privacy'],[{permissions:[owner,{type:'anyone'}]},'privacy'],[{permissions:[owner,{type:'domain',emailAddress:'tutor@example.test'}]},'privacy'],[{permissions:[owner,{type:'group',emailAddress:'tutor@example.test'}]},'privacy'],[{permissions:undefined},'privacy'],[{owners:[{emailAddress:'tutor@example.test'}]},'ownership'],[{parents:['elsewhere-folder']},'conflict'],[{trashed:true},'conflict'],[{mimeType:G.FEEDBACK_DOC},'conflict']]){folder=value;await assert.rejects(open(),new RegExp(error));}
 folder={};inherited=[{...owner,role:'owner'},{type:'user',role:'reader',emailAddress:'family@example.test',permissionDetails:[{inherited:true}]}];await assert.rejects(open(),/privacy/);inherited=undefined;
 assert.equal(created,0,'nothing is created before the folder sharing is accepted');
 assert.equal(await open(),docId);assert.equal(created,1);
 doc={permissions:[owner,{type:'anyone'}]};await assert.rejects(open(),/privacy/);
});

test('guide readers are active tutors whose address is not also a family or student sign-in',()=>{
 handle().prepare("INSERT INTO teachers(name,email,active) VALUES('פעיל',' Active@Example.test ',1),('לשעבר','former@example.test',0),('הורה','parent@example.test',1),('תלמיד','pupil@example.test',1)").run();
 handle().prepare("INSERT INTO accounts(name,credential,created_at,email) VALUES('Synthetic','guide-reader-account','2026-12-03T10:00:00.000Z','Parent@example.test')").run();
 handle().prepare("INSERT INTO google_identities(subject,scope_kind,scope_id,email,created_at) VALUES('synthetic-subject','student',999,'pupil@example.test','2026-12-03T10:00:00.000Z')").run();
 assert.deepEqual(D.guideReaders(),['active@example.test']);
});

test('comments map to a rule only through the quoted line, never by guessing',()=>{
 const rules=[rule(12,5,null,'any','להציג דוגמה לפני תרגול'),rule(3,4,'math','any','להציג יחידות מידה בתשובה'),rule(4,4,'math','slides','כלל עם "מירכאות" בנוסח')];
 const id=quotedText=>D.commentRuleId({id:'c',content:'כלל #3 לא ברור',...(quotedText?{quotedText}:{})},rules);
 assert.equal(id('[כלל #12 · 2026-12-03]'),12);
 assert.equal(id('דוגמה לפני תרגול'),12);
 assert.equal(id('כלל עם &quot;מירכאות&quot; בנוסח'),4);
 assert.equal(id('להציג'),null,'ambiguous wording');
 assert.equal(id('[כלל #99 · 2026-12-03]'),null);
 assert.equal(id('כלל #12 וגם כלל #3'),null);
 assert.equal(id(undefined),null);
});

function seedRule(guidance){
 const fileId='seed-artifact-'+guidance.length+'-12345';
 S.registerFeedbackArtifact({fileId,title:'מצגת',mimeType:G.FEEDBACK_SLIDES,kind:'slides',sourceVersion:'v1'});
 S.ingestFeedbackComments(fileId,[{id:'seed-comment',content:'משוב'}]);
 S.queueFeedbackReview(fileId,'revision','content');const run=S.claimFeedbackReview();
 S.completeFeedbackReview({id:run.id,attempt:run.attempts,proposal:{patches:[],summary:'הצעה',scope:'future-guidance',policySuggestion:guidance,level:2,scopeKey:'math-3u:stats',target:'both',artifactType:'slides'},validation:{status:'pass'}});
 const applying=S.beginFeedbackApply({id:run.id,sourceRevision:'revision',contentHash:'content'});
 S.finishFeedbackApply({id:run.id,attempt:applying.attempts,result:{}});
 S.approveFeedbackPolicy(run.id);
 return Number(handle().prepare('SELECT id FROM learning_feedback_policies WHERE run_id=?').get(run.id).id);
}

test('a comment on a rule becomes an owner-approved request for that rule id',async()=>{
 const docId='teaching-guide-doc-12345',ruleId=seedRule('להציג דוגמה לפני תרגול');
 const before=S.listFeedbackPolicies().length;
 const comments=[{id:'guide-comment',content:'עדיף שתי דוגמאות',quotedText:`[כלל #${ruleId} · 2026-12-03] להציג דוגמה`,replies:[]},{id:'general-comment',content:'מסמך יפה',replies:[]}];
 const [source,...others]=D.guideSources({docId,parentId:'teaching-workspace-1',comments,bundle:visualDeckFixture(),model:'fixture'});
 assert.equal(others.length,0);assert.equal(D.feedbackDriveId(source.fileId),docId);assert.equal(source.kind,'guide');assert.match(source.title,new RegExp(`#${ruleId}$`));
 const sheet=fakeControlSheet(),index='teaching-index-12345',seen={replies:[],reviews:[],applies:0,guides:0};
 const services={enabled:()=>true,assertCurrent(){},sources:async()=>[source],comments:async s=>D.guideComments(s.fileId,comments),read:async s=>D.guideSnapshot(s.fileId),
  sheet:(artifacts,items)=>G.syncFeedbackSheet(sheet,index,artifacts,items),ack:c=>G.ackFeedbackCommand(sheet,index,c),
  control:(rules,quality)=>G.syncControlSheet(sheet,index,rules,quality),guide:async()=>{seen.guides++;},
  propose:async({snapshot})=>checkedFeedbackProposal({patches:[],summary:'שתי דוגמאות',scope:'future-guidance',policySuggestion:'להציג שתי דוגמאות לפני תרגול'},snapshot),
  review:async input=>{seen.reviews.push(input);return{status:'pass',findings:[]};},evidence:async()=>[],apply:async()=>{seen.applies++;throw Error('the guide is never patched');},
  reply:async(s,comment,_run,_text,resolve)=>{seen.replies.push([D.feedbackDriveId(s.fileId),comment.id,resolve]);}};
 const flow=feedbackWorkflow(services),cycle=async()=>{flow.queue();await flow.settled();assert.deepEqual(flow.status().lastCycle.errors,{});};
 await cycle();assert.equal(seen.guides,1);
 const rulesTab=sheet.tab('כללים מוצעים'),reviews=sheet.tab('Learning Reviews');
 const ruleRow=text=>rulesTab.rows.findIndex(r=>r?.[1]?.includes(text));
 assert.match(rulesTab.rows[ruleRow(`[כלל #${ruleId}]`)][9],/^פעיל · הערה במדריך: עדיף שתי דוגמאות$/);
 assert.match(reviews.rows[1][1],new RegExp(`#${ruleId}$`));
 reviews.rows[1][8]='מוכן לסוכן';await cycle();
 const run=S.listFeedbackReviews(source.fileId)[0];
 assert.equal(run.state,'awaiting-review');
 assert.equal(run.proposal.sourceSnapshot.rule.id,ruleId);assert.equal(run.proposal.sourceSnapshot.targets[0].id,`rule:${ruleId}`);
 assert.equal(seen.reviews[0].context.nativeSnapshot.rule.id,ruleId);assert.match(seen.reviews[0].context.scope,/future-guidance-only/);
 assert.deepEqual([run.proposal.level,run.proposal.scopeKey,run.proposal.target,run.proposal.artifactType],[2,'math-3u:stats','both','slides'],'an edit keeps the rule scope');
 assert.equal(S.listFeedbackPolicies().length,before,'a comment never activates anything');
 reviews.rows[1][8]=`אישור · בדיקה ${reviews.rows[1][6]}`;await cycle();
 assert.equal(S.getFeedbackReview(run.id).state,'accepted');assert.equal(S.listFeedbackPolicies().length,before);
 const proposed=ruleRow('להציג שתי דוגמאות');
 assert.equal(rulesTab.rows[proposed][9],`ממתין לאישור כלל · מחליף את כלל #${ruleId}`);
 rulesTab.rows[proposed][8]=rulesTab.validation.get(proposed)[0];await cycle();
 const policies=S.listFeedbackPolicies();assert.equal(policies.length,before+1);assert.ok(!policies.find(p=>p.id===ruleId).revokedAt,'replacing is a separate owner decision');
 assert.equal(rulesTab.rows[proposed][9],'פעיל');assert.equal(rulesTab.rows[proposed][8],'');
 const old=ruleRow(`[כלל #${ruleId}]`);rulesTab.rows[old][8]=rulesTab.validation.get(old)[0];await cycle();
 assert.ok(S.listFeedbackPolicies().find(p=>p.id===ruleId).revokedAt);assert.equal(rulesTab.rows[old][9],'בוטל');assert.equal(rulesTab.rows[old][8],'');
 assert.equal(seen.applies,0);assert.ok(seen.replies.every(([id,comment])=>id===docId&&comment==='guide-comment'));
 assert.equal(C.ruleBoard(new Set()).find(r=>r.runId===run.id).status,'פעיל');
});

test('a guide comment that yields no new wording tells the owner how to revoke',async()=>{
 const docId='teaching-guide-doc-67890',ruleId=seedRule('כלל שמבקשים לבטל');
 const comments=[{id:'guide-comment',content:'לבטל בבקשה',quotedText:'כלל שמבקשים לבטל',replies:[]}];
 const [source]=D.guideSources({docId,parentId:'teaching-workspace-1',comments,bundle:visualDeckFixture(),model:'fixture'});
 S.registerFeedbackArtifact({...source,sourceVersion:source.version});S.ingestFeedbackComments(source.fileId,comments);
 const snapshot=D.guideSnapshot(source.fileId);S.queueFeedbackReview(source.fileId,snapshot.revision,snapshot.contentHash);
 const flow=feedbackWorkflow({enabled:()=>true,assertCurrent(){},sources:async()=>[source],comments:async()=>comments,read:async()=>snapshot,sheet:async()=>({commands:[]}),ack:async()=>{},propose:async()=>({patches:[],summary:'התבקש ביטול',scope:'generator-change'}),review:async()=>assert.fail('nothing to review'),evidence:async()=>[],apply:async()=>assert.fail('never'),reply:async()=>{}});
 flow.queue();await flow.settled();
 const run=S.listFeedbackReviews(source.fileId)[0];assert.equal(run.state,'blocked');assert.equal(run.validation.kind,'requires-owner-decision');assert.match(run.validation.findings[0].requestedChange,/ביטול כלל להמשך/);
 assert.ok(!S.listFeedbackPolicies().find(p=>p.id===ruleId).revokedAt,'a comment never revokes by itself');
 assert.ok(D.guideSources({docId,parentId:'teaching-workspace-1',comments:[],bundle:visualDeckFixture(),model:'fixture'}).some(s=>s.fileId===source.fileId),'a registered request stays collectable');
});

test('the proposal prompt names the rule under request',async()=>{
 const ruleId=seedRule('כלל לבדיקת ההנחיה'),fileId=D.guideFileId(ruleId,'teaching-guide-doc-12345');
 let prompt;await proposeFeedbackFix({snapshot:D.guideSnapshot(fileId),comments:[{id:'c',content:'לחדד'}],model:'fixture'},async request=>{prompt=request.prompt;return{scope:'future-guidance',topic:'other',patches:[],summary:'חידוד',policySuggestion:'כלל מחודד',level:null,scopeKey:null,target:null,artifactType:null};});
 assert.match(prompt,new RegExp(`RULE_UNDER_REQUEST[\\s\\S]*"id":${ruleId},`));
});

test('nothing is written while the learning workspace is not connected',async()=>{
 let writes=0;const touch=async()=>{writes++;return{commands:[]};};
 const flow=feedbackWorkflow({enabled:()=>true,assertCurrent(){},sources:async()=>{throw Error('workspace_unavailable');},sheet:touch,control:touch,guide:touch,ack:touch,reply:touch});
 flow.queue();await flow.settled();assert.equal(writes,0);assert.equal(flow.status().lastCycle.status,'failed');
});

test('a failing control surface is reported without stopping the review loop',async()=>{
 let sheets=0;
 const flow=feedbackWorkflow({enabled:()=>true,assertCurrent(){},sources:async()=>[],sheet:async()=>{sheets++;return{commands:[]};},control:async()=>{throw Error('privacy');},guide:async()=>{throw Error('privacy');}});
 flow.queue();await flow.settled();assert.equal(sheets,2);assert.equal(flow.status().lastCycle.status,'partial');assert.ok(flow.status().lastCycle.errors['operational-failure']);
});
