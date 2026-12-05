import {practiceHomework} from './coverage-practice.ts';
import {decodeWorkspaceRows} from '../../learning/workspace.ts';
import {handle,inTransaction} from '../db.ts';
import {parentGoogleEmail,studentGoogleEmail} from '../google-login.ts';
import type {FamilyAccess} from '../family.ts';
import {countableHomework} from '../../learning/native-homework.ts';
import {addHomework} from '../lessons.ts';
import {resolveSkillNode} from './results.ts';
import type {ApprovalSheet} from './approval-sync.ts';
import {commitNativePreparation} from './persistence.ts';

const LINK='*';
const idPattern=/^[\w-]{10,200}$/;
type Role='reader'|'writer';
export type HomeworkGrant={role:Role|null;permissionId:string|null};
type Target={materialId:string;studentId:number;bookingId:number;title:string;docId:string;reviewFolderId:string;releaseId:string;sourceHash:string};
export interface HomeworkShareApi {
 place(target:Target):Promise<string>;
 restrictSharing(docId:string,parentId:string,grants:ReadonlyMap<string,Role>,prior:ReadonlyMap<string,HomeworkGrant>):Promise<void>;
 ensure(docId:string,parentId:string,grantee:string,role:Role,prior:HomeworkGrant|undefined,checkCurrent:()=>Promise<void>,beforeWrite:()=>void|Promise<void>):Promise<{created:boolean;permissionId:string}>;
 revoke(docId:string,grantee:string,grant:HomeworkGrant):Promise<boolean>;
 verifyDelivery(docId:string,parentId:string,grants:ReadonlyMap<string,Role>):Promise<string|null>;
}

function homeworkId(url:unknown) {
 const match=String(url).match(/^https:\/\/docs\.google\.com\/document\/d\/([\w-]{10,200})(?:\/edit)?(?:[?#].*)?$/);
 return match?.[1]??null;
}
/** A pending grant reserves the document even when a response is lost. */
export function homeworkDeliveryStarted(docId:string):boolean {
 return Boolean(handle().prepare(`SELECT 1 FROM native_homework_delivery WHERE doc_id=?
  UNION ALL SELECT 1 FROM native_homework_documents WHERE doc_id=?
  UNION ALL SELECT 1 FROM native_homework_grants WHERE doc_id=? LIMIT 1`).get(docId,docId,docId));
}
function feedbackHomeworkHeld(docId:string):boolean {
 return !!handle().prepare('SELECT 1 FROM learning_feedback_runs WHERE file_id=? AND homework_edit_pending=1').get(docId);
}
function registeredDoc(materialId:string,docId:string){
 const id=/^native-(\d+)-homework$/.exec(materialId)?.[1];
 if(!id||!idPattern.test(docId))return false;
 const row=handle().prepare('SELECT booking_id,bundle FROM native_lesson_jobs WHERE id=?').get(Number(id));
 return Boolean(row?.bundle&&(JSON.parse(String(row.bundle)).homework?.id===docId||practiceHomework(Number(row.booking_id),docId)));
}
const currentJob=(id:number)=>handle().prepare(`SELECT j.student_id,j.booking_id,j.state,j.bundle
 FROM native_lesson_jobs j JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id
 WHERE j.id=? AND b.status='confirmed'`).get(id);

function eligibleHomework(grids:Awaited<ReturnType<ApprovalSheet['read']>>['grids']) {
 const materials=decodeWorkspaceRows(grids,'Materials'),assignments=decodeWorkspaceRows(grids,'Assignments');
 const targets=new Map<string,Target>();
 const seen=new Set<string>();
 for(const m of materials.rows){
  if(m.kind!=='homework'||m.provider!=='google_docs'||m.review_status!=='approved'||m.publication_status!=='published'||m.audience!=='student'||m.is_demo!==false)continue;
  const materialId=String(m.material_id),jobId=/^native-(\d+)-homework$/.exec(materialId)?.[1];
  const docId=homeworkId(m.url);
  if(!jobId||!docId||typeof m.release_id!=='string'||!m.release_id.trim())continue;
  const job=currentJob(Number(jobId));
  if(job?.state!=='review'||m.student_id!==`student-${job.student_id}`||!job.bundle)continue;
  const original=JSON.parse(String(job.bundle)),sourceHash=String(m.content_sha256??'');
  const receipt=practiceHomework(Number(job.booking_id),docId,sourceHash)?.receipt??original;
  // A retained original Doc stays in the folder the original draft put it in, even beside replacement games.
  const folder=receipt.homeworkFolderId??(receipt.homework?.id===original.homework?.id?original.reviewFolderId:receipt.reviewFolderId);
  if(receipt.homework?.id!==docId||receipt.sourceHash!==sourceHash||!idPattern.test(folder??''))continue;
  const live=assignments.rows.some(a=>a.assignment_id===`${materialId}-assignment`&&a.material_id===materialId&&a.student_id===m.student_id&&
    a.lesson_id===`booking-${job.booking_id}`&&a.is_demo===false&&['assigned','submitted','reviewed'].includes(String(a.status)));
  if(!live)continue;
  if(seen.has(docId)){for(const [key,t] of targets)if(t.docId===docId)targets.delete(key);continue;}
  seen.add(docId);
  targets.set(materialId,{materialId,docId,studentId:Number(job.student_id),bookingId:Number(job.booking_id),title:String(m.title??'').trim().slice(0,200)||'שיעורי בית',reviewFolderId:folder,releaseId:m.release_id,sourceHash});
 }
 return {targets,problems:[...materials.problems,...assignments.problems]};
}

/** Verify the booking still belongs to this learner and agrees with the authored lesson. */
function bookingEnrollment(target:Target):number|null {
 const row=handle().prepare(`SELECT e.id FROM bookings_v2 b
  JOIN enrollments e ON e.id=b.enrollment_id AND e.student_id=b.student_id
  JOIN native_lesson_jobs j ON j.booking_id=b.id AND j.student_id=b.student_id
  WHERE b.id=? AND b.student_id=? AND (json_extract(j.snapshot,'$.enrollmentId') IS NULL
   OR json_extract(j.snapshot,'$.enrollmentId')=e.id)`).get(target.bookingId,target.studentId);
 return row ? Number(row.id) : null;
}

/** The one plan skill this Doc practises, or null. Only when every homework task of the authored lesson names the same objective, and the plan resolves it to exactly one visible skill — otherwise unknown stays unknown. */
function homeworkSkillNode(target:Target):number|null {
 const row=handle().prepare("SELECT json_extract(snapshot,'$.authored.bundle') AS bundle FROM native_lesson_jobs WHERE booking_id=? AND student_id=?").get(target.bookingId,target.studentId);
 try{
  const bundle=(practiceHomework(target.bookingId,target.docId,target.sourceHash)?.bundle??JSON.parse(String(row?.bundle))) as {homework?:Array<{objectiveId?:unknown}>;objectives?:Array<{id?:unknown;title?:unknown}>};
  const ids=new Set((bundle.homework??[]).map(t=>String(t?.objectiveId??'')));
  if(ids.size!==1)return null;
  const [objectiveId]=ids;
  if(!objectiveId)return null;
  const title=bundle.objectives?.find(o=>o?.id===objectiveId)?.title;
  const node=resolveSkillNode(target.studentId,target.bookingId,objectiveId,typeof title==='string'?title:undefined,{enrollmentId:bookingEnrollment(target)});
  return node===null?null:Number(node);
 }catch{return null;}// an unreadable or missing authored lesson resolves to no skill
}

/** Makes the Doc visible and makes its homework row (once), in ONE transaction: a crash can never leave a Doc a child can open without the row that lets them hand it in.
 * The delivery row remembers the homework row, so every later pass (and a withdraw-then-reapprove) finds it and does nothing. */
function publishHomework(target:Target,resourceKey:string|null,assertPublication:()=>void) {
 const db=handle();
 commitNativePreparation(()=>{
  assertPublication();
  if(feedbackHomeworkHeld(target.docId))throw Error('homework_edit_pending');
  const delivery=db.prepare('SELECT homework_id FROM native_homework_delivery WHERE material_id=? AND student_id=? AND doc_id=?')
   .get(target.materialId,target.studentId,target.docId);
  if(!delivery)throw Error('homework_delivery_changed');
  const previous=db.prepare('SELECT homework_id FROM native_homework_documents WHERE student_id=? AND material_id=? AND doc_id=?')
   .get(target.studentId,target.materialId,target.docId);
  const homeworkId=previous?.homework_id??delivery.homework_id??addHomework({
   studentId:target.studentId,task:target.title,bookingId:target.bookingId,nodeId:homeworkSkillNode(target),
  });
  if(!previous)db.prepare('INSERT INTO native_homework_documents(student_id,material_id,doc_id,homework_id) VALUES (?,?,?,?)')
   .run(target.studentId,target.materialId,target.docId,homeworkId);
  db.prepare(`UPDATE native_homework_delivery SET homework_id=?,resource_key=?,
   ready=EXISTS(SELECT 1 FROM homework WHERE id=? AND student_id=?)
   WHERE material_id=?`).run(homeworkId,resourceKey,homeworkId,target.studentId,target.materialId);
 });
}

/** Homework rows that stand for a native Doc: the student page shows these through the Doc card, not as written tasks. */
export function nativeHomeworkIds(studentId:number):number[] {
 return handle().prepare('SELECT homework_id FROM native_homework_documents WHERE student_id=? UNION SELECT homework_id FROM native_homework_delivery WHERE student_id=? AND homework_id IS NOT NULL ORDER BY homework_id').all(studentId,studentId).map(r=>Number(r.homework_id));
}

const safeCode=(e:unknown)=>String((e as Error)?.message??'error').replace(/[^\w :;,.-]/g,'').slice(0,80)||'error';

export async function syncHomeworkShares(input:{sheet:ApprovalSheet;api:HomeworkShareApi;emailFor?:(studentId:number)=>string|null;parentEmailFor?:(studentId:number)=>string|null}) {
 const db=handle(),out={shared:0,revoked:0,failed:0,problems:[] as string[],error:undefined as string|undefined};
 let snapshot:ReturnType<typeof eligibleHomework>;
 try{snapshot=eligibleHomework((await input.sheet.read()).grids);}catch(e){out.error=safeCode(e);return out;}
 out.problems=snapshot.problems;
 function wanted(studentId:number):Map<string,Role>|null {
  const student=(input.emailFor??studentGoogleEmail)(studentId)?.toLowerCase();
  const parent=student?(input.parentEmailFor??parentGoogleEmail)(studentId)?.toLowerCase():null;
  if(parent&&parent===student)return null;
  if(!student)return new Map([[LINK,'writer']]);
  return new Map([[student,'writer'],...(parent?[[parent,'reader'] as const]:[])]);
 }
 const desired=new Map<string,Map<string,Role>>();
 for(const target of snapshot.targets.values()){
  const grants=wanted(target.studentId);
  if(!grants){out.failed++;out.problems.push(`${target.materialId}: student and parent use the same Google account`);continue;}
  desired.set(target.materialId,grants);
 }
 const record=db.prepare(`INSERT INTO native_homework_grants(material_id,doc_id,grantee,role) VALUES (?,?,?,?)
   ON CONFLICT(material_id,doc_id,grantee) DO NOTHING`);
 const bind=db.prepare(`UPDATE native_homework_grants SET permission_id=? WHERE material_id=? AND doc_id=? AND grantee=?`);
 const forget=db.prepare(`DELETE FROM native_homework_grants WHERE material_id=? AND doc_id=? AND grantee=?`);
 const pending=db.prepare(`INSERT INTO native_homework_delivery(material_id,student_id,doc_id,ready,access_mode) VALUES (?,?,?,0,?)
   ON CONFLICT(material_id) DO UPDATE SET student_id=excluded.student_id,doc_id=excluded.doc_id,
   homework_id=CASE WHEN native_homework_delivery.doc_id=excluded.doc_id AND native_homework_delivery.student_id=excluded.student_id THEN native_homework_delivery.homework_id END,
   ready=CASE WHEN native_homework_delivery.doc_id=excluded.doc_id
    AND native_homework_delivery.student_id=excluded.student_id AND native_homework_delivery.access_mode=excluded.access_mode THEN native_homework_delivery.ready ELSE 0 END,
   access_mode=excluded.access_mode`);
 const hide=db.prepare('UPDATE native_homework_delivery SET ready=0 WHERE material_id=?');
 const grantRows=db.prepare('SELECT grantee,role,permission_id FROM native_homework_grants WHERE material_id=? AND doc_id=?');
 const decodeGrant=(row:Record<string,unknown>):HomeworkGrant=>({
  role:row.role as Role|null,permissionId:row.permission_id as string|null,
 });
 const failed=new Set<string>();
 for(const old of db.prepare('SELECT material_id FROM native_homework_delivery').all()){
  if(!desired.has(String(old.material_id)))hide.run(old.material_id);
 }
 async function revoke(id:string,doc:string,grantee:string,grant:HomeworkGrant){
  if(!registeredDoc(id,doc)&&!db.prepare('SELECT 1 FROM native_homework_documents WHERE material_id=? AND doc_id=?').get(id,doc))throw Error('unverified_homework_grant');
  if(await input.api.revoke(doc,grantee,grant))out.revoked++;
  forget.run(id,doc,grantee);
 }
 for(const row of db.prepare('SELECT material_id,doc_id,grantee,role,permission_id FROM native_homework_grants').all()){
  const id=String(row.material_id),doc=String(row.doc_id),grantee=String(row.grantee),grant=decodeGrant(row);
  if(grant.role&&snapshot.targets.get(id)?.docId===doc&&desired.get(id)?.get(grantee)===grant.role)continue;
  hide.run(id);
  try{await revoke(id,doc,grantee,grant);}
  catch(e){failed.add(id);out.failed++;out.problems.push(`${id}: revoke ${safeCode(e)}`);}
 }
 for(const [id,grants] of desired){
  if(failed.has(id))continue;
  const target=snapshot.targets.get(id)!;
  let assertPublication=()=>{}, assertNewGrant=()=>{};
  const checkCurrent=async()=>{
   if(feedbackHomeworkHeld(target.docId))throw Error('homework_edit_pending');
   // Read the approval again at the grant boundary, then check the current local identities.
   const read=await input.sheet.read();
   const current=eligibleHomework(read.grids).targets.get(id);
   await read.contentChecks?.[id]?.();
   assertPublication=()=>read.beforeMaterialPublish?.(id);
   assertNewGrant=()=>read.beforeHomeworkGrant?.(id);
   assertPublication();
   if(feedbackHomeworkHeld(target.docId))throw Error('homework_edit_pending');
   if(JSON.stringify(current)!==JSON.stringify(target)||JSON.stringify([...(wanted(target.studentId)??[])])!==JSON.stringify([...grants])){
    throw Error('homework_approval_changed');
   }
  };
  let grantAttempted=false;
  let recoveringGrant=false;
  try{
   await checkCurrent();
   inTransaction(()=>{
    if(feedbackHomeworkHeld(target.docId))throw Error('homework_edit_pending');
    pending.run(id,target.studentId,target.docId,grants.has(LINK)?'link':'named');
   },'immediate');
   const parentId=await input.api.place(target);
   const prior=new Map(grantRows.all(id,target.docId).map(row=>[String(row.grantee),decodeGrant(row)]));
   recoveringGrant=[...prior.values()].some(grant=>!grant.permissionId);
   await input.api.restrictSharing(target.docId,parentId,grants,prior);
   for(const [grantee,role] of grants){
    const result=await input.api.ensure(target.docId,parentId,grantee,role,prior.get(grantee),checkCurrent,()=>{
     inTransaction(()=>{
      assertPublication();
      assertNewGrant();
      if(feedbackHomeworkHeld(target.docId))throw Error('homework_edit_pending');
      record.run(id,target.docId,grantee,role);
      grantAttempted=true;
     },'immediate');
    });
    bind.run(result.permissionId,id,target.docId,grantee);
    if(result.created)out.shared++;
   }
   const key=await input.api.verifyDelivery(target.docId,parentId,grants);
   await checkCurrent();
   publishHomework(target,key,assertPublication);
  }catch(e){
   hide.run(id);out.failed++;out.problems.push(`${id}: ${safeCode(e)}`);
   if(!grantAttempted&&!recoveringGrant)db.prepare(`DELETE FROM native_homework_delivery
    WHERE material_id=? AND doc_id=? AND homework_id IS NULL AND ready=0
     AND NOT EXISTS(SELECT 1 FROM native_homework_grants WHERE doc_id=?)
     AND NOT EXISTS(SELECT 1 FROM native_homework_documents WHERE doc_id=?)`).run(id,target.docId,target.docId,target.docId);
   // Even if Drive lost its response, stop an obsolete grant from surviving the failed publication pass.
   let withdraw=['delivery_changed','homework_edit_pending','homework_approval_changed','report_approval_changed','homework_content_changed','homework_role_conflict','privacy'].includes(safeCode(e));
   if((grantAttempted||recoveringGrant)&&!withdraw){
    try{await checkCurrent();}catch{withdraw=true;}
   }
   if(withdraw){
    for(const row of grantRows.all(id,target.docId)){
     try{await revoke(id,target.docId,String(row.grantee),decodeGrant(row));}
     catch(error){out.problems.push(`${id}: revoke ${safeCode(error)}`);}
    }
   }
  }
 }

 return out;
}

/** The parent preview of the student board never receives forwardable links. */
export function studentHomeworkLinks(access:FamilyAccess,studentId:number) {
 if(!access.students.some(student=>student.id===studentId))return [];
 const parentPreview=access.identity.kind!=='student'&&!access.isSelf;
 const studentEmail=studentGoogleEmail(studentId)?.toLowerCase()??null;
 const parentEmail=parentPreview?parentGoogleEmail(studentId)?.toLowerCase():null;
 if(parentPreview&&!parentEmail)return [];
 return handle().prepare(`SELECT d.doc_id,d.access_mode,d.resource_key,d.homework_id FROM native_homework_delivery d
  JOIN homework h ON h.id=d.homework_id AND h.student_id=d.student_id
  JOIN native_lesson_jobs j ON d.material_id='native-'||j.id||'-homework' AND j.student_id=d.student_id
  JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id
  WHERE d.student_id=? AND d.ready=1 AND b.status='confirmed' AND j.state='review' AND (json_extract(j.bundle,'$.homework.id')=d.doc_id OR EXISTS(SELECT 1 FROM native_practice_candidates c WHERE c.booking_id=b.id AND c.state='approved' AND json_extract(c.candidate,'$.replaceHomework')=1 AND json_extract(c.candidate,'$.receipt.homework.id')=d.doc_id))
  AND ((? IS NULL AND d.access_mode='link') OR (d.access_mode='named' AND EXISTS (
    SELECT 1 FROM native_homework_grants g WHERE g.material_id=d.material_id AND g.doc_id=d.doc_id
    AND g.grantee=? AND g.role='writer' AND g.permission_id IS NOT NULL)))
  AND (?=0 OR (d.access_mode='named' AND EXISTS (
    SELECT 1 FROM native_homework_grants g WHERE g.material_id=d.material_id AND g.doc_id=d.doc_id
    AND g.grantee=? AND g.role='reader' AND g.permission_id IS NOT NULL
  ))) ORDER BY j.id DESC`).all(studentId,studentEmail,studentEmail,Number(parentPreview),parentEmail??null)
  .filter(r=>idPattern.test(String(r.doc_id)))
  .map(r=>{
   const forwardable=r.access_mode==='link';
   const url=new URL(`https://docs.google.com/document/d/${r.doc_id}/${parentPreview?'view':'edit'}`);
   if(forwardable&&typeof r.resource_key==='string')url.searchParams.set('resourcekey',r.resource_key);
   return {url:url.href,forwardable,homeworkId:r.homework_id==null?null:Number(r.homework_id)};
  });
}

/** Use the same delivery decision for family homework lists, submissions and progress. */
export function accessibleHomework<T extends {id:number|null}>(access:FamilyAccess|null,studentId:number,rows:T[]):T[] {
 if(!access)return rows; // The tutor can manage retained records.
 return countableHomework(rows,new Set(nativeHomeworkIds(studentId)),
  new Set(studentHomeworkLinks(access,studentId).map(link=>link.homeworkId)));
}
