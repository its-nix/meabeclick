import {replayEnabled,replayState} from './replay.ts';
import{compileTeachingGuidance}from'../native-learning/run-folder.ts';
import {createHash} from 'node:crypto';
import {homeworkDeliveryStarted} from '../native-learning/homework-share.ts';
import {handle,inTransaction} from '../db.ts';
import {checkedPolicyScope,feedbackPolicyHash,feedbackRules,selectRunRules,type PolicyScope,type RunRuleContext} from './rules.ts';
import manifest from '../native-learning/authoring-manifest.json' with {type:'json'};

export type FeedbackState='collecting'|'queued'|'working'|'awaiting-review'|'applying'|'accepted'|'blocked'|'stale'|'rejected'|'cancelled';
export interface FeedbackArtifact {fileId:string;title:string;mimeType:string;kind:'slides'|'homework'|'sheet'|'guide';bookingId:number|null;sourceVersion:string;state:FeedbackState;feedbackHash:string;createdAt:string;updatedAt:string}
export interface FeedbackReply {id:string;content:string;author?:string;authorEmail?:string;createdTime?:string;me?:boolean;deleted?:boolean;agent?:boolean}
export interface FeedbackComment {id:string;content:string;findingDecision?:string;quotedText?:string;location?:string;author?:string;resolved?:boolean;deleted?:boolean;replies?:FeedbackReply[]}
export const feedbackTopics=['wording','worked-example','independent-practice','pacing','mathematical-notation','visual-layout','tutor-notes','homework','game-behavior','other'] as const;
export interface FeedbackProposal extends Partial<PolicyScope> {topic?:typeof feedbackTopics[number];patches:Array<{targetId:string;oldText:string;newText:string}>;summary:string;policySuggestion?:string;scope?:'artifact'|'future-guidance'|'generator-change';sourceSnapshot?:unknown;reviewBundle?:unknown}
export interface FeedbackRun {id:number;fileId:string;state:Exclude<FeedbackState,'collecting'>;attempts:number;applyAttempts:number;leaseUntil:string|null;sourceRevision:string;contentHash:string;sourceVersion:string;feedbackHash:string;fingerprint:string;comments:FeedbackComment[];proposal:FeedbackProposal|null;validation:Record<string,unknown>|null;result:unknown|null;errorCode:string|null;acceptedAt:string|null;createdAt:string;updatedAt:string}
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const EMPTY=hash('[]');
const stamp=()=>new Date().toISOString();
function limited(value:unknown,max:number,required=true):string {if(typeof value!=='string'||value.length>max||required&&!value.trim())throw Error('feedback_schema');return value;}
function json(value:unknown,max=1024*1024):string {const text=JSON.stringify(value);if(typeof text!=='string'||Buffer.byteLength(text)>max)throw Error('feedback_limit');return text;}
function fileId(value:string){if(!/^[A-Za-z0-9_-]{10,200}$/.test(value))throw Error('feedback_schema');return value;}
function lease(ms=15*60_000){if(!Number.isFinite(ms)||ms<=0||ms>2*60*60_000)throw Error('feedback_lease');return new Date(Date.now()+ms).toISOString();}
const DOCUMENT='application/vnd.google-apps.document';
// A guidelines rule request is stored under the read-only 'sheet' kind; its Doc MIME type identifies it.
function artifact(row:Record<string,unknown>|undefined):FeedbackArtifact|null {return row?{fileId:String(row.file_id),title:String(row.title),mimeType:String(row.mime_type),kind:(row.kind==='sheet'&&row.mime_type===DOCUMENT?'guide':row.kind) as FeedbackArtifact['kind'],bookingId:row.booking_id==null?null:Number(row.booking_id),sourceVersion:String(row.source_version),state:row.state as FeedbackState,feedbackHash:String(row.feedback_hash),createdAt:String(row.created_at),updatedAt:String(row.updated_at)}:null;}
function run(row:Record<string,unknown>|undefined):FeedbackRun|null {return row?{id:Number(row.id),fileId:String(row.file_id),state:row.state as FeedbackRun['state'],attempts:Number(row.attempts),applyAttempts:Number(row.apply_attempts),leaseUntil:row.lease_until as string|null,sourceRevision:String(row.source_revision),contentHash:String(row.content_hash),sourceVersion:String(row.source_version),feedbackHash:String(row.feedback_hash),fingerprint:String(row.fingerprint),comments:JSON.parse(String(row.comments)),proposal:row.proposal?JSON.parse(String(row.proposal)):null,validation:row.validation?JSON.parse(String(row.validation)):null,result:row.result?JSON.parse(String(row.result)):null,errorCode:row.error_code as string|null,acceptedAt:row.accepted_at as string|null,createdAt:String(row.created_at),updatedAt:String(row.updated_at)}:null;}
function bookingCurrent(a:FeedbackArtifact){return a.state!=='cancelled'&&(a.bookingId===null||handle().prepare("SELECT 1 FROM bookings_v2 WHERE id=? AND status='confirmed'").get(a.bookingId));}
function invalidate(id:string,now:string,commentsOnly=false){handle().prepare("UPDATE learning_feedback_runs SET state='stale',lease_until=NULL,error_code=COALESCE(error_code,'feedback_changed'),updated_at=? WHERE file_id=? AND state IN ('queued','working','awaiting-review','applying','blocked') AND NOT (? AND state='applying')").run(now,id,Number(commentsOnly));}
function requireArtifact(id:string){const a=getFeedbackArtifact(id);if(!a)throw Error('feedback_not_found');if(!bookingCurrent(a))throw Error('feedback_cancelled');return a;}
export function getFeedbackArtifact(id:string):FeedbackArtifact|null{return artifact(handle().prepare('SELECT * FROM learning_feedback_artifacts WHERE file_id=?').get(id));}
export function listFeedbackArtifacts():FeedbackArtifact[]{return handle().prepare('SELECT * FROM learning_feedback_artifacts ORDER BY created_at,file_id').all().map(r=>artifact(r)!);}
export function registerFeedbackArtifact(input:{fileId:string;title:string;mimeType:string;kind:FeedbackArtifact['kind'];bookingId?:number|null;sourceVersion:string}):FeedbackArtifact {
 fileId(input.fileId);limited(input.title,500);limited(input.sourceVersion,200);const types={slides:'application/vnd.google-apps.presentation',homework:DOCUMENT,sheet:'application/vnd.google-apps.spreadsheet',guide:DOCUMENT};
 if(!Object.hasOwn(types,input.kind)||types[input.kind]!==input.mimeType||input.kind==='guide'&&!input.fileId.startsWith('guide-rule-'))throw Error('feedback_schema');
 const bookingId=input.bookingId??null;if(bookingId!==null&&(!Number.isSafeInteger(bookingId)||bookingId<=0))throw Error('feedback_schema');
 return inTransaction(()=>{const old=getFeedbackArtifact(input.fileId),now=stamp();
  if(old&&(old.kind!==input.kind||old.mimeType!==input.mimeType||old.bookingId!==bookingId))throw Error('feedback_conflict');
  if(old&&!bookingCurrent(old)||!old&&bookingId!==null&&!handle().prepare("SELECT 1 FROM bookings_v2 WHERE id=? AND status='confirmed'").get(bookingId))throw Error('feedback_cancelled');
  if(old&&old.sourceVersion!==input.sourceVersion){invalidate(input.fileId,now);handle().prepare("UPDATE learning_feedback_artifacts SET state='collecting' WHERE file_id=?").run(input.fileId);}
  handle().prepare(`INSERT INTO learning_feedback_artifacts(file_id,title,mime_type,kind,booking_id,source_version,feedback_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET title=excluded.title,source_version=excluded.source_version,updated_at=excluded.updated_at`).run(input.fileId,input.title,input.mimeType,input.kind==='guide'?'sheet':input.kind,bookingId,input.sourceVersion,EMPTY,now,now);
  return getFeedbackArtifact(input.fileId)!;
 });
}
function normalizeComment(c:FeedbackComment):FeedbackComment {
 const id=limited(c.id,200);if(!/^[-\w]+(?:\.[-\w]+)*$/.test(id))throw Error('feedback_schema');
 const replies=(c.replies??[]).filter(r=>!r.agent).map(r=>({id:limited(r.id,200),content:limited(r.content,12000,false),...(r.author?{author:limited(r.author,500)}:{}),deleted:!!r.deleted})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 if(replies.length>500||new Set(replies.map(r=>r.id)).size!==replies.length)throw Error('feedback_schema');
 return{id,content:limited(c.content,12000,false),...(c.findingDecision?{findingDecision:limited(c.findingDecision,64)}:{}),...(c.quotedText?{quotedText:limited(c.quotedText,12000)}:{}),...(c.location?{location:limited(c.location,4000)}:{}),...(c.author?{author:limited(c.author,500)}:{}),resolved:!!c.resolved,deleted:!!c.deleted,replies};
}
export function listFeedbackComments(id:string):FeedbackComment[]{return handle().prepare('SELECT content FROM learning_feedback_comments WHERE file_id=? ORDER BY comment_id').all(id).map(r=>JSON.parse(String(r.content)));}
/** Ignore thread closure and simple acknowledgements while verifying an already-written correction. */
export function applicationFeedbackHash(run:FeedbackRun):string {
 const artifact=requireArtifact(run.fileId);
 if(artifact.feedbackHash===run.feedbackHash)return artifact.feedbackHash;
 const reviewed=new Map(run.comments.map(comment=>[comment.id,comment]));
 for(const current of listFeedbackComments(run.fileId)){
  if(current.deleted||current.resolved)continue;
  const prior=reviewed.get(current.id);
  const material=({id,content,findingDecision,quotedText,location,author}:FeedbackComment)=>[id,content,findingDecision,quotedText,location,author];
  if(!prior||json(material(prior))!==json(material(current)))throw Error('feedback_changed');
  const priorReplies=new Map(prior.replies?.map(reply=>[reply.id,json(reply)]));
  if(current.replies?.some(reply=>!reply.agent&&!reply.deleted&&!/^(?:thanks|thank you|תודה|תודה רבה)[.!\s]*$/iu.test(reply.content.trim())&&priorReplies.get(reply.id)!==json(reply)))throw Error('feedback_changed');
 }
 return artifact.feedbackHash;
}
/** Supply a complete, paginated snapshot. Missing threads become deleted; agent replies and timestamps are not review evidence. */
export function ingestFeedbackComments(id:string,comments:FeedbackComment[]):FeedbackArtifact {
 if(!Array.isArray(comments)||comments.length>1000)throw Error('feedback_limit');const normalized=comments.map(normalizeComment);json(normalized);
 if(new Set(normalized.map(c=>c.id)).size!==normalized.length)throw Error('feedback_schema');
 return inTransaction(()=>{const a=requireArtifact(id),now=stamp(),known=listFeedbackComments(id),ids=new Set(normalized.map(c=>c.id));
  const all=[...normalized,...known.filter(c=>!ids.has(c.id)).map(c=>({...c,deleted:true}))].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  json(all);const fingerprint=hash(json(all));
  for(const c of all){const text=json(c);handle().prepare(`INSERT INTO learning_feedback_comments(file_id,comment_id,content,fingerprint,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(file_id,comment_id) DO UPDATE SET content=excluded.content,fingerprint=excluded.fingerprint,updated_at=excluded.updated_at`).run(id,c.id,text,hash(text),now);}
  if(fingerprint!==a.feedbackHash){
   const latest=listFeedbackReviews(id)[0];
   const preserveAccepted=a.state==='accepted'&&latest?.state==='accepted'&&latest.sourceVersion===a.sourceVersion&&!all.some(c=>!c.resolved&&!c.deleted);
   invalidate(id,now,true);handle().prepare('UPDATE learning_feedback_artifacts SET feedback_hash=?,state=?,updated_at=? WHERE file_id=?').run(fingerprint,preserveAccepted?'accepted':latest?.state==='applying'?'applying':'collecting',now,id);
  }
  return getFeedbackArtifact(id)!;
 });
}
export function getFeedbackReview(id:number):FeedbackRun|null{return run(handle().prepare('SELECT * FROM learning_feedback_runs WHERE id=?').get(id));}
export function listFeedbackReviews(id?:string):FeedbackRun[]{return handle().prepare('SELECT * FROM learning_feedback_runs WHERE (? IS NULL OR file_id=?) ORDER BY id DESC').all(id??null,id??null).map(r=>run(r)!);}
export function queueFeedbackReview(id:string,sourceRevision:string,contentHash:string,options:{retry?:boolean}={}):FeedbackRun {
 limited(sourceRevision,300);limited(contentHash,200);
 return inTransaction(()=>{const a=requireArtifact(id),now=stamp(),comments=listFeedbackComments(id).filter(c=>!c.deleted&&!c.resolved);
  if(!comments.length)throw Error('feedback_empty');
  if(handle().prepare("SELECT 1 FROM learning_feedback_runs WHERE file_id=? AND source_version=? AND state='applying'").get(id,a.sourceVersion))throw Error('feedback_apply_pending');
  const fingerprint=hash(json([a.sourceVersion,a.feedbackHash,sourceRevision,contentHash]));
  const old=run(handle().prepare('SELECT * FROM learning_feedback_runs WHERE file_id=? AND fingerprint=?').get(id,fingerprint));
  if(old){
   const needsFreshReview=['feedback_restored','feedback_apply_attempts_exhausted'].includes(old.errorCode??'');
   if(options.retry&&(['blocked','rejected'].includes(old.state)||needsFreshReview)){if(old.acceptedAt&&!needsFreshReview)throw Error('feedback_apply_pending');handle().prepare(`UPDATE learning_feedback_runs
   SET prior_reviews=json_insert(prior_reviews,'$[#]',json(?)),state='queued',review_attempts=0,apply_attempts=0,
       rule_replay=NULL,error_code=NULL,proposal=NULL,validation=NULL,result=NULL,accepted_at=NULL,
       recheck_outcome=CASE WHEN recheck_outcome='pass' THEN 'superseded' ELSE recheck_outcome END,updated_at=? WHERE id=?`)
   .run(JSON.stringify(feedbackReviewEvidence(old.id)[0]),now,old.id);handle().prepare("UPDATE learning_feedback_artifacts SET state='queued',updated_at=? WHERE file_id=?").run(now,id);}return getFeedbackReview(old.id)!;}
  invalidate(id,now);
  const r=handle().prepare(`INSERT INTO learning_feedback_runs(file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,created_at,updated_at) VALUES(?,'queued',?,?,?,?,?,?,?,?)`).run(id,sourceRevision,contentHash,a.sourceVersion,a.feedbackHash,fingerprint,json(comments),now,now);
  handle().prepare("UPDATE learning_feedback_artifacts SET state='queued',updated_at=? WHERE file_id=?").run(now,id);
  return getFeedbackReview(Number(r.lastInsertRowid))!;
 });
}
const currentSource=(requireFeedback:boolean)=>`EXISTS(SELECT 1 FROM learning_feedback_artifacts a WHERE a.file_id=learning_feedback_runs.file_id AND a.source_version=learning_feedback_runs.source_version AND ${requireFeedback?'a.feedback_hash=learning_feedback_runs.feedback_hash AND ':''}a.state<>'cancelled' AND (a.booking_id IS NULL OR EXISTS(SELECT 1 FROM bookings_v2 b WHERE b.id=a.booking_id AND b.status='confirmed')))`;
const CURRENT=currentSource(true), APPLY_SOURCE=currentSource(false);
function stateArtifact(r:FeedbackRun){handle().prepare('UPDATE learning_feedback_artifacts SET state=?,updated_at=? WHERE file_id=?').run(r.state,r.updatedAt,r.fileId);return r;}
/** A review whose worker died this many times stops being reclaimed; a human 'ready' retry queues it again. */
export const MAX_FEEDBACK_REVIEW_ATTEMPTS=3;
export function claimFeedbackReview(input:{id?:number;leaseMs?:number}={}):FeedbackRun|null {
 const now=stamp(),until=lease(input.leaseMs);
 return inTransaction(()=>{
  for(const row of handle().prepare(`UPDATE learning_feedback_runs SET state='blocked',error_code='feedback_attempts_exhausted',lease_until=NULL,updated_at=? WHERE state='working' AND lease_until<=? AND review_attempts>=? AND COALESCE(recheck_state,'')<>'started' AND ${CURRENT} RETURNING *`).all(now,now,MAX_FEEDBACK_REVIEW_ATTEMPTS))stateArtifact(run(row)!);
  const r=run(handle().prepare(`UPDATE learning_feedback_runs SET state='working',attempts=attempts+1,review_attempts=review_attempts+1,lease_until=?,updated_at=? WHERE id=(SELECT id FROM learning_feedback_runs WHERE (? IS NULL OR id=?) AND (state='queued' OR state='working' AND lease_until<=? AND review_attempts<? AND COALESCE(recheck_state,'')<>'started') AND ${CURRENT} ORDER BY id LIMIT 1) RETURNING *`).get(until,now,input.id??null,input.id??null,now,MAX_FEEDBACK_REVIEW_ATTEMPTS));return r?stateArtifact(r):null;});
}
function checkedProposal(p:FeedbackProposal):string {
 if(!p||p.topic!==undefined&&!feedbackTopics.includes(p.topic)||!Array.isArray(p.patches)||p.patches.length>50||p.scope!==undefined&&!['artifact','future-guidance','generator-change'].includes(p.scope))throw Error('feedback_schema');limited(p.summary,6000);
 const keys=new Set<string>();for(const patch of p.patches){limited(patch.targetId,300);limited(patch.oldText,12000);limited(patch.newText,12000);const key=json([patch.targetId,patch.oldText]);if(patch.oldText===patch.newText||keys.has(key))throw Error('feedback_schema');keys.add(key);}
 if(p.policySuggestion!==undefined){limited(p.policySuggestion,1000);if(!checkedPolicyScope(p))throw Error('feedback_proposal_invalid');}return json(p);
}
/** Validation must be the server-checked reviewer result, never a client-supplied approval. */
export function completeFeedbackReview(input:{id:number;attempt:number;proposal:FeedbackProposal;validation:Record<string,unknown>}):FeedbackRun|null {
 const proposal=checkedProposal(input.proposal),validation=json(input.validation);
 if(!input.validation||!['pass','revise','blocked'].includes(String(input.validation.status)))throw Error('feedback_schema');
 const now=stamp(),state=input.validation.status==='pass'?'awaiting-review':'blocked';
 return inTransaction(()=>{const r=run(handle().prepare(`UPDATE learning_feedback_runs SET state=?,proposal=?,validation=?,lease_until=NULL,error_code=?,updated_at=? WHERE id=? AND attempts=? AND state='working' AND lease_until>? AND ${CURRENT} RETURNING *`).get(state,proposal,validation,state==='blocked'?'feedback_validation':null,now,input.id,input.attempt,now));return r?stateArtifact(r):null;});
}
export function failFeedbackReview(input:{id:number;attempt:number;code:string;result?:unknown;restoredHomework?:boolean}):FeedbackRun|null {
 if(!/^[a-z0-9_-]{1,80}$/.test(input.code))throw Error('feedback_schema');const now=stamp();
 return inTransaction(()=>{const r=run(handle().prepare(`UPDATE learning_feedback_runs SET state=CASE WHEN ? IN ('feedback_restored','feedback_apply_attempts_exhausted') THEN 'stale' ELSE 'blocked' END,error_code=?,lease_until=NULL,updated_at=?,
    result=COALESCE(?,result),homework_edit_pending=CASE WHEN ? THEN 0 ELSE homework_edit_pending END
    WHERE id=? AND attempts=? AND ((state='applying' AND lease_until>? AND ${APPLY_SOURCE}) OR
    ((state='working' AND lease_until>? OR state='awaiting-review' AND ?='feedback_assigned_material') AND ${CURRENT})) RETURNING *`).get(input.code,input.code,now,input.result===undefined?null:json(input.result),input.restoredHomework?1:0,input.id,input.attempt,now,now,input.code));return r?stateArtifact(r):null;});
}
/** Call only for an explicit human acceptance. A resumed expired application must reconcile original/new text before further Google writes. */
export function beginFeedbackApply(input:{id:number;sourceRevision:string;contentHash:string;leaseMs?:number}):FeedbackRun|null {
 const now=stamp(),until=lease(input.leaseMs);
 return inTransaction(()=>{const prior=getFeedbackReview(input.id);if(!prior)return null;
  if(homeworkDeliveryStarted(prior.fileId))throw Error('feedback_assigned_material');
  if(prior.sourceRevision!==input.sourceRevision||prior.contentHash!==input.contentHash)throw Error('feedback_conflict');
  if(prior.validation?.status!=='pass')throw Error('feedback_validation');
  const archive=prior.state==='blocked'||(prior.state==='applying'&&prior.result!=null);
  const previous=archive?JSON.stringify(feedbackReviewEvidence(prior.id)[0]):null;
  const r=run(handle().prepare(`UPDATE learning_feedback_runs SET
   prior_reviews=CASE WHEN ? IS NULL THEN prior_reviews ELSE json_insert(prior_reviews,'$[#]',json(?)) END,
   homework_edit_pending=CASE WHEN json_array_length(proposal,'$.patches')>0 AND EXISTS(
     SELECT 1 FROM learning_feedback_artifacts a WHERE a.file_id=learning_feedback_runs.file_id AND a.kind='homework')
     THEN 1 ELSE homework_edit_pending END,
   error_code=NULL,result=CASE
    WHEN state='applying' OR json_extract(result,'$.stage') IN
     ('preparing-native-feedback','writing-native-feedback','applied-native-feedback','restoring-native-feedback') THEN result
    WHEN state='awaiting-review' THEN json_object('stage','preparing-native-feedback','revision',source_revision,
     'contentHash',content_hash,'finalOutcome','unverified','validation',NULL)
    ELSE NULL END,
   apply_attempts=CASE WHEN state<>'applying' THEN 1
    WHEN error_code IN ('paused','disabled') THEN apply_attempts ELSE apply_attempts+1 END,
   state='applying',attempts=attempts+1,lease_until=?,accepted_at=COALESCE(accepted_at,?),updated_at=? WHERE id=? AND
   (state='applying' AND lease_until<=? AND ${APPLY_SOURCE}
    OR (state='awaiting-review' OR state='blocked' AND accepted_at IS NOT NULL) AND ${CURRENT}) RETURNING *`).get(previous,previous,until,now,now,input.id,now));return r?stateArtifact(r):null;
 });
}
export function deferFeedbackApply(input:{id:number;attempt:number;code:string}):void {
 const now=stamp();
 handle().prepare(`UPDATE learning_feedback_runs SET error_code=?,lease_until=?,updated_at=?
  WHERE id=? AND attempts=? AND state='applying' AND lease_until>? AND ${APPLY_SOURCE}`)
  .run(input.code,lease(5*60_000),now,input.id,input.attempt,now);
}
/** One grace interval for a missing source. Keep the journal and homework hold for a manual retry. */
export function markFeedbackApplySourceUnavailable(input:{id:number;attempt:number}):void {
 const now=stamp();
 inTransaction(()=>{
  const unavailable=run(handle().prepare(`UPDATE learning_feedback_runs SET
   state=CASE WHEN error_code='feedback_source_unavailable' THEN 'blocked' ELSE state END,
   lease_until=CASE WHEN error_code='feedback_source_unavailable' THEN NULL ELSE ? END,
   error_code='feedback_source_unavailable',updated_at=?
   WHERE id=? AND attempts=? AND state='applying' AND lease_until<=? RETURNING *`)
   .get(lease(5*60_000),now,input.id,input.attempt,now));
  if(unavailable?.state==='blocked'&&handle().prepare(`SELECT 1 FROM learning_feedback_runs WHERE id=? AND ${APPLY_SOURCE}`).get(unavailable.id))stateArtifact(unavailable);
 });
}
/** Older uncertain edits must accompany the next full homework document review. */
export function pendingHomeworkReviews(fileId:string){
 return handle().prepare(`SELECT id,attempts,comments,proposal FROM learning_feedback_runs
  WHERE file_id=? AND homework_edit_pending=1 ORDER BY id`).all(fileId).map(row=>({
  id:Number(row.id),attempt:Number(row.attempts),comments:JSON.parse(String(row.comments)) as FeedbackComment[],
  patches:(JSON.parse(String(row.proposal)) as FeedbackProposal).patches
 }));
}
export function finishFeedbackApply(input:{id:number;attempt:number;result:unknown;feedbackHash?:string;reviewedHomework?:Array<{id:number;attempt:number}>}):FeedbackRun|null {
 const result=json(input.result),now=stamp();
 return inTransaction(()=>{
  const r=run(handle().prepare(`UPDATE learning_feedback_runs SET state='accepted',result=?,feedback_hash=COALESCE(?,feedback_hash),lease_until=NULL,error_code=NULL,updated_at=?
   WHERE id=? AND attempts=? AND state='applying' AND accepted_at IS NOT NULL AND lease_until>? AND ${APPLY_SOURCE}
   AND COALESCE(?,feedback_hash)=(SELECT feedback_hash FROM learning_feedback_artifacts WHERE file_id=learning_feedback_runs.file_id)
   RETURNING *`).get(result,input.feedbackHash??null,now,input.id,input.attempt,now,input.feedbackHash??null));
  if(!r)return null;
  if(r.proposal?.patches.length&&(input.result as {validation?:{status?:string}})?.validation?.status==='pass'){
   const clear=handle().prepare('UPDATE learning_feedback_runs SET homework_edit_pending=0 WHERE file_id=? AND id=? AND attempts=?');
   for(const verified of input.reviewedHomework??[])clear.run(r.fileId,verified.id,verified.attempt);
   clear.run(r.fileId,r.id,r.attempts);
  }
  return stateArtifact(r);
 });
}
export function rejectFeedbackReview(id:number):FeedbackRun|null {
 const now=stamp();return inTransaction(()=>{const prior=getFeedbackReview(id);if(prior?.acceptedAt&&['blocked','applying'].includes(prior.state))throw Error('feedback_apply_pending');const r=run(handle().prepare(`UPDATE learning_feedback_runs SET state='rejected',lease_until=NULL,updated_at=? WHERE id=? AND state IN ('queued','working','awaiting-review','blocked') AND ${CURRENT} RETURNING *`).get(now,id));return r?stateArtifact(r):null;});
}
/** Separate human action; accepting a deck does not silently change future lessons. */
export function approveFeedbackPolicy(id:number):{guidance:string[];hash:string} {
 return inTransaction(()=>{const r=getFeedbackReview(id);if(!r||r.state!=='accepted'||!r.acceptedAt||r.validation?.status!=='pass'||!r.proposal?.policySuggestion)throw Error('feedback_policy_state');requireArtifact(r.fileId);limited(r.proposal.policySuggestion,1000);
  if(handle().prepare('SELECT 1 FROM learning_feedback_policies WHERE run_id=?').get(id))return acceptedFeedbackRules();
  // Fail closed: a rule reaches future lessons only after a current replay compared at least one lesson without regressions.
  if(!replayEnabled())throw Error('feedback_policy_replay_disabled');
  const replay=replayState(r);
  if(replay.status!=='complete'||replay.result.timedOut||!replay.result.candidates.some(candidate=>candidate.after!=='unavailable'))throw Error('feedback_policy_replay_required');
  if(replay.result.newlyFail!==0)throw Error('feedback_policy_replay_regression');
  const scope=checkedPolicyScope(r.proposal);
  if(!scope)throw Error('feedback_proposal_invalid');
  handle().prepare(`INSERT INTO learning_feedback_policies(run_id,guidance,created_at,level,scope_key,target,artifact_type)
   VALUES(?,?,?,?,?,?,?) ON CONFLICT(run_id) DO NOTHING`).run(id,r.proposal.policySuggestion,stamp(),scope.level,scope.scopeKey,scope.target,scope.artifactType);
  compileTeachingGuidance(feedbackRules(true));
  return acceptedFeedbackRules();
 });
}
export function revokeFeedbackPolicy(id:number):{guidance:string[];hash:string} {
 handle().prepare('UPDATE learning_feedback_policies SET revoked_at=COALESCE(revoked_at,?) WHERE run_id=?').run(stamp(),id);return acceptedFeedbackRules();
}
export function acceptedFeedbackRules():{guidance:string[];hash:string} {
 const rules=feedbackRules(true);
 return{guidance:[...new Set(rules.map(rule=>rule.guidance))],hash:feedbackPolicyHash(rules)};
}

export function hasRevokedFeedbackGuidance(guidance: readonly string[]): boolean {
 return Boolean(handle().prepare(`SELECT 1 FROM learning_feedback_policies p
  WHERE p.revoked_at IS NOT NULL AND p.guidance IN (SELECT value FROM json_each(?))
  AND p.level=4 AND p.scope_key='math' AND p.artifact_type='any' AND p.target IN ('generator','both')
  AND NOT EXISTS (SELECT 1 FROM learning_feedback_policies active
   WHERE active.guidance=p.guidance AND active.revoked_at IS NULL AND active.level=p.level
   AND active.scope_key=p.scope_key AND active.artifact_type=p.artifact_type AND active.target IN ('generator','both'))
  LIMIT 1`).get(json(guidance)));
}

/** Only delivery metadata is retried here; a notification retry never spends another model call. */
export function claimFeedbackNotification(runId:number,phase:string,leaseMs=10*60_000):{attempt:number}|null {
 if(!Number.isSafeInteger(runId)||runId<=0||!/^[a-z0-9._-]{1,100}$/.test(phase))throw Error('feedback_schema');
 if(!Number.isFinite(leaseMs)||leaseMs<=0||leaseMs>10*60_000)throw Error('feedback_lease');
 const now=stamp(),until=lease(leaseMs);
 return inTransaction(()=>{
  if(!getFeedbackReview(runId))return null;
  handle().prepare(`INSERT INTO learning_feedback_notifications(run_id,phase,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(run_id,phase) DO NOTHING`).run(runId,phase,now,now);
  const row=handle().prepare(`UPDATE learning_feedback_notifications SET state='working',attempts=attempts+1,lease_until=?,updated_at=? WHERE run_id=? AND phase=? AND (state='pending' OR state='working' AND lease_until<=?) RETURNING attempts`).get(until,now,runId,phase,now);
  return row?{attempt:Number(row.attempts)}:null;
 });
}
export function finishFeedbackNotification(runId:number,phase:string,attempt:number):boolean {
 if(!Number.isSafeInteger(runId)||runId<=0||!/^[a-z0-9._-]{1,100}$/.test(phase)||!Number.isSafeInteger(attempt)||attempt<=0)throw Error('feedback_schema');
 const now=stamp();
 return !!handle().prepare(`UPDATE learning_feedback_notifications SET state='completed',lease_until=NULL,updated_at=? WHERE run_id=? AND phase=? AND attempts=? AND state='working' AND lease_until>?`).run(now,runId,phase,attempt,now).changes;
}
/** Preserve late verification evidence without granting approval or changing cancellation/stale state. */
export function recordFeedbackEvidence(input:{id:number;attempt:number;result:unknown}):boolean {
 const result=json(input.result),now=stamp();
 if(!Number.isSafeInteger(input.id)||input.id<=0||!Number.isSafeInteger(input.attempt)||input.attempt<=0)throw Error('feedback_schema');
 return !!handle().prepare('UPDATE learning_feedback_runs SET result=?,updated_at=? WHERE id=? AND attempts=?').run(result,now,input.id,input.attempt).changes;
}
export function listPendingFeedbackNotifications(limit=50):Array<{runId:number;phase:string}> {
 if(!Number.isSafeInteger(limit)||limit<1||limit>500)throw Error('feedback_limit');
 return handle().prepare(`SELECT run_id,phase FROM learning_feedback_notifications WHERE state='pending' OR state='working' AND lease_until<=? ORDER BY updated_at,run_id,phase LIMIT ?`).all(stamp(),limit).map(row=>({runId:Number(row.run_id),phase:String(row.phase)}));
}
export function listFeedbackPolicies(){return feedbackRules();}

const reviewChecks=['mathCorrect','studentAnswersHidden','teachingClear','brandConsistent','visualEvidenceReviewed','feedbackAddressed'] as const;
export function feedbackFailureCategory(code:string|null){
 if(!code)return null;
 if(['conflict','feedback_changed','feedback_conflict','feedback_stale_approval'].includes(code))return 'source-changed';
 if(['engine-auth','engine-quota','engine-timeout','engine-missing','engine-home-guidance','quota','authorization','permissions','disconnected','api_setup'].includes(code))return code;
 if(['feedback_validation','native_review_invalid','native_review_evidence'].includes(code))return 'verification';
 if(code==='feedback_assigned_material')return 'released-material';
 if(code==='feedback_proposal_invalid')return 'invalid-proposal';
 if(code==='feedback_restore_failed')return 'restore-failed';
 if(code==='feedback_policy_replay_disabled'||code==='feedback_source_unavailable')return code;
 return 'operational-failure';
}
/** Read bounded fields for all attempts without loading native snapshots, text or reviewer findings. */
export function feedbackReviewEvidence(id?:number){
 const validation=(path:string)=>`json_object('status',json_extract(${path},'$.status'),
  'checks',json_extract(${path},'$.checks'),'imageCount',json_array_length(${path},'$.reviewedImages'))`;
 const rows=handle().prepare(`SELECT id,attempts,state,fingerprint,error_code,
  json_extract(proposal,'$.scope') AS scope,json_extract(proposal,'$.topic') AS topic,
  json_array_length(proposal,'$.patches') AS patches,json_extract(proposal,'$.policySuggestion') AS suggestion,
  json_extract(validation,'$.kind') AS kind,${validation('validation')} AS before,
  ${validation("json_extract(result,'$.validation')")} AS after
  FROM learning_feedback_runs ${id===undefined?'':'WHERE id=?'} ORDER BY id DESC`).all(...(id===undefined?[]:[id]));
 function verification(raw:unknown){
  const v=JSON.parse(String(raw));
  if(!v.status)return null;
  return {status:['pass','revise','blocked'].includes(v.status)?String(v.status):'unknown',
   failedChecks:reviewChecks.filter(key=>v.checks?.[key]===false),imagesReviewed:Number(v.imageCount??0)};
 }
 return rows.map(row=>({
  review:Number(row.id),attempt:Number(row.attempts),state:String(row.state),sourceFingerprint:String(row.fingerprint),
  scope:row.scope??(row.patches?'artifact':row.suggestion?'future-guidance':row.patches===null?null:'generator-change'),
  topic:feedbackTopics.find(topic=>topic===row.topic)??'unclassified',proposedPatches:Number(row.patches??0),suggestedRuleHash:row.suggestion?hash(String(row.suggestion)):null,
  proposalReview:verification(row.before),appliedReview:verification(row.after),
  failure:row.kind==='requires-generator-change'?'requires-generator-change':feedbackFailureCategory(row.error_code as string|null),
 }));
}

/** Projection for sharing outside the private teaching workspace. Free-form text never leaves it. */
export function learningFeedbackEvidence(){
 const db=handle();
 const reviews=feedbackReviewEvidence();
 const byId=new Map(reviews.map(r=>[r.review,r]));
 const previousAttempts=db.prepare("SELECT prior_reviews FROM learning_feedback_runs WHERE prior_reviews<>'[]' ORDER BY id").all()
  .flatMap(row=>JSON.parse(String(row.prior_reviews)) as typeof reviews);
 const rules=listFeedbackPolicies().map(p=>{
  const source=byId.get(p.runId)!;
  return {review:p.runId,sourceFingerprint:source.sourceFingerprint,topic:source.topic,ruleHash:hash(p.guidance),state:p.revokedAt?'revoked':'active'};
 });
 const failures:Record<string,number>={};
 for(const review of [...previousAttempts,...reviews]){
  for(const reason of new Set([review.failure,...(review.proposalReview?.failedChecks??[]),...(review.appliedReview?.failedChecks??[])])){
   if(reason)failures[reason]=(failures[reason]??0)+1;
  }
 }
 const openFeedback=db.prepare(`SELECT a.kind,a.state,count(*) AS threads FROM learning_feedback_comments c
  JOIN learning_feedback_artifacts a ON a.file_id=c.file_id WHERE a.state<>'cancelled'
  AND NOT json_extract(c.content,'$.resolved') AND NOT json_extract(c.content,'$.deleted')
  GROUP BY a.kind,a.state ORDER BY a.kind,a.state`).all();
 const delivery=db.prepare('SELECT state,count(*) AS notifications FROM learning_feedback_notifications GROUP BY state ORDER BY state').all();
 const active=feedbackRules(true),policyHash=feedbackPolicyHash(active);
 const hashesByContext=new Map<string,string>();
 const lessonsWithCurrentPolicy=db.prepare(`SELECT json_extract(snapshot,'$.authored.feedbackPolicyHash') AS hash,
  json_extract(snapshot,'$.authoringPolicy.context') AS context FROM native_lesson_jobs
  WHERE json_extract(snapshot,'$.authored.feedbackPolicyHash') IS NOT NULL`).all().filter(row=>{
  if(typeof row.context!=='string')return row.hash===policyHash;
  let policyHashForContext=hashesByContext.get(row.context);
  if(policyHashForContext===undefined){
   const context=JSON.parse(row.context) as RunRuleContext;
   policyHashForContext=feedbackPolicyHash(selectRunRules(context,active));
   hashesByContext.set(row.context,policyHashForContext);
  }
  return row.hash===policyHashForContext;
 }).length;
 const baseRules=['src/lib/learning/deck/rules.ts','src/lib/learning/deck/model.ts','src/lib/learning/deck/review-rules.ts'] as const;
 const held=db.prepare('SELECT count(DISTINCT file_id) AS count FROM learning_feedback_runs WHERE homework_edit_pending=1').get();
 return {homeworkHeldForVerification:Number(held?.count??0),baseRules:baseRules.map(path=>({path,sha256:manifest.files[path]})),openFeedback,reviews,previousAttempts,failures,rules,policyHash,lessonsWithCurrentPolicy,delivery};
}
