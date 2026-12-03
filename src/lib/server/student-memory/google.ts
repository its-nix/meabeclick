/**
 * The `זיכרון למידה — <name>` Google Doc: a one-way rendering of the memory
 * store into the student's existing Drive folder, plus comment dispositions.
 *
 * The Doc holds tutor-private text, so every sync first proves it is private:
 * owned by the workspace owner, in the student's folder, shared only with users
 * or groups the folder already grants, and with no family Google identity. If
 * not, nothing is written.
 *
 * Each open hypothesis (and each consolidation proposal) gets one file-level
 * Drive comment whose text starts with a marker. Google Docs does not display
 * API comment anchors, so the comment quotes the item instead. A tutor reply of
 * exactly "נכון" confirms (accepts) and "שגוי" rejects; anything else — "לא
 * נכון" included — decides nothing. The decision is acknowledged once in the
 * thread and the thread is resolved. No Google scopes beyond the workspace's.
 */
import {createHash} from 'node:crypto';
import {handle} from '../db.ts';
import {israelDay} from '../../dates.ts';
import {listFeedbackComments,appendReplyOnce,type FeedbackGoogleApi,type FeedbackGoogleComment} from '../learning-feedback/google.ts';
import {listStudentMemory,memoryGroups,getMemoryItem,confirmMemoryItem,rejectMemoryItem,SOURCE_LABEL,type MemoryItem} from './store.ts';
import {recordConsolidation,listMemoryChanges,getMemoryChange,acceptMemoryChange,rejectMemoryChange,type MemoryChange} from './consolidation.ts';

const DRIVE='https://www.googleapis.com/drive/v3/files';
const DOCS='https://docs.googleapis.com/v1/documents';
const DOC_MIME='application/vnd.google-apps.document';
const FOLDER_MIME='application/vnd.google-apps.folder';
/** New comments opened per sync; the rest wait for the next one. */
const COMMENTS_PER_SYNC=20;

export interface MemoryDocApi {
 scope:string;ownerEmail:string;
 json:(url:string,init?:RequestInit)=>Promise<any>;
 native:(key:string,name:string,type:string,parent:string)=>Promise<{file:{id:string};reused:boolean}>;
}
export interface MemoryDocContext {student:{id:number;name:string};folderId:string;forbiddenEmails:(string|null|undefined)[]}
export interface MemoryDocResult {fileId:string;written:boolean;decided:number;opened:number}
type Paragraph={text:string;style:'TITLE'|'HEADING_1'|'HEADING_2'|'NORMAL_TEXT'};

const idOk=(value:unknown)=>typeof value==='string'&&/^[-\w]{10,200}$/.test(value);
const fail=(code:string):never=>{throw new Error(code);};
const oneLine=(text:string)=>text.replace(/\s+/g,' ').trim();

/* ---- Rendering ---- */

function changeLine(change:MemoryChange){
 const what=change.kind==='merge'?'איחוד כפילויות':'הוצאה משימוש';
 return `• [שינוי #${change.id}] ${what}: ${oneLine(change.reason)} — יוצאו משימוש: ${change.itemIds.map(i=>'#'+i).join(', ')}${change.keepItemId?` · נשמר: #${change.keepItemId}`:''}`;
}
function itemLine(item:MemoryItem){
 return `• ${item.state==='proposed'?`[השערה #${item.id}] `:''}${oneLine(item.text)} — מקור: ${SOURCE_LABEL[item.sourceKind]} · ${israelDay(item.createdAt)} · #${item.id}`;
}
/** The Doc's paragraphs, deterministic for one database state. */
export function renderMemoryDoc(student:{name:string},items:MemoryItem[],changes:MemoryChange[]):Paragraph[] {
 const out:Paragraph[]=[{text:`זיכרון למידה — ${oneLine(student.name)}`,style:'TITLE'},
  {text:'המסמך מתעדכן אוטומטית מהאתר, ושינויים ידניים בגוף המסמך יוחלפו. לאישור השערה או הצעה השיבו בתגובה שלה "נכון", ולדחייה "שגוי".',style:'NORMAL_TEXT'},
  {text:'פרטי למורה בלבד — אין לשתף את המסמך עם התלמיד/ה או עם המשפחה.',style:'NORMAL_TEXT'}];
 const groups=memoryGroups(items,'tutor');
 if(!groups.length)out.push({text:'אין עדיין פריטים. מה שלא ידוע — לא נרשם.',style:'NORMAL_TEXT'});
 let section='';
 for(const group of groups){
  if(group.hypotheses){out.push({text:group.heading,style:'HEADING_1'});}
  else{
   const label=group.heading.split(' · ')[0];
   if(label!==section){section=label;out.push({text:label,style:'HEADING_1'});}
   out.push({text:group.heading.split(' · ')[1],style:'HEADING_2'});
  }
  for(const item of group.items)out.push({text:itemLine(item),style:'NORMAL_TEXT'});
 }
 const open=changes.filter(c=>c.state==='proposed');
 if(open.length){
  out.push({text:'הצעות לסידור הזיכרון',style:'HEADING_1'});
  for(const change of open)out.push({text:changeLine(change),style:'NORMAL_TEXT'});
 }
 return out;
}

/* ---- Privacy ---- */

async function assertPrivate(api:MemoryDocApi,fileId:string,ctx:MemoryDocContext){
 const fields='id,mimeType,parents,owners(emailAddress),permissions(id,type,role,emailAddress),trashed,appProperties';
 const [file,folder]=await Promise.all([api.json(`${DRIVE}/${fileId}?fields=${encodeURIComponent(fields)}`),api.json(`${DRIVE}/${ctx.folderId}?fields=${encodeURIComponent(fields)}`)]);
 if(file?.id!==fileId||file.mimeType!==DOC_MIME||file.trashed||file.parents?.length!==1||file.parents[0]!==ctx.folderId)fail('conflict');
 if(file.appProperties?.meaCentralScope!==api.scope)fail('conflict');
 if(!file.owners?.some((o:{emailAddress?:string})=>o.emailAddress?.toLowerCase()===api.ownerEmail.toLowerCase()))fail('privacy');
 if(folder?.id!==ctx.folderId||folder.mimeType!==FOLDER_MIME||folder.trashed)fail('conflict');
 const forbidden=new Set(ctx.forbiddenEmails.filter((e):e is string=>typeof e==='string'&&!!e).map(e=>e.toLowerCase()));
 const check=(perms:unknown)=>{
  if(!Array.isArray(perms))fail('privacy');
  for(const p of perms as {id?:string;type?:string;emailAddress?:string}[]){
   if(!p.id||!['user','group'].includes(p.type??''))fail('privacy');
   if(p.emailAddress&&forbidden.has(p.emailAddress.toLowerCase()))fail('privacy');
  }
  return new Set((perms as {id:string}[]).map(p=>p.id));
 };
 const inherited=check(folder.permissions),own=check(file.permissions);
 // A per-file grant (as homework Docs get) would expose tutor-private text.
 for(const id of own)if(!inherited.has(id))fail('privacy');
}

/* ---- Docs read and write ---- */

async function readDoc(api:MemoryDocApi,fileId:string){
 const value=await api.json(`${DOCS}/${fileId}`);
 if(value?.documentId!==fileId||typeof value.revisionId!=='string')fail('google_response');
 const content:any[]=value.body?.content??[];
 let text='',end=1;
 for(const el of content){
  if(typeof el.endIndex==='number')end=Math.max(end,el.endIndex);
  for(const part of el.paragraph?.elements??[])if(typeof part.textRun?.content==='string')text+=part.textRun.content;
 }
 if(text.length>2_000_000)fail('source_limit');
 return {text,end,revision:value.revisionId as string};
}
async function writeDoc(api:MemoryDocApi,fileId:string,paragraphs:Paragraph[],current:{end:number;revision:string}){
 const text=paragraphs.map(p=>p.text).join('\n');
 const requests:unknown[]=[];
 if(current.end-1>1)requests.push({deleteContentRange:{range:{startIndex:1,endIndex:current.end-1}}});
 requests.push({insertText:{location:{index:1},text}});
 requests.push({updateParagraphStyle:{range:{startIndex:1,endIndex:1+text.length},paragraphStyle:{direction:'RIGHT_TO_LEFT',alignment:'START',namedStyleType:'NORMAL_TEXT'},fields:'direction,alignment,namedStyleType'}});
 let at=1;
 for(const p of paragraphs){
  if(p.style!=='NORMAL_TEXT')requests.push({updateParagraphStyle:{range:{startIndex:at,endIndex:at+p.text.length},paragraphStyle:{namedStyleType:p.style},fields:'namedStyleType'}});
  at+=p.text.length+1;
 }
 await api.json(`${DOCS}/${fileId}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({writeControl:{requiredRevisionId:current.revision},requests})});
}

/* ---- Comments ---- */

const MARKER=/^\[MeaBeclick memory (item|change):(\d{1,12})\]/;
const marker=(target:string)=>`[MeaBeclick memory ${target}]`;
/** Exactly "נכון" or "שגוי", ignoring surrounding space and punctuation. Never a substring match. */
export function replyDecision(content:string):'confirm'|'reject'|null {
 const word=content.normalize('NFKC').replace(/[֑-ׇ]/g,'').replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu,'');
 return word==='נכון'?'confirm':word==='שגוי'?'reject':null;
}
function decisionOf(comment:FeedbackGoogleComment){
 const human=comment.replies.filter(r=>!r.deleted&&!r.agent);
 for(let i=human.length-1;i>=0;i--){const d=replyDecision(human[i].content);if(d)return {decision:d,replyId:human[i].id};}
 return null;
}
function applyDecision(studentId:number,kind:string,id:number,decision:'confirm'|'reject',by:string):boolean {
 try{
  if(kind==='item'){
   const item=getMemoryItem(id);
   if(!item||item.studentId!==studentId||item.state!=='proposed')return false;
   (decision==='confirm'?confirmMemoryItem:rejectMemoryItem)(id,by);return true;
  }
  const change=getMemoryChange(id);
  if(!change||change.studentId!==studentId||change.state!=='proposed')return false;
  (decision==='confirm'?acceptMemoryChange:rejectMemoryChange)(id,by);return true;
 }catch(err){if((err as Error).message==='memory_state')return false;throw err;}
}
function commentText(target:string,body:string){
 return `${marker(target)}\n${body}\n\nהשיבו "נכון" לאישור או "שגוי" לדחייה.`;
}

/**
 * One sync for one student: apply tutor replies, record consolidation proposals,
 * rewrite the Doc if its text differs, and open comments for open proposals.
 */
export async function syncStudentMemoryDoc(api:MemoryDocApi,ctx:MemoryDocContext):Promise<MemoryDocResult> {
 if(!idOk(ctx.folderId)||!Number.isSafeInteger(ctx.student.id))fail('conflict');
 const {file}=await api.native(`student-memory:${ctx.student.id}`,`זיכרון למידה — ${oneLine(ctx.student.name)}`,DOC_MIME,ctx.folderId);
 const fileId=file.id;if(!idOk(fileId))fail('google_response');
 await assertPrivate(api,fileId,ctx);
 handle().prepare(`INSERT INTO student_memory_docs(student_id,file_id) VALUES (?,?) ON CONFLICT(student_id) DO UPDATE SET file_id=excluded.file_id`).run(ctx.student.id,fileId);

 // 1. Dispositions from existing threads (the learning-feedback collector, reused read-only).
 const threads:FeedbackGoogleApi={scope:api.scope,json:api.json,privateFolder:async()=>fail('conflict')};
 const comments=await listFeedbackComments(threads,fileId);
 const open=new Set<string>();let decided=0;
 const record=handle().prepare(`INSERT INTO student_memory_comments(file_id,target,comment_id,decided_reply_id) VALUES (?,?,?,?)
  ON CONFLICT(file_id,target) DO UPDATE SET comment_id=excluded.comment_id,decided_reply_id=COALESCE(excluded.decided_reply_id,student_memory_comments.decided_reply_id)`);
 for(const comment of comments){
  const m=MARKER.exec(comment.content);if(!m||comment.deleted)continue;
  const target=`${m[1]}:${m[2]}`;open.add(target);
  const found=decisionOf(comment);
  if(!found){record.run(fileId,target,comment.id,null);continue;}
  const applied=applyDecision(ctx.student.id,m[1],Number(m[2]),found.decision,`google-reply:${found.replyId}`);
  if(applied)decided++;
  record.run(fileId,target,comment.id,found.replyId);
  if(applied||!comment.resolved){
   const ack=found.decision==='confirm'?(m[1]==='item'?'אושר ונשמר בזיכרון.':'ההצעה אושרה והפריטים יצאו משימוש.'):(m[1]==='item'?'נדחה; הפריט לא ישמש.':'ההצעה נדחתה; לא שונה דבר.');
   const current=m[1]==='item'?getMemoryItem(Number(m[2])):getMemoryChange(Number(m[2]));
   if(current&&current.studentId===ctx.student.id)await appendReplyOnce(threads,fileId,comment.id,`memory.${m[1]}.${m[2]}`,ack,{resolve:true});
  }
 }

 // 2. Upkeep proposals, then render from the decided state.
 recordConsolidation(ctx.student.id);
 const items=listStudentMemory(ctx.student.id),changes=listMemoryChanges(ctx.student.id);
 const paragraphs=renderMemoryDoc(ctx.student,items,changes);
 const expected=paragraphs.map(p=>p.text).join('\n')+'\n';
 const current=await readDoc(api,fileId);
 let written=false;
 if(current.text!==expected){
  await assertPrivate(api,fileId,ctx);
  await writeDoc(api,fileId,paragraphs,current);
  const after=await readDoc(api,fileId);
  if(after.text!==expected)fail('google_response');
  written=true;
 }
 handle().prepare(`UPDATE student_memory_docs SET content_hash=?,synced_at=? WHERE student_id=?`)
  .run(createHash('sha256').update(expected).digest('hex'),new Date().toISOString(),ctx.student.id);

 // 3. One thread per open proposal, replay-safe by marker.
 let opened=0;
 const targets=[...items.filter(i=>i.state==='proposed').map(i=>({target:`item:${i.id}`,body:`השערה: ${oneLine(i.text)}\nמקור: ${SOURCE_LABEL[i.sourceKind]} · ${israelDay(i.createdAt)}`})),
  ...changes.filter(c=>c.state==='proposed').map(c=>({target:`change:${c.id}`,body:changeLine(c).replace(/^• /,'')}))];
 for(const t of targets){
  if(open.has(t.target)||opened>=COMMENTS_PER_SYNC)continue;
  const quoted=t.body.split('\n')[0].slice(0,1000);
  const created=await api.json(`${DRIVE}/${fileId}/comments?fields=id`,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({content:commentText(t.target,t.body),quotedFileContent:{mimeType:'text/plain',value:quoted}})});
  if(typeof created?.id!=='string')fail('google_response');
  record.run(fileId,t.target,created.id,null);opened++;
 }
 return {fileId,written,decided,opened};
}
