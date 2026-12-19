/**
 * The `זיכרון למידה — <name>` Google Doc: a one-way rendering of the memory
 * store into the student's existing Drive folder, plus comment dispositions.
 *
 * The Doc holds tutor-private text, so its privacy is proven, not assumed:
 *   - before the Doc is created or reused, the student folder's ACL must be
 *     limited to named user grants for the connected owner and active tutors
 *     assigned to this student, including any inherited grants;
 *   - before EVERY write to the Doc — the body, each new comment, each reply —
 *     the Doc itself is re-read and must be in that folder, carry this
 *     workspace's scope, be owned by the owner and satisfy the same ACL check.
 * If any check fails, nothing (more) is written.
 *
 * Each open hypothesis (and each consolidation proposal) gets one file-level
 * Drive comment whose text starts with a marker. Google Docs does not display
 * API comment anchors, so the comment quotes the item instead. The connected
 * owner (Drive `author.me`) and verifiably identified assigned tutors can
 * decide. Exactly "נכון" confirms (accepts) and "שגוי" rejects, after trimming
 * whitespace. Unverified votes stay pending with an agent note. The agent
 * acknowledges decisions (including stale proposals) and resolves the thread.
 * Threads are found by marker on every sync, so no thread table is kept. No Google
 * scopes beyond the workspace's.
 */
import {israelDay} from '../../../../frontend/lib/shared/dates.ts';
import {handle} from '../db.ts';
import {listFeedbackComments,appendReplyOnce,type FeedbackGoogleApi,type FeedbackGoogleComment} from '../learning-feedback/google.ts';
import {listStudentMemory,memoryGroups,getMemoryItem,confirmMemoryItem,rejectMemoryItem,SOURCE_LABEL,type MemoryItem} from './store.ts';
import {recordConsolidation,listMemoryChanges,getMemoryChange,acceptMemoryChange,rejectMemoryChange,type MemoryChange} from './consolidation.ts';

const DRIVE='https://www.googleapis.com/drive/v3/files';
const DOCS='https://docs.googleapis.com/v1/documents';
const DOC_MIME='application/vnd.google-apps.document';
const FOLDER_MIME='application/vnd.google-apps.folder';
/** New comments opened per sync; the rest wait for the next one. */
const COMMENTS_PER_SYNC=20;
/** The rendered Doc's longest text: far inside the 2,000,000-character read limit below. */
export const MEMORY_DOC_LIMIT=200_000;
const DOC_READ_LIMIT=2_000_000;
/** Most items rendered per group, newest first. */
const DOC_GROUP_LIMIT=300;
const DOC_CHANGE_LIMIT=100;

export interface MemoryDocApi {
 scope:string;ownerEmail:string;
 json:FeedbackGoogleApi['json'];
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
const HYPOTHESIS_PROMPT_SCOPE='יצירת שיעורים ובדיקתם משתמשות בתיעוד עובדתי בלבד.';
/**
 * The Doc's paragraphs, deterministic for one database state, within
 * MEMORY_DOC_LIMIT. Budget is spent in priority order — open hypotheses, then
 * open consolidation proposals (both are what the tutor decides on), then the
 * confirmed groups in display order — at most DOC_GROUP_LIMIT items per group,
 * newest first. What does not fit is counted in a closing line.
 */
export function renderMemoryDoc(student:{name:string},items:MemoryItem[],changes:MemoryChange[]):Paragraph[] {
 const head:Paragraph[]=[{text:`זיכרון למידה — ${oneLine(student.name)}`,style:'TITLE'},
  {text:'המסמך מתעדכן אוטומטית מהאתר, ושינויים ידניים בגוף המסמך יוחלפו. לאישור השערה או הצעה השיבו בתגובה שלה "נכון", ולדחייה "שגוי" — מילה אחת, בלי מירכאות או סימני פיסוק.',style:'NORMAL_TEXT'},
  {text:`השערות נשמרות כאן לעיון. ${HYPOTHESIS_PROMPT_SCOPE}`,style:'NORMAL_TEXT'},
  {text:'פרטי למורה בלבד — אין לשתף את המסמך עם התלמיד/ה או עם המשפחה.',style:'NORMAL_TEXT'}];
 const groups=memoryGroups(items,'tutor');
 if(!groups.length&&!changes.some(c=>c.state==='proposed'))return [...head,{text:'אין עדיין פריטים. מה שלא ידוע — לא נרשם.',style:'NORMAL_TEXT'}];
 const reserve=200;
 let budget=MEMORY_DOC_LIMIT-head.reduce((n,p)=>n+p.text.length+1,0)-reserve;let omitted=0;
 const admit=(lines:string[],cap:number,extra:number)=>{
  const out:string[]=[];
  lines.forEach((line,i)=>{if(i>=cap||line.length+1+(out.length?0:extra)>budget){omitted++;return;}budget-=line.length+1+(out.length?0:extra);out.push(line);});
  return out;
 };
 const hypotheses=groups.filter(g=>g.hypotheses),confirmed=groups.filter(g=>!g.hypotheses);
 const admitted=new Map<string,string[]>();
 // Each group's first admitted line also pays for its headings.
 for(const g of hypotheses)admitted.set(g.key,admit(g.items.map(itemLine),DOC_GROUP_LIMIT,g.heading.length+1));
 const openChanges=admit(changes.filter(c=>c.state==='proposed').map(changeLine),DOC_CHANGE_LIMIT,40);
 for(const g of confirmed)admitted.set(g.key,admit(g.items.map(itemLine),DOC_GROUP_LIMIT,g.heading.length+1));
 const out=[...head];let section='';
 for(const group of groups){
  const lines=admitted.get(group.key)??[];if(!lines.length)continue;
  if(group.hypotheses){out.push({text:group.heading,style:'HEADING_1'});}
  else{
   const [label,tier]=group.heading.split(' · ');
   if(label!==section){section=label;out.push({text:label,style:'HEADING_1'});}
   out.push({text:tier,style:'HEADING_2'});
  }
  for(const line of lines)out.push({text:line,style:'NORMAL_TEXT'});
 }
 if(openChanges.length){
  out.push({text:'הצעות לסידור הזיכרון',style:'HEADING_1'});
  for(const line of openChanges)out.push({text:line,style:'NORMAL_TEXT'});
 }
 if(omitted)out.push({text:`(${omitted} פריטים ישנים יותר הושמטו מהמסמך; הם נשמרים באתר)`,style:'NORMAL_TEXT'});
 return out;
}

/* ---- Privacy ---- */

const FIELDS='id,mimeType,parents,owners(emailAddress),permissions(id,type,role,emailAddress,deleted),trashed,appProperties';
const PRIVACY_QUERY=`fields=${encodeURIComponent(FIELDS)}&includePermissionsForView=published`;
const emailKey=(value:unknown)=>typeof value==='string'?value.toLowerCase():'';

function assignedTutorEmails(ctx:MemoryDocContext){
 const forbidden=new Set(ctx.forbiddenEmails.map(emailKey));
 const rows=handle().prepare(`SELECT DISTINCT t.email FROM enrollments e
  JOIN teachers t ON t.id=e.teacher_id
  WHERE e.student_id=? AND t.active=1 AND t.email IS NOT NULL`).all(ctx.student.id);
 return new Set(rows.map(row=>emailKey(row.email)).filter(email=>email&&!forbidden.has(email)));
}

type UserGrant={id?:string;type?:unknown;emailAddress?:unknown;deleted?:unknown};
/** Check the complete My Drive ACL, including inherited grants. */
function assertAllowedGrants(api:MemoryDocApi,ctx:MemoryDocContext,perms:unknown):UserGrant[]{
 if(!Array.isArray(perms)||!perms.length)return fail('privacy');
 const grants:UserGrant[]=perms;
 const owner=emailKey(api.ownerEmail);
 if(!owner||ctx.forbiddenEmails.some(email=>emailKey(email)===owner))fail('privacy');
 const allowed=assignedTutorEmails(ctx);
 allowed.add(owner);
 for(const p of grants){
  if(p?.type!=='user'||!allowed.has(emailKey(p.emailAddress))||p.deleted===true)fail('privacy');
 }
 return grants;
}
/** Homework sharing grants access per homework file, so the memory Doc cannot inherit those grants.
 * A student or family grant on the folder itself still blocks Doc creation. */
async function assertFolderPrivate(api:MemoryDocApi,ctx:MemoryDocContext){
 const folder=await api.json(`${DRIVE}/${ctx.folderId}?${PRIVACY_QUERY}`);
 if(folder?.id!==ctx.folderId||folder.mimeType!==FOLDER_MIME||folder.trashed)fail('conflict');
 assertAllowedGrants(api,ctx,folder.permissions);
}
/** Check the Doc's location, ownership and allowed grants before every write. */
async function assertDocPrivate(api:MemoryDocApi,fileId:string,ctx:MemoryDocContext){
 const file=await api.json(`${DRIVE}/${fileId}?${PRIVACY_QUERY}`);
 if(file?.id!==fileId||file.mimeType!==DOC_MIME||file.trashed||file.parents?.length!==1||file.parents[0]!==ctx.folderId)fail('conflict');
 if(file.appProperties?.meaCentralScope!==api.scope)fail('conflict');
 if(!file.owners?.some((o:{emailAddress?:string})=>emailKey(o.emailAddress)===emailKey(api.ownerEmail)))fail('privacy');
 return assertAllowedGrants(api,ctx,file.permissions);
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
 if(text.length>DOC_READ_LIMIT)fail('source_limit');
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
/** Exactly "נכון" or "שגוי" after trimming whitespace only. Quotes or punctuation make it no decision. */
export function replyDecision(content:string):'confirm'|'reject'|null {
 const word=String(content??'').trim();
 return word==='נכון'?'confirm':word==='שגוי'?'reject':null;
}
/** Drive usually omits both author identifiers. A display name cannot prove identity. */
function decisionOf(comment:FeedbackGoogleComment,ctx:MemoryDocContext,ownerEmail:string,grants:UserGrant[]){
 const tutors=assignedTutorEmails(ctx);
 tutors.delete(emailKey(ownerEmail));
 let pending=false;
 for(const reply of [...comment.replies].reverse()){
  if(reply.deleted||reply.agent)continue;
  const decision=replyDecision(reply.content);
  if(!decision)continue;
  const email=reply.authorEmail??(reply.authorPermissionId
   ?grants.find(grant=>grant.id===reply.authorPermissionId)?.emailAddress:undefined);
  if(reply.me===true||tutors.has(emailKey(email)))return {decision,replyId:reply.id};
  pending=true;
 }
 return pending?'pending':null;
}
/** Applies a decision to a still-open target. True when the target's state changed. */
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
/** The acknowledgement for what the target's state now is, or null while it is still open. */
function ackFor(kind:string,state:string):string|null {
 if(kind==='item')return state==='confirmed'?`ההשערה אושרה ונשמרה לעיון. ${HYPOTHESIS_PROMPT_SCOPE}`:state==='rejected'?'נדחה; הפריט לא ישמש.':state==='retired'?'הפריט כבר יצא משימוש.':null;
 return state==='accepted'?'ההצעה אושרה והפריטים יצאו משימוש.':state==='rejected'?'ההצעה נדחתה; לא שונה דבר.'
  :state==='stale'?'הפריטים השתנו מאז שההצעה הוצגה, ולכן לא שונה דבר. אם עדיין יש כפילות תופיע הצעה חדשה.':null;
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
 // Check the folder before the Doc can inherit its grants.
 await assertFolderPrivate(api,ctx);
 const {file}=await api.native(`student-memory:${ctx.student.id}`,`זיכרון למידה — ${oneLine(ctx.student.name)}`,DOC_MIME,ctx.folderId);
 const fileId=file.id;if(!idOk(fileId))fail('google_response');
 const checkDoc=()=>assertDocPrivate(api,fileId,ctx);
 const grants=await checkDoc();
 const beforeSend=async()=>{await checkDoc();};

 // 1. Dispositions from existing threads (the learning-feedback collector, reused read-only).
 const threads:FeedbackGoogleApi={scope:api.scope,json:api.json,privateFolder:async()=>fail('conflict')};
 const comments=await listFeedbackComments(threads,fileId);
 const open=new Set<string>();let decided=0;
 for(const comment of comments){
  const m=MARKER.exec(comment.content);if(!m||comment.deleted)continue;
  const kind=m[1],id=Number(m[2]),target=`${kind}:${id}`;open.add(target);
  if(!comment.replies.length)continue;
  const found=decisionOf(comment,ctx,api.ownerEmail,grants);if(!found)continue;
  const targetState=()=>kind==='item'?getMemoryItem(id):getMemoryChange(id);
  if(found==='pending'){
   const current=targetState();
   if(current?.studentId===ctx.student.id&&current.state==='proposed'){
    await appendReplyOnce(threads,fileId,comment.id,`memory.${kind}.${id}.pending`,
     'לא ניתן לאמת את זהות הכותב/ת או את השיוך לתלמיד/ה. ההחלטה נשארה ממתינה.',{beforeSend});
   }
   continue;
  }
  const applied=applyDecision(ctx.student.id,kind,id,found.decision,`google-reply:${found.replyId}`);
  if(applied)decided++;
  const current=targetState();
  if(!current||current.studentId!==ctx.student.id)continue;
  const ack=ackFor(kind,current.state);
  if(!ack||(comment.resolved&&!applied))continue;
  await appendReplyOnce(threads,fileId,comment.id,`memory.${kind}.${id}`,ack,{resolve:true,beforeSend});
 }

 // 2. Upkeep proposals, then render from the decided state.
 recordConsolidation(ctx.student.id);
 const items=listStudentMemory(ctx.student.id),changes=listMemoryChanges(ctx.student.id);
 const paragraphs=renderMemoryDoc(ctx.student,items,changes);
 const expected=paragraphs.map(p=>p.text).join('\n')+'\n';
 const current=await readDoc(api,fileId);
 let written=false;
 if(current.text!==expected){
  await checkDoc();
  await writeDoc(api,fileId,paragraphs,current);
  const after=await readDoc(api,fileId);
  if(after.text!==expected)fail('google_response');
  written=true;
 }

 // 3. One thread per open proposal, replay-safe by marker; privacy re-proven before each.
 let opened=0;
 const targets=[...items.filter(i=>i.state==='proposed').map(i=>({target:`item:${i.id}`,body:`השערה: ${oneLine(i.text)}\nמקור: ${SOURCE_LABEL[i.sourceKind]} · ${israelDay(i.createdAt)}`})),
  ...changes.filter(c=>c.state==='proposed').map(c=>({target:`change:${c.id}`,body:changeLine(c).replace(/^• /,'')}))];
 for(const t of targets){
  if(open.has(t.target)||opened>=COMMENTS_PER_SYNC)continue;
  await checkDoc();
  const quoted=t.body.split('\n')[0].slice(0,1000);
  const created=await api.json(`${DRIVE}/${fileId}/comments?fields=id`,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({content:commentText(t.target,t.body),quotedFileContent:{mimeType:'text/plain',value:quoted}})});
  if(typeof created?.id!=='string')fail('google_response');
  opened++;
 }
 return {fileId,written,decided,opened};
}
