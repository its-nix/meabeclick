import { observeOperation } from '../telemetry.ts';
/**
 * The periodic student-memory pass: for every student with memory, record
 * consolidation proposals and sync their `זיכרון למידה` Doc.
 *
 * Runs behind the same switch and the same learning-workspace connection as the
 * learning-feedback worker. With Google not connected, or no native workspace,
 * it does nothing. One student's failure never stops the others.
 */
import {handle} from '../db.ts';
import {accountForStudent,getStudentById} from '../entities.ts';
import {recordConsolidation} from './consolidation.ts';
import {syncStudentMemoryDoc,type MemoryDocApi} from './google.ts';

export interface MemorySyncConnection {
 api:MemoryDocApi;
 /** The student's existing Drive folder id; throws when it does not exist yet. */
 folder:(student:{id:number;name:string})=>Promise<string>;
 /** Google identities of the student and family, who must never be granted this Doc. */
 forbiddenEmails:(studentId:number)=>(string|null|undefined)[];
}
export interface MemorySyncDeps {enabled?:()=>boolean;connect?:()=>Promise<MemorySyncConnection|null>}
export interface MemorySyncOutcome {state:'disabled'|'not-configured'|'done';students:number;failed:number}

export const memorySyncEnabled=()=>process.env.LEARNING_FEEDBACK_ENABLED==='true';

async function connectWorkspace():Promise<MemorySyncConnection|null> {
 const {nativeWorkspace}=await import('../learning-archive.ts');
 const workspace=nativeWorkspace();if(!workspace)return null;
 const {learningService}=await import('../learning-google.ts');
 let access;try{access=learningService().syncAccess();}catch{return null;}
 const {centralDriveApi}=await import('../central-drive/api.ts');
 const {nativeStudentFolder}=await import('../native-learning/homework-placement.ts');
 const {studentGoogleEmail,parentGoogleEmail}=await import('../google-login.ts');
 const api=centralDriveApi({access,checkpoint:{read:()=>null,write:()=>{}}});
 await api.prepare();
 return {
  api:{scope:api.scope,ownerEmail:api.ownerEmail,json:api.json,native:(key,name,type,parent)=>{access.assertCurrent();return api.native(key,name,type,parent);}},
  folder:async student=>(await nativeStudentFolder(api,access.config.learningFolderId,workspace,student,true)).id,
  forbiddenEmails:id=>[studentGoogleEmail(id),parentGoogleEmail(id),accountForStudent(id)?.email],
 };
}

export async function runStudentMemorySync(deps:MemorySyncDeps={}):Promise<MemorySyncOutcome> {
 if(!(deps.enabled??memorySyncEnabled)())return {state:'disabled',students:0,failed:0};
 let connection:MemorySyncConnection|null=null;
 try{connection=await (deps.connect??connectWorkspace)();}
 catch(err){console.error('[student-memory] workspace unavailable:',(err as Error).message);}
 if(!connection)return {state:'not-configured',students:0,failed:0};
 const ids=(handle().prepare('SELECT DISTINCT student_id FROM student_memory_items ORDER BY student_id').all() as {student_id:number}[]).map(r=>r.student_id);
 let failed=0;
 for(const id of ids){
  try{
   recordConsolidation(id);
   const student=getStudentById(id);if(!student)continue;
   const folderId=await connection.folder({id:student.id,name:student.name});
   await syncStudentMemoryDoc(connection.api,{student:{id:student.id,name:student.name},folderId,forbiddenEmails:connection.forbiddenEmails(id)});
  }catch(err){failed++;console.error(`[student-memory] doc sync failed for student ${id}:`,(err as Error).message);}
 }
 return {state:'done',students:ids.length,failed};
}

let timer:ReturnType<typeof setInterval>|undefined;let running=false;
/** Started beside the learning-feedback worker; a no-op until that switch is on. */
export function startStudentMemorySync(){
 if(timer)return;
 const tick=()=>{if(running)return;running=true;observeOperation('student-memory.sync', runStudentMemorySync, result => result.state === 'disabled' || (result.state === 'done' && result.failed === 0)).catch(err=>console.error('[student-memory] sync failed:',(err as Error).message)).finally(()=>{running=false;});};
 tick();timer=setInterval(tick,15*60_000);timer.unref();
}
