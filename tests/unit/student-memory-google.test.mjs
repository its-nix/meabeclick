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

let docSeq=0;const FOLDER_ID='student-folder-0001',OWNER='owner@example.test';
let seq=0;
function student(){seq++;const a=E.createAccount({name:'Family '+seq,credential:'g-acc-'+seq});return E.createStudent({code:'gmem-'+seq,name:'נועה '+seq,accountId:a.id,credential:'g-st-'+seq});}

/** A fake Drive + Docs pair, modelled on the shapes learning-feedback/google.ts reads. */
function fakeGoogle(over={}){
 const DOC_ID='memory-doc-'+String(++docSeq).padStart(4,'0');
 const state={docId:DOC_ID,text:'\n',revision:1,writes:[],comments:[],created:0,nativeCalls:0,
  file:{id:DOC_ID,mimeType:'application/vnd.google-apps.document',parents:[FOLDER_ID],owners:[{emailAddress:OWNER}],permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER}],trashed:false,appProperties:{meaCentralScope:'scope-1'}},
  folder:{id:FOLDER_ID,mimeType:'application/vnd.google-apps.folder',permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER}],trashed:false},...over};
 const api={scope:'scope-1',ownerEmail:OWNER,state,
  async native(key,name,type,parent){state.nativeCalls++;state.nativeName=name;assert.equal(parent,FOLDER_ID);return{file:{id:DOC_ID,name,mimeType:type,parents:[parent]},reused:state.nativeCalls>1};},
  async json(url,init){
   const u=new URL(url);
   if(u.host==='docs.googleapis.com'){
    if(init){const body=JSON.parse(init.body);assert.equal(body.writeControl.requiredRevisionId,'rev-'+state.revision);state.writes.push(body.requests);
     const insert=body.requests.find(r=>r.insertText);state.text=(insert?insert.insertText.text:'')+'\n';state.revision++;return{};}
    return{documentId:DOC_ID,revisionId:'rev-'+state.revision,body:{content:[{startIndex:0,endIndex:1,sectionBreak:{}},{startIndex:1,endIndex:1+state.text.length,paragraph:{elements:[{textRun:{content:state.text}}]}}]}};
   }
   const path=u.pathname;
   if(path.endsWith(`/files/${DOC_ID}`))return structuredClone(state.file);
   if(path.endsWith(`/files/${FOLDER_ID}`))return structuredClone(state.folder);
   if(path.endsWith('/comments')&&!init)return{comments:state.comments.map(c=>({id:c.id,content:c.content,author:{emailAddress:OWNER,me:true},resolved:c.resolved??false,deleted:c.deleted??false}))};
   if(path.endsWith('/comments')&&init){const body=JSON.parse(init.body);const c={id:'cm'+(++state.created),content:body.content,replies:[]};state.comments.push(c);return{id:c.id};}
   const replies=path.match(/\/comments\/([^/]+)\/replies$/);
   if(replies){const c=state.comments.find(x=>x.id===replies[1]);
    if(!init)return{replies:c.replies.map(r=>({id:r.id,content:r.content,deleted:r.deleted??false,author:{emailAddress:r.email??OWNER,me:r.me??true}}))};
    const body=JSON.parse(init.body);const r={id:'ack'+c.replies.length,content:body.content,me:true};c.replies.push(r);if(body.action==='resolve')c.resolved=true;return{id:r.id};}
   throw new Error('unexpected '+url);
  }};
 return api;
}
const reply=(api,target,content,id)=>api.state.comments.find(c=>c.content.startsWith(`[MeaBeclick memory ${target}]`)).replies.push({id,content,me:true});

test('the Doc renders sections, tiers and separated hypotheses in Hebrew, RTL, and skips unchanged writes',async()=>{
 const s=student();
 M.addMemoryItem({studentId:s.id,tier:'confirmed',section:'student-visible',text:'מטרת הלמידה: בגרות',sourceKind:'plan',sourceRef:'g'});
 M.addMemoryItem({studentId:s.id,tier:'measured',section:'tutor-private',text:'תרגול חזקות: 3 מתוך 4',sourceKind:'native-result',sourceRef:'n'});
 const p=M.proposeStudentMemory({studentId:s.id,sourceKind:'generation',sourceRef:'run-1',text:'נראה שמתבלבלת בין שטח להיקף'});
 const api=fakeGoogle();
 const out=await G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]});
 assert.equal(out.fileId,api.state.docId);assert.equal(out.written,true);assert.equal(api.state.nativeName,`זיכרון למידה — ${s.name}`);
 const text=api.state.text;
 for(const t of ['גלוי לתלמיד/ה','פרטי למורה','אושר על ידי המורה','נמדד','מטרת הלמידה: בגרות','3 מתוך 4'])assert.ok(text.includes(t),t);
 assert.ok(text.indexOf('השערות שטרם אושרו')<text.indexOf('שטח להיקף'),'hypotheses are rendered in their own section');
 assert.ok(text.indexOf('3 מתוך 4')<text.indexOf('השערות שטרם אושרו'));
 const styles=api.state.writes[0].filter(r=>r.updateParagraphStyle);
 assert.ok(styles.some(r=>r.updateParagraphStyle.paragraphStyle.direction==='RIGHT_TO_LEFT'));
 assert.equal(api.state.comments.length,1,'one comment per open hypothesis');assert.match(api.state.comments[0].content,new RegExp(`^\\[MeaBeclick memory item:${p.id}\\]`));
 const again=await G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]});
 assert.equal(again.written,false);assert.equal(api.state.writes.length,1);assert.equal(api.state.comments.length,1,'comment creation is idempotent');
});

test('a tutor reply "נכון" confirms, "שגוי" rejects, and "לא נכון" or free text decide nothing',async()=>{
 const s=student();
 const a=M.proposeStudentMemory({studentId:s.id,sourceKind:'review',sourceRef:'r1',text:'צריכה הפסקה כל עשרים דקות'});
 const b=M.proposeStudentMemory({studentId:s.id,sourceKind:'review',sourceRef:'r2',text:'מעדיפה דוגמה פתורה לפני תרגול'});
 const c=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'c1',text:'חוששת ממבחנים'});
 const d=M.proposeStudentMemory({studentId:s.id,sourceKind:'chat',sourceRef:'c2',text:'אוהבת גאומטריה'});
 const api=fakeGoogle(),ctx={student:s,folderId:FOLDER_ID,forbiddenEmails:[]};
 await G.syncStudentMemoryDoc(api,ctx);assert.equal(api.state.comments.length,4);
 reply(api,`item:${a.id}`,'  נכון. ','r-a');
 reply(api,`item:${b.id}`,'שגוי','r-b');
 reply(api,`item:${c.id}`,'לא נכון','r-c');
 reply(api,`item:${d.id}`,'נכון בערך, אבל רק בבית','r-d');
 const out=await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(out.decided,2);
 assert.equal(M.getMemoryItem(a.id).state,'confirmed');assert.equal(M.getMemoryItem(a.id).decidedBy,'google-reply:r-a');
 assert.equal(M.getMemoryItem(b.id).state,'rejected');
 assert.equal(M.getMemoryItem(c.id).state,'proposed','"לא נכון" contains נכון but is not a confirmation');
 assert.equal(M.getMemoryItem(d.id).state,'proposed');
 const ack=api.state.comments.find(x=>x.content.includes(`item:${a.id}`));assert.equal(ack.resolved,true);assert.ok(ack.replies.some(r=>r.content.startsWith('[MeaBeclick agent')));
 assert.match(api.state.text,/השערה שאושרה על ידי המורה\n• צריכה הפסקה/);assert.doesNotMatch(api.state.text,/מעדיפה דוגמה פתורה/);
 const replay=await G.syncStudentMemoryDoc(api,ctx);assert.equal(replay.decided,0,'a re-sync decides nothing twice');
 assert.equal(ack.replies.filter(r=>r.content.startsWith('[MeaBeclick agent')).length,1);
});

test('a comment marker for another student\'s item is ignored',async()=>{
 const s=student(),other=student();
 const foreign=M.proposeStudentMemory({studentId:other.id,sourceKind:'chat',sourceRef:'x',text:'פריט של תלמיד אחר'});
 const api=fakeGoogle();api.state.comments.push({id:'forged',content:`[MeaBeclick memory item:${foreign.id}]`,replies:[{id:'r1',content:'נכון',me:true}]});
 await G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:[]});
 assert.equal(M.getMemoryItem(foreign.id).state,'proposed');
});

test('consolidation proposals are shown and decided through the same replies',async()=>{
 const s=student();
 const keep=M.addMemoryItem({studentId:s.id,tier:'confirmed',section:'tutor-private',text:'עובדת טוב עם משימות קצרות',sourceKind:'tutor',sourceRef:'a'});
 const dup=M.addMemoryItem({studentId:s.id,tier:'confirmed',section:'tutor-private',text:'עובדת טוב עם משימות קצרות.',sourceKind:'report',sourceRef:'report:1:note'});
 const api=fakeGoogle(),ctx={student:s,folderId:FOLDER_ID,forbiddenEmails:[]};
 await G.syncStudentMemoryDoc(api,ctx);
 const [change]=C.listMemoryChanges(s.id);assert.ok(change);
 assert.match(api.state.text,/הצעות לסידור הזיכרון/);
 reply(api,`change:${change.id}`,'נכון','r-change');
 await G.syncStudentMemoryDoc(api,ctx);
 assert.equal(C.getMemoryChange(change.id).state,'accepted');
 assert.equal(M.getMemoryItem(dup.id).state,'retired');assert.equal(M.getMemoryItem(keep.id).state,'confirmed');
});

test('a Doc shared beyond the private folder, or with the family, is never written',async()=>{
 const s=student();M.addMemoryItem({studentId:s.id,tier:'confirmed',section:'tutor-private',text:'פרטי',sourceKind:'tutor',sourceRef:'p'});
 for(const change of [
  {file:{permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER},{id:'p-any',type:'anyone',role:'reader'}]}},
  {file:{permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER},{id:'p-kid',type:'user',role:'reader',emailAddress:'kid@example.test'}]}},
  {folder:{permissions:[{id:'p-owner',type:'user',role:'owner',emailAddress:OWNER},{id:'p-parent',type:'user',role:'reader',emailAddress:'Parent@example.test'}]}},
  {file:{parents:['elsewhere-folder']}},
 ]){
  const api=fakeGoogle();
  if(change.file)Object.assign(api.state.file,change.file);
  if(change.folder)Object.assign(api.state.folder,change.folder);
  await assert.rejects(G.syncStudentMemoryDoc(api,{student:s,folderId:FOLDER_ID,forbiddenEmails:['parent@example.test']}),/privacy|conflict/);
  assert.equal(api.state.writes.length,0);assert.equal(api.state.created,0);
 }
});

test('the sync runner is a no-op when the learning workspace is not connected',async()=>{
 assert.deepEqual(await S.runStudentMemorySync({enabled:()=>false}),{state:'disabled',students:0,failed:0});
 assert.deepEqual(await S.runStudentMemorySync({enabled:()=>true,connect:async()=>null}),{state:'not-configured',students:0,failed:0});
 const s=student();M.addMemoryItem({studentId:s.id,tier:'confirmed',section:'tutor-private',text:'x y',sourceKind:'tutor',sourceRef:'q'});
 const api=fakeGoogle();let folders=0;
 const out=await S.runStudentMemorySync({enabled:()=>true,connect:async()=>({api,folder:async(st)=>{folders++;if(st.id!==s.id)throw new Error('conflict');return FOLDER_ID;},forbiddenEmails:()=>[]})});
 assert.equal(out.state,'done');assert.ok(out.students>=1);assert.ok(out.failed>=1,'students without a folder fail alone');assert.ok(folders>=2);
});
