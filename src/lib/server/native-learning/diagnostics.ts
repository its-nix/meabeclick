/** Console/journal only. Never serialize errors, stacks or caller-owned text. */
const CODES=new Set([
 'native_preparation_failed','authorization','permissions','ownership','privacy','conflict','api_setup','quota','disconnected','disabled','paused','source_limit','native_register_schema',
 'engine-quota','engine-auth','engine-missing','engine-timeout','bad-output','engine-failed','native_authoring_invalid','native_authoring_locked','native_feedback_policy_limit',
 'native_review_revise','native_review_blocked','native_review_invalid','native_review_repair_limit','native_review_failed','native_review_evidence','native_review_input',
 'native_player_controls','native_player_evidence','native_player_evidence_limit','native_player_input','native_player_layout','native_player_math','native_player_missing_task','native_player_privacy','native_player_runtime','native_text_overflow',
 'ENOENT','EACCES','EPERM','EMFILE','ENFILE','ENOMEM','EIO','ENOSPC','EBUSY','ENOTEMPTY','ERR_SQLITE_ERROR',
]);
function field(error:unknown,key:'kind'|'code'|'errcode'):unknown{
 try{return error==null?undefined:(error as Record<string,unknown>)[key];}catch{return undefined;}
}
export function nativeSqliteCode(error:unknown):number|null{
 const value=field(error,'errcode');
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
}
function errorFields(error:unknown){
 const code=[field(error,'kind'),field(error,'code')].find(value=>typeof value==='string'&&CODES.has(value));
 return {code:typeof code==='string'?code:'unknown',sqliteCode:nativeSqliteCode(error)};
}
export type NativeTracePhase='generate'|'render'|'review'|'output-read'|'validate'|'rules-alignment'|'context'|'saveReport'|'cleanup'|'failure-persistence'|'drain'|'recheck-reservation'|'persistence-timeout';
export function traceNative(phase:NativeTracePhase,outcome:'start'|'completed'|'failed'|'persisted'|'null'|'throw',input:{error?:unknown;secondaryError?:unknown;attempt?:number;candidateHash?:string}={}){
 try{
 const {error,secondaryError,attempt,candidateHash}=input;
 const primary=errorFields(error),secondary=errorFields(secondaryError);
 console.warn('[native-preparation]',JSON.stringify({time:new Date().toISOString(),phase,outcome,
  ...(error===undefined?{}:primary),
  ...(secondaryError===undefined?{}:{secondaryCode:secondary.code,secondarySqliteCode:secondary.sqliteCode}),
  ...(Number.isSafeInteger(attempt)&&Number(attempt)>0?{attempt:attempt}:{}),
  ...(typeof candidateHash==='string'&&/^[a-f0-9]{64}$/.test(candidateHash)?{candidateHash:candidateHash}:{})}));
 }catch{/* Diagnostics are best-effort, including property extraction and journal failure. */}
}
