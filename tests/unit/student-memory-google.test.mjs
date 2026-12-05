import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'student-memory-google-')),'db.sqlite');
const M=await import('../../src/lib/server/student-memory/store.ts');
const C=await import('../../src/lib/server/student-memory/consolidation.ts');
const G=await import('../../src/lib/server/student-memory/google.ts');
const S=await import('../../src/lib/server/student-memory/sync.ts');
const E=await import('../../src/lib/server/entities.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const {seedMemory}=await import('./student-memory-seed.mjs');
const seed=(input)=>seedMemory(handle,M,input);

let docSeq=0;const FOLDER_ID='student-folder-0001',OWNER='owner@example.test';
let seq=0;
function student(){seq++;const a=E.createAccount({name:'Family '+seq,credential:'g-acc-'+seq});return E.createStudent({code:'gmem-'+seq,name:'נועה '+seq,accountId:a.id,credential:'g-st-'+seq});}

function tutor(email,studentId,{active=true}={}){
 const t=E.createTeacher({name:email});
 handle().prepare('UPDATE teachers SET email=?,active=? WHERE id=?').run(email,Number(active),t.id);
 if(studentId)handle().prepare('INSERT INTO enrollments(student_id,subject,teacher_id) VALUES (?,?,?)').run(studentId,'math-'+t.id,t.id);
 return t;
}
const userGrant=(emailAddress,id='p-tutor')=>({id,type:'user',role:'writer',emailAddress});

/** A fake Drive + Docs pair, modelled on the shapes learning-feedback/google.ts reads. */
function fakeGoogle(over={}){
 const DOC_ID='memory-doc-'+String(++docSeq).padStart(4,'0');
 const state={docId:DOC_ID,text:'\n',revision:1,writes:[],comments:[],created:0,nativeCalls:0,
  file:{id:DOC_ID,mimeType:'application/vnd.google-apps.document',parents:[FOLDER_ID],owners:[{emailAddress:OWNER}],permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER}],trashed:false,appProperties:{meaCentralScope:'scope-1'}},
  folder:{id:FOLDER_ID,mimeType:'application/vnd.google-apps.folder',permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER}],trashed:false},...over};
 const api={scope:'scope-1',ownerEmail:OWNER,state,
  async native(key,name,type,parent){state.nativeCalls++;state.nativeName=name;assert.equal(parent,FOLDER_ID);return{file:{id:DOC_ID,name,mimeType:type,parents:[parent]},reused:state.nativeCalls>1};},
  async json(url,init,beforeSend){
   await beforeSend?.();
   const u=new URL(url);
   if(u.host==='docs.googleapis.com'){
    if(!init&&state.onDocRead)state.onDocRead(state);
    if(init){const body=JSON.parse(init.body);assert.equal(body.writeControl.requiredRevisionId,'rev-'+state.revision);state.writes.push(body.requests);
     const insert=body.requests.find(r=>r.insertText);state.text=(insert?insert.insertText.text:'')+'\n';state.revision++;return{};}
    return{documentId:DOC_ID,revisionId:'rev-'+state.revision,body:{content:[{startIndex:0,endIndex:1,sectionBreak:{}},{startIndex:1,endIndex:1+state.text.length,paragraph:{elements:[{textRun:{content:state.text}}]}}]}};
   }
   const path=u.pathname;
   if(path.endsWith(`/files/${DOC_ID}`)){
    const file=structuredClone(state.file);
    if(u.searchParams.get('includePermissionsForView')!=='published')file.permissions=file.permissions?.filter(p=>p.view!=='published');
    return file;
   }
   if(path.endsWith(`/files/${FOLDER_ID}`))return structuredClone(state.folder);
   if(path.endsWith('/comments')&&!init)return{comments:state.comments.map(c=>({id:c.id,content:c.content,author:{emailAddress:OWNER,me:true},resolved:c.resolved??false,deleted:c.deleted??false}))};
   if(path.endsWith('/comments')&&init){const body=JSON.parse(init.body);const c={id:'cm'+(++state.created),content:body.content,replies:[]};state.comments.push(c);state.onComment?.(state);return{id:c.id};}
   const replies=path.match(/\/comments\/([^/]+)\/replies$/);
   if(replies){const c=state.comments.find(x=>x.id===replies[1]);
    if(!init){state.onReadReplies?.(state,c,u);return{replies:c.replies.map(r=>({id:r.id,content:r.content,deleted:r.deleted??false,author:r.author??{emailAddress:r.email??OWNER,me:r.me??true}}))};}
    const body=JSON.parse(init.body);const r={id:'ack'+c.replies.length,content:body.content,me:true};c.replies.push(r);state.acks=(state.acks??0)+1;if(body.action==='resolve')c.resolved=true;return{id:r.id};}
   throw new Error('unexpected '+url);
  }};
 return api;
}
const reply=(api,target,content,id,me=true)=>api.state.comments.find(c=>c.content.startsWith(`[MeaBeclick memory ${target}]`)).replies.push({id,content,me,email:me?OWNER:'someone@example.test'});

test('the Doc renders sections, tiers and separated hypotheses in Hebrew, RTL, and skips unchanged writes',async()=>{
 const s=student();
 seed({studentId:s.id,tier:'family',section:'student-visible',text:'כיתה: כיתה יא',sourceKind:'intake',sourceRef:'intake:grade'});
 seed({studentId:s.id,tier:'measured',section:'tutor-private',text:'תרגול חזקות: 3 מתוך 4',sourceKind:'native-result',sourceRef:'n'});
 const p=M.proposeStudentMemory({studentId:s.id,sourceKind:'generation',sourceRef:'run-1',text:'נראה שמתבלבלת בין שטח להיקף'});
 const api=fakeGoogle();
 const out=await G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]});
 assert.equal(out.fileId,api.state.docId);assert.equal(out.written,true);assert.equal(api.state.nativeName,`זיכרון למידה — ${s.name}`);
 const text=api.state.text;
 for(const t of ['גלוי לתלמיד/ה','פרטי למורה','דיווח המשפחה','נמדד','כיתה: כיתה יא','3 מתוך 4'])assert.ok(text.includes(t),t);
 assert.ok(text.indexOf('השערות שטרם אושרו')<text.indexOf('שטח להיקף'),'hypotheses are rendered in their own section');
 assert.ok(text.indexOf('3 מתוך 4')<text.indexOf('השערות שטרם אושרו'));
 const styles=api.state.writes[0].filter(r=>r.updateParagraphStyle);
 assert.ok(styles.some(r=>r.updateParagraphStyle.paragraphStyle.direction==='RIGHT_TO_LEFT'));
 assert.equal(api.state.comments.length,1,'one comment per open hypothesis');assert.match(api.state.comments[0].content,new RegExp(`^\\[MeaBeclick memory item:${p.id}\\]`));
 const again=await G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]});
 assert.equal(again.written,false);assert.equal(api.state.writes.length,1);assert.equal(api.state.comments.length,1,'comment creation is idempotent');
});

test('an owner reply "נכון" confirms, "שגוי" rejects; quotes, punctuation, "לא נכון", free text or another commenter decide nothing',async()=>{
 const s=student();
 const a=M.proposeStudentMemory({studentId:s.id,sourceKind:'review',sourceRef:'r1',text:'צריכה הפסקה כל עשרים דקות'});
 const b=M.proposeStudentMemory({studentId:s.id,sourceKind:'review',sourceRef:'r2',text:'מעדיפה דוגמה פתורה לפני תרגול'});
 const c=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'c1',text:'חוששת ממבחנים'});
 const d=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'c2',text:'אוהבת גאומטריה'});
 const e=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'c3',text:'מתרכזת יותר בבוקר'});
 const f=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'c4',text:'אוהבת לפתור בעל פה'});
 const g=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'c5',text:'צריכה דף נוסחאות'});
 const api=fakeGoogle(),ctx={student:s,folderId:FOLDER_ID,forbiddenEmails:[]};
 await G.syncStudentMemoryDoc(api,ctx);assert.equal(api.state.comments.length,7);
 reply(api,`item:${a.id}`,'  נכון \n','r-a');
 reply(api,`item:${e.id}`,'"נכון"','r-e');
 reply(api,`item:${f.id}`,'נכון.','r-f');
 reply(api,`item:${g.id}`,'נכון','r-g',false);
 reply(api,`item:${b.id}`,'שגוי','r-b');
 reply(api,`item:${c.id}`,'לא נכון','r-c');
 reply(api,`item:${d.id}`,'נכון בערך, אבל רק בבית','r-d');
 const out=await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(out.decided,2);
 assert.equal(M.getMemoryItem(a.id).state,'confirmed');assert.equal(M.getMemoryItem(a.id).decidedBy,'google-reply:r-a');
 assert.equal(M.getMemoryItem(b.id).state,'rejected');
 assert.equal(M.getMemoryItem(c.id).state,'proposed','"לא נכון" contains נכון but is not a confirmation');
 assert.equal(M.getMemoryItem(d.id).state,'proposed');
 assert.equal(M.getMemoryItem(e.id).state,'proposed','a quoted keyword is not a decision');
 assert.equal(M.getMemoryItem(f.id).state,'proposed','punctuation is not trimmed');
 assert.equal(M.getMemoryItem(g.id).state,'proposed','the author is not assigned to the student');
 const ack=api.state.comments.find(x=>x.content.includes(`item:${a.id}`));assert.equal(ack.resolved,true);
 assert.match(ack.replies.find(r=>r.content.startsWith('[MeaBeclick agent')).content,/ההשערה אושרה ונשמרה לעיון.*בתיעוד עובדתי בלבד/);
 assert.match(api.state.text,/השערה שאושרה על ידי המורה\n• צריכה הפסקה/);assert.doesNotMatch(api.state.text,/מעדיפה דוגמה פתורה/);
 const replay=await G.syncStudentMemoryDoc(api,ctx);assert.equal(replay.decided,0,'a re-sync decides nothing twice');
 assert.equal(ack.replies.filter(r=>r.content.startsWith('[MeaBeclick agent')).length,1);
});

test('a verified assigned tutor can confirm by email or reject by a Drive permission ID',async()=>{
 const s=student();
 tutor('Reply-Tutor@example.test',s.id);
 const api=fakeGoogle(),ctx={student:s,folderId:FOLDER_ID,forbiddenEmails:[]};
 api.state.file.permissions.push(userGrant('reply-tutor@example.test'));
 const confirmed=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'r1',text:'מעדיפה שאלות קצרות'});
 const rejected=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'r2',text:'צריכה לתרגל שברים'});
 await G.syncStudentMemoryDoc(api,ctx);
 api.state.comments[0].replies.push({id:'r-tutor-email',content:'נכון',author:{emailAddress:'REPLY-TUTOR@example.test',me:false}});
 api.state.comments[1].replies.push({id:'r-tutor-permission',content:'שגוי',author:{permissionId:'p-tutor',me:false}});
 const out=await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(out.decided,2);
 assert.equal(M.getMemoryItem(confirmed.id).state,'confirmed');
 assert.equal(M.getMemoryItem(confirmed.id).decidedBy,'google-reply:r-tutor-email');
 assert.equal(M.getMemoryItem(rejected.id).state,'rejected');
 assert.equal(api.state.comments.every(c=>c.resolved),true);
});

test('an unverifiable tutor reply stays pending with one agent note and can still be decided',async()=>{
 const s=student();
 tutor('Display-Name@example.test',s.id);
 const api=fakeGoogle(),ctx={student:s,folderId:FOLDER_ID,forbiddenEmails:[]};
 api.state.file.permissions.push({...userGrant('display-name@example.test'),displayName:'display-name@example.test'});
 const item=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'unknown',text:'אוהבת תרגילי גאומטריה'});
 await G.syncStudentMemoryDoc(api,ctx);
 const [thread]=api.state.comments;
 thread.replies.push({id:'r-tutor-name',content:'נכון',author:{displayName:'display-name@example.test',me:false}});
 const out=await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(out.decided,0);
 assert.equal(M.getMemoryItem(item.id).state,'proposed');
 assert.equal(thread.resolved??false,false);
 assert.match(thread.replies[1]?.content??'',/לא ניתן לאמת.*ההחלטה נשארה ממתינה/);
 await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(thread.replies.length,2);
 thread.replies.push({id:'r-after-pending',content:'שגוי',author:{me:true}});
 await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(M.getMemoryItem(item.id).state,'rejected');
 assert.equal(thread.resolved,true);
});

test('a comment marker for another student\'s item is ignored',async()=>{
 const s=student(),other=student();
 const foreign=M.proposeStudentMemory({studentId:other.id,sourceKind:'chat',sourceRef:'x',text:'פריט של תלמיד אחר'});
 const api=fakeGoogle();api.state.comments.push({id:'forged',content:`[MeaBeclick memory item:${foreign.id}]`,replies:[{id:'r1',content:'נכון',me:true}]});
 await G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]});
 assert.equal(M.getMemoryItem(foreign.id).state,'proposed');
});

test('replyDecision trims whitespace only',()=>{
 assert.equal(G.replyDecision(' נכון\n'),'confirm');assert.equal(G.replyDecision('\tשגוי '),'reject');
 for(const t of ['"נכון"','נכון.','נכון!','«שגוי»','לא נכון','נכון בערך'])assert.equal(G.replyDecision(t),null,t);
});

test('consolidation proposals are shown and decided through the same replies',async()=>{
 const s=student();
 const keep=seed({studentId:s.id,tier:'confirmed',section:'tutor-private',text:'עובדת טוב עם משימות קצרות',sourceKind:'tutor',sourceRef:'a'});
 const dup=seed({studentId:s.id,tier:'confirmed',section:'tutor-private',text:'עובדת טוב עם משימות קצרות.',sourceKind:'report',sourceRef:'report:1:note'});
 const api=fakeGoogle(),ctx={student:s,folderId:FOLDER_ID,forbiddenEmails:[]};
 await G.syncStudentMemoryDoc(api,ctx);
 const [change]=C.listMemoryChanges(s.id);assert.ok(change);
 assert.match(api.state.text,/הצעות לסידור הזיכרון/);
 reply(api,`change:${change.id}`,'נכון','r-change');
 await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(C.getMemoryChange(change.id).state,'accepted');
 assert.equal(M.getMemoryItem(dup.id).state,'retired');assert.equal(M.getMemoryItem(keep.id).state,'confirmed');
});

test('active tutors assigned to the student can have grants on the folder and the Doc',async()=>{
 const s=student();
 tutor('Tutor-Math@example.test',s.id);
 tutor('Tutor-English@example.test',s.id);
 const api=fakeGoogle();
 for(const file of [api.state.folder,api.state.file]){
  file.permissions.push(userGrant('tutor-math@example.test','p-math'),userGrant('TUTOR-ENGLISH@example.test','p-english'));
 }
 const out=await G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]});
 assert.equal(out.written,true);
});

test('removing an assigned tutor before the body write blocks the now-unapproved grant',async()=>{
 const s=student();tutor('Tutor-Reassigned@example.test',s.id);
 const api=fakeGoogle();
 api.state.file.permissions.push(userGrant('tutor-reassigned@example.test'));
 api.state.onDocRead=()=>handle().prepare('UPDATE enrollments SET teacher_id=NULL WHERE student_id=?').run(s.id);
 await assert.rejects(G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]}),/privacy/);
 assert.equal(api.state.writes.length,0);
});

test('a folder with an unapproved grant is refused before any Doc is created',async()=>{
 const s=student();seed({studentId:s.id,text:'פרטי',sourceRef:'p'});
 const owner={id:'p-owner',type:'user',role:'owner',emailAddress:OWNER};
 tutor('tutor2@example.test',student().id);
 tutor('inactive@example.test',s.id,{active:false});
 tutor('kid@example.test',s.id);
 for(const extra of [
  {id:'p-any',type:'anyone',role:'reader'},
  {id:'p-dom',type:'domain',role:'reader',domain:'example.test'},
  {id:'p-group',type:'group',role:'reader',emailAddress:'tutors@example.test'},
  {id:'p-noemail',type:'user',role:'reader'},
  {id:'p-tutor',type:'user',role:'writer',emailAddress:'tutor2@example.test'},
  {id:'p-parent',type:'user',role:'reader',emailAddress:'Parent@example.test'},
  userGrant('inactive@example.test'),
  userGrant('Kid@example.test','p-child'),
 ]){
  const api=fakeGoogle();api.state.folder.permissions=[owner,extra];
  await assert.rejects(G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:['parent@example.test','kid@example.test']}),/privacy/,extra.id);
  assert.equal(api.state.nativeCalls,0,extra.id);assert.equal(api.state.writes.length,0);assert.equal(api.state.created,0);
 }
 const missing=fakeGoogle();delete missing.state.folder.permissions;
 await assert.rejects(G.syncStudentMemoryDoc(missing,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]}),/privacy/);
 assert.equal(missing.state.nativeCalls,0);
});

test('a Doc with an unapproved grant or outside the folder is never written',async()=>{
 const s=student();seed({studentId:s.id,text:'פרטי',sourceRef:'p'});
 for(const change of [
  {file:{permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER},{id:'p-any',type:'anyone',role:'reader'}]}},
  {file:{permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER},{id:'p-kid',type:'user',role:'reader',emailAddress:'kid@example.test',permissionDetails:[{inherited:true}]}]}},
  {file:{permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER},{id:'p-published',type:'anyone',role:'reader',view:'published'}]}},
  {file:{permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER},{id:'p-group',type:'group',role:'reader',emailAddress:'g@example.test'}]}},
  {file:{permissions:[{id:'p-owner',type:'user',role:'owner'}]}},
  {file:{parents:['elsewhere-folder']}},
 ]){
  const api=fakeGoogle();
  Object.assign(api.state.file,change.file);
  await assert.rejects(G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]}),/privacy|conflict/);
  assert.equal(api.state.writes.length,0);assert.equal(api.state.created,0);
 }
});

test('privacy is re-checked before every write and every comment',async()=>{
 const s=student();seed({studentId:s.id,text:'פרטי מאוד',sourceRef:'p'});
 const share=(st)=>{st.file.permissions=[...st.file.permissions,{id:'p-any',type:'anyone',role:'reader'}];};
 const api=fakeGoogle();api.state.onDocRead=(st)=>{st.onDocRead=null;share(st);};
 await assert.rejects(G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]}),/privacy/);
 assert.equal(api.state.writes.length,0,'shared between the first check and the write: nothing written');
 const t=student();
 for(const text of ['השערה ראשונה על התלמיד','השערה שנייה על התלמיד','השערה שלישית על התלמיד'])M.proposeStudentMemory({studentId:t.id,sourceKind:'chat',sourceRef:text,text});
 const api2=fakeGoogle();api2.state.onComment=(st)=>{st.onComment=null;share(st);};
 await assert.rejects(G.syncStudentMemoryDoc(api2,{student:t,folderId:FOLDER_ID,forbiddenEmails:[]}),/privacy/);
 assert.equal(api2.state.created,1,'no proposal text is posted after the Doc was shared');
 const u=student();const h=M.proposeStudentMemory({studentId:u.id,sourceKind:'chat',sourceRef:'x',text:'השערה לאישור'});
 const api3=fakeGoogle(),ctx={student:u,folderId:FOLDER_ID,forbiddenEmails:[]};
 await G.syncStudentMemoryDoc(api3,ctx);reply(api3,`item:${h.id}`,'נכון','r-h');
 api3.state.onReadReplies=(st,_c,url)=>{
  if(url.searchParams.get('fields').includes('author(me)'))share(st);
 };
 await assert.rejects(G.syncStudentMemoryDoc(api3,ctx),/privacy/);
 assert.equal(api3.state.acks??0,0,'no acknowledgement is posted to a shared Doc');
});

test('a stale consolidation approval is acknowledged as stale, not as accepted',async()=>{
 const s=student();
 seed({studentId:s.id,text:'עובדת טוב בזוגות קטנות',sourceRef:'a'});
 const dup=seed({studentId:s.id,text:'עובדת טוב בזוגות קטנות!',sourceKind:'report',sourceRef:'report:2:note'});
 const api=fakeGoogle(),ctx={student:s,folderId:FOLDER_ID,forbiddenEmails:[]};
 await G.syncStudentMemoryDoc(api,ctx);
 const [change]=C.listMemoryChanges(s.id);
 handle().prepare(`UPDATE student_memory_items SET text=?,text_key=? WHERE id=?`).run('טקסט אחר לגמרי','טקסט אחר לגמרי',dup.id);
 reply(api,`change:${change.id}`,'נכון','r-stale');
 await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(C.getMemoryChange(change.id).state,'stale');assert.equal(M.getMemoryItem(dup.id).state,'confirmed');
 const thread=api.state.comments.find(c=>c.content.includes(`change:${change.id}`));
 const ack=thread.replies.find(r=>r.content.startsWith('[MeaBeclick agent'));
 assert.ok(ack);assert.doesNotMatch(ack.content,/אושרה/);
});

test('the Doc has a deterministic render budget that keeps hypotheses and stays within the read limit',()=>{
 const at=(i)=>new Date(Date.UTC(2026,0,1,0,0,i)).toISOString();
 const items=[];
 for(let i=1;i<=3000;i++)items.push({id:i,studentId:1,tier:'confirmed',section:'tutor-private',text:`תצפית ${i} `+'א'.repeat(480),sourceKind:'report',sourceRef:'r'+i,subjectKey:null,state:'confirmed',createdAt:at(i),updatedAt:at(i),decidedAt:null,decidedBy:null});
 items.push({id:9001,studentId:1,tier:'inferred',section:'tutor-private',text:'השערה שחייבת להופיע',sourceKind:'chat',sourceRef:'c',subjectKey:null,state:'proposed',createdAt:at(1),updatedAt:at(1),decidedAt:null,decidedBy:null});
 const a=G.renderMemoryDoc({name:'נועה'},items,[]),b=G.renderMemoryDoc({name:'נועה'},[...items].reverse(),[]);
 const text=a.map(p=>p.text).join('\n');
 assert.ok(text.length<=G.MEMORY_DOC_LIMIT,String(text.length));assert.ok(G.MEMORY_DOC_LIMIT<2_000_000);
 assert.equal(text,b.map(p=>p.text).join('\n'));
 assert.match(text,/השערה שחייבת להופיע/);assert.match(text,/הושמטו/);assert.match(text,/תצפית 3000 /);
});

test('only the two memory tables exist',()=>{
 const names=handle().prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'student_memory%' ORDER BY name`).all().map(r=>r.name);
 assert.deepEqual(names,['student_memory_changes','student_memory_items']);
});

test('the sync runner is a no-op when the learning workspace is not connected',async()=>{
 assert.deepEqual(await S.runStudentMemorySync({enabled:()=>false}),{state:'disabled',students:0,failed:0});
 assert.deepEqual(await S.runStudentMemorySync({enabled:()=>true,connect:async()=>null}),{state:'not-configured',students:0,failed:0});
 const s=student();seed({studentId:s.id,tier:'confirmed',section:'tutor-private',text:'x y',sourceKind:'tutor',sourceRef:'q'});
 const api=fakeGoogle();let folders=0;
 const out=await S.runStudentMemorySync({enabled:()=>true,connect:async()=>({api,folder:async(st)=>{folders++;if(st.id!==s.id)throw new Error('conflict');return FOLDER_ID;},forbiddenEmails:()=>[]})});
 assert.equal(out.state,'done');assert.ok(out.students>=1);assert.ok(out.failed>=1,'students without a folder fail alone');assert.ok(folders>=2);
});

test('teaching feedback alone leaves memory sync disabled',async()=>{
 const saved={feedback:process.env.LEARNING_FEEDBACK_ENABLED,memory:process.env.STUDENT_MEMORY_SYNC_ENABLED};
 try{
  process.env.LEARNING_FEEDBACK_ENABLED='true';
  delete process.env.STUDENT_MEMORY_SYNC_ENABLED;
  const out=await S.runStudentMemorySync({connect:async()=>assert.fail('disabled sync opened its workspace')});
  assert.deepEqual(out,{state:'disabled',students:0,failed:0});
  process.env.LEARNING_FEEDBACK_ENABLED='false';
  process.env.STUDENT_MEMORY_SYNC_ENABLED='true';
  assert.equal(S.memorySyncEnabled(),true);
 }finally{
  for(const [key,value] of [['LEARNING_FEEDBACK_ENABLED',saved.feedback],['STUDENT_MEMORY_SYNC_ENABLED',saved.memory]]){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});
