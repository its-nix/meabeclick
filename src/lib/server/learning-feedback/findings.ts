/** Independent-reviewer findings as "🤖 בודק" comment threads on the tutor-private deck.
 * Google stays the review surface: the tutor answers נכון / שגוי / free text in the thread.
 * SQLite maps finding ids to comment ids so posting is idempotent and dispositions are durable. */
import {createHash} from 'node:crypto';
import {handle,inTransaction} from '../db.ts';
import {getNativeLessonJob} from '../native-learning/jobs.ts';
import type {NativeValidation} from '../native-learning/validation.ts';
import type {VisualLesson} from '../../learning/deck/model.ts';
import type {FeedbackSnapshot} from './google.ts';
import * as S from './store.ts';

export type Finding=NativeValidation['findings'][number];
export type FindingDisposition='pending'|'accepted'|'disputed'|'correction';
export interface FindingAnchor {kind:'slide'|'file';label:string;slideNumber?:number;pageId?:string;pageCount?:number;quote?:string}
/** Structural subset of the worker's FeedbackSource. */
export interface FindingSource {fileId:string;mimeType:string;kind:string;parentId:string;bookingId:number|null;version:string;bundle:VisualLesson;staffOnly?:boolean}
export interface FindingScope {scope:string;bookingId:number|null;runId:number|null;deck:FindingSource;findings:Finding[];evidence:Record<string,unknown>}
export interface FindingComment {
 findingId:string;scope:string;bookingId:number|null;runId:number|null;fileId:string;finding:Finding;anchor:FindingAnchor;evidence:Record<string,unknown>;
 commentId:string|null;state:'posting'|'posted';disposition:FindingDisposition;tutorReplyId:string|null;tutorReplyCreatedAt:string|null;tutorReply:string|null;acknowledgedReplyId:string|null;
 createdAt:string;postedAt:string|null;dispositionAt:string|null;updatedAt:string;
}
export interface FindingRecheck {runId:number;scope:string;state:'started'|'completed';outcome:string|null;notifiedAt:string|null;decisions:Record<string,string>}
export interface FindingCounterexample {id:number;findingId:string;scope:string;finding:Finding;evidence:Record<string,unknown>;tutorReplyId:string;tutorReply:string;createdAt:string}
interface ThreadReply {id:string;content:string;deleted?:boolean;agent?:boolean;me?:boolean;authorEmail?:string;createdTime?:string}

const SLIDES='application/vnd.google-apps.presentation';
const stamp=()=>new Date().toISOString();
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// ── Reply keywords ─────────────────────────────────────────────────
const BIDI=/[؜‎‏‪-‮⁦-⁩﻿]/gu;
const ACCEPT=new Set(['נכון','correct']);
const DISPUTE=new Set(['שגוי','wrong','לא נכון','incorrect']);
/** Exact keyword after normalization. "לא נכון" is a dispute; any other text is a correction request. */
export function parseFindingReply(text:string):Exclude<FindingDisposition,'pending'>|null{
 const value=String(text??'').normalize('NFKC').replace(BIDI,'').replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu,'').replace(/\s+/gu,' ').toLowerCase();
 if(!value)return null;
 if(ACCEPT.has(value))return 'accepted';
 if(DISPUTE.has(value))return 'disputed';
 return 'correction';
}
/** A deleted decision stays pending until a newer reply supersedes it. */
export function latestFindingReply(replies:ThreadReply[],previous:FindingComment):ThreadReply|null{
 const at=replies.findIndex(r=>r.id===previous.tutorReplyId);
 const eligible=at>=0?replies.slice(at):previous.tutorReplyId
  ?replies.filter(r=>Date.parse(r.createdTime??'')>Date.parse(previous.tutorReplyCreatedAt??''))
  :replies;
 return eligible.findLast(r=>!r.agent&&!r.deleted&&parseFindingReply(r.content)!==null)??null;
}
export function verifiedFindingReply(reply:ThreadReply,tutorEmails:ReadonlySet<string>){
 return reply.me===true||!!reply.authorEmail&&tutorEmails.has(reply.authorEmail.toLowerCase());
}

// ── Identity and comment text ─────────────────────────────────────
export function findingId(scope:string,index:number,f:Finding):string{return sha([scope,index,f.severity,f.target,f.issue,f.requestedChange]).slice(0,32);}
export const findingMarker=(id:string)=>`[MeaBeclick finding ${id}]`;
export function findingIdFromContent(content:unknown):string|null{return typeof content==='string'?/\[MeaBeclick finding ([a-f0-9]{32})\]\s*$/.exec(content)?.[1]??null:null;}
const SEVERITY:Record<string,string>={blocker:'חוסם',major:'מהותי',minor:'קל'};
const clip=(text:string,max:number)=>{const value=text.trim();return value.length>max?value.slice(0,max-1)+'…':value;};
export function findingCommentBody(f:Finding,anchor:FindingAnchor,id:string):string{
 return [`🤖 בודק: ${clip(f.issue,1800)}`,`תיקון מבוקש: ${clip(f.requestedChange,1800)}`,`מיקום: ${anchor.label} · חומרה: ${SEVERITY[f.severity]??f.severity}`,
  'השיבו בשרשור: "נכון" — הממצא תקף · "שגוי" — הבודק טעה · או כתבו תיקון חופשי.',findingMarker(id)].join('\n');
}

// ── Anchoring ──────────────────────────────────────────────────────
/** Every native slide carries the renderer footer "N · נושא i/M · צעד s/T · title" (bundle.ts). */
const FOOTER=/^\d{1,4} · נושא (\d{1,4})\/(\d{1,4}) · צעד (\d{1,4})\/\d{1,4} · /u;
function sceneSlides(snapshot:FeedbackSnapshot,scenes:number){
 const first=new Map<number,{slideNumber:number;pageId?:string}>();
 for(const t of [...snapshot.targets].filter(t=>t.kind==='slide'&&t.slideNumber).sort((a,b)=>a.slideNumber!-b.slideNumber!)){
  const m=FOOTER.exec(t.text.trim());if(!m||Number(m[2])!==scenes||Number(m[3])!==1)continue;
  const scene=Number(m[1]);if(!first.has(scene))first.set(scene,{slideNumber:t.slideNumber!,...(t.pageId?{pageId:t.pageId}:{})});
 }
 return first;
}
/** Map a reviewer target (scene id, task id, homework/game id) onto the live deck; otherwise file-level. */
export function resolveFindingAnchor(bundle:VisualLesson,snapshot:FeedbackSnapshot,target:string,homeworkSnapshot?:FeedbackSnapshot):FindingAnchor{
 const paragraph=homeworkSnapshot?.targets.findIndex(t=>t.id===target)??-1;
 if(homeworkSnapshot&&paragraph>=0)return{kind:'file',label:`שיעורי בית, פסקה ${paragraph+1}`,quote:clip(homeworkSnapshot.targets[paragraph].text,300)};
 const native=snapshot.targets.find(t=>t.id===target&&t.slideNumber);
 if(native)return{kind:'slide',label:`שקף ${native.slideNumber}`,slideNumber:native.slideNumber,
  pageId:snapshot.targets.find(t=>t.kind==='slide'&&t.slideNumber===native.slideNumber)?.pageId,pageCount:snapshot.pageCount,quote:clip(native.text,300)};
 const scenes=sceneSlides(snapshot,bundle.slides.length);
 const scene=(index:number,suffix:string):FindingAnchor=>{
  const hit=scenes.get(index+1),extra=suffix?` · ${suffix}`:'';
  if(!hit)return{kind:'file',label:`נושא ${index+1}${extra}`};
  return{kind:'slide',slideNumber:hit.slideNumber,...(hit.pageId?{pageId:hit.pageId}:{}),...(snapshot.pageCount?{pageCount:snapshot.pageCount}:{}),label:`שקף ${hit.slideNumber}${extra}`,quote:clip(bundle.slides[index].title,300)};
 };
 const slide=bundle.slides.findIndex(s=>s.id===target);if(slide>=0)return scene(slide,'');
 const task=bundle.tasks.findIndex(t=>t.id===target);
 if(task>=0){const at=bundle.slides.findIndex(s=>s.taskId===target);return at>=0?scene(at,`משימה ${task+1}`):{kind:'file',label:`משימה ${task+1}`};}
 const homework=bundle.homework.findIndex(t=>t.id===target);if(homework>=0)return{kind:'file',label:`שיעורי בית, שאלה ${homework+1}`};
 for(const [g,game] of bundle.games.entries()){
  if(game.id===target)return{kind:'file',label:`משחק ${g+1}`};
  const round=game.rounds.findIndex(r=>r.id===target);if(round>=0)return{kind:'file',label:`משחק ${g+1}, סבב ${round+1}`};
 }
 return{kind:'file',label:'כל המצגת'};
}
/** This is the same receipt shape that registers Slides with a staff audience. */
export function staffDeckReceipt(receipt:unknown,source:Pick<FindingSource,'fileId'|'parentId'>){
 const r=receipt as {version?:number;state?:string;notesLocation?:string;reviewFolderId?:string;slides?:{id?:string;mimeType?:string}}|null;
 return r?.version===1&&r.state==='draft'&&r.notesLocation==='slides'&&r.reviewFolderId===source.parentId&&r.slides?.id===source.fileId&&r.slides.mimeType===SLIDES;
}
export function isPrivateDeck(source:FindingSource){
 if(source.staffOnly!==true||source.kind!=='slides'||source.mimeType!==SLIDES)return false;
 if(source.bookingId===null)return true;
 const job=getNativeLessonJob(source.bookingId);
 return job?.state==='review'&&staffDeckReceipt(job.bundle,source);
}
export function assertPrivateDeck(source:FindingSource){if(!isPrivateDeck(source))throw Error('privacy');}

const NOT_A_FAMILY_SIGN_IN=`NOT EXISTS(SELECT 1 FROM accounts a WHERE lower(trim(a.email))=lower(trim(t.email)))
   AND NOT EXISTS(SELECT 1 FROM google_identities g WHERE lower(trim(g.email))=lower(trim(t.email)))`;
export function activeTutorEmails():string[]{
 return handle().prepare(`SELECT DISTINCT lower(trim(t.email)) AS email FROM teachers t
  WHERE t.active=1 AND trim(t.email)<>'' AND ${NOT_A_FAMILY_SIGN_IN} ORDER BY email`).all().map(row=>String(row.email));
}
export function assignedTutorEmails(bookingId:number|null):Set<string>{
 if(bookingId===null)return new Set();
 if(!handle().prepare("SELECT 1 FROM bookings_v2 WHERE id=? AND status='confirmed'").get(bookingId))throw Error('privacy');
 const rows=handle().prepare(`SELECT DISTINCT lower(trim(t.email)) AS email
  FROM bookings_v2 b JOIN enrollments e ON e.student_id=b.student_id
  JOIN teachers t ON t.id=e.teacher_id AND t.active=1
  WHERE b.id=? AND b.status='confirmed' AND trim(t.email)<>''
   AND ${NOT_A_FAMILY_SIGN_IN}`).all(bookingId);
 return new Set(rows.map(row=>String(row.email)));
}

// ── Which findings exist ──────────────────────────────────────────
function validFindings(value:unknown):Finding[]|null{
 if(!Array.isArray(value)||!value.length||value.length>80)return null;
 return value.every(f=>f&&['blocker','major','minor'].includes(f.severity)&&['target','issue','requestedChange'].every(k=>typeof f[k]==='string'&&f[k].trim()&&f[k].length<=2000))?value as Finding[]:null;
}
/** Findings of a published review-state native candidate, and of reviews of the published native files. */
export function findingScopes(sources:FindingSource[]):FindingScope[]{
 const decks=sources.filter(isPrivateDeck);
 const out:FindingScope[]=[];
 for(const deck of decks){
  if(deck.bookingId===null)continue;
  const job=getNativeLessonJob(deck.bookingId),v=(job?.snapshot as {validation?:NativeValidation}|undefined)?.validation,findings=validFindings(v?.findings);
  if(job?.state!=='review'||(job.bundle as {slides?:{id?:string}}|null)?.slides?.id!==deck.fileId||v?.contentHash!==deck.version||!findings)continue;
  out.push({scope:`job:${job.id}:${deck.version}`,bookingId:deck.bookingId,runId:null,deck,findings,evidence:{kind:'native-candidate',candidateVersion:deck.version,contentHash:v.contentHash,evidenceHash:v.evidenceHash,rulesHash:v.rulesHash}});
 }
 for(const source of sources){
  if(source.kind!=='slides'&&source.kind!=='homework')continue;
  const deck=decks.find(d=>d.bookingId===source.bookingId&&d.version===source.version);if(!deck)continue;
  const run=S.listFeedbackReviews(source.fileId)[0];if(!run||!['blocked','awaiting-review'].includes(run.state))continue;
  const applied=(run.result as {validation?:Record<string,unknown>}|null)?.validation,v=(applied??run.validation) as Record<string,unknown>|null;
  const findings=validFindings(v?.findings);if(!v||!applied&&run.state==='blocked'&&run.errorCode!=='feedback_validation'||v.kind==='requires-generator-change'||!findings)continue;
  out.push({scope:`run:${run.id}:${run.attempts}:${applied?'applied':'proposal'}`,bookingId:source.bookingId,runId:run.id,deck,findings,
   evidence:{kind:'native-feedback-review',candidateVersion:deck.version,fileId:source.fileId,runId:run.id,attempt:run.attempts,sourceRevision:run.sourceRevision,contentHash:run.contentHash,evidenceHash:v.evidenceHash??null,rulesHash:v.rulesHash??null}});
 }
 return out;
}

// ── Persistence ────────────────────────────────────────────────────
function row(r:Record<string,unknown>|undefined):FindingComment|null{
 return r?{findingId:String(r.finding_id),scope:String(r.scope),bookingId:r.booking_id==null?null:Number(r.booking_id),runId:r.run_id==null?null:Number(r.run_id),fileId:String(r.file_id),
  finding:JSON.parse(String(r.finding)),anchor:JSON.parse(String(r.anchor)),evidence:JSON.parse(String(r.evidence)),commentId:r.comment_id as string|null,state:r.state as FindingComment['state'],
  disposition:r.disposition as FindingDisposition,tutorReplyId:r.tutor_reply_id as string|null,tutorReplyCreatedAt:r.tutor_reply_created_at as string|null,tutorReply:r.tutor_reply as string|null,acknowledgedReplyId:r.acknowledged_reply_id as string|null,
  createdAt:String(r.created_at),postedAt:r.posted_at as string|null,dispositionAt:r.disposition_at as string|null,updatedAt:String(r.updated_at)}:null;
}
export function getFindingComment(id:string){return row(handle().prepare('SELECT * FROM review_finding_comments WHERE finding_id=?').get(id));}
export function findingForComment(fileId:string,commentId:string){return row(handle().prepare('SELECT * FROM review_finding_comments WHERE file_id=? AND comment_id=?').get(fileId,commentId));}
export function listFindingComments(filter:{fileId?:string;scope?:string}={}):FindingComment[]{
 return handle().prepare('SELECT * FROM review_finding_comments WHERE (? IS NULL OR file_id=?) AND (? IS NULL OR scope=?) ORDER BY created_at,finding_id')
  .all(filter.fileId??null,filter.fileId??null,filter.scope??null,filter.scope??null).map(r=>row(r)!);
}
/** Reserve before the Drive write; the first anchor and evidence are kept for the finding's life. */
export function reserveFindingComment(input:{findingId:string;scope:FindingScope;finding:Finding;anchor:FindingAnchor;feedbackFileId?:string}):FindingComment{
 if(!/^[a-f0-9]{32}$/.test(input.findingId))throw Error('feedback_schema');assertPrivateDeck(input.scope.deck);const now=stamp();
 handle().prepare(`INSERT INTO review_finding_comments(finding_id,scope,booking_id,run_id,file_id,finding,anchor,evidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(finding_id) DO NOTHING`)
  .run(input.findingId,input.scope.scope,input.scope.bookingId,input.scope.runId,input.scope.deck.fileId,JSON.stringify(input.finding),JSON.stringify(input.anchor),JSON.stringify({...input.scope.evidence,feedbackFileId:input.feedbackFileId??null}),now,now);
 return getFindingComment(input.findingId)!;
}
export function claimFindingWrite(id:string){
 return !!handle().prepare("UPDATE review_finding_comments SET write_pending=1,updated_at=? WHERE finding_id=? AND state='posting' AND write_pending=0").run(stamp(),id).changes;
}
export function releaseFindingWrite(id:string){
 handle().prepare("UPDATE review_finding_comments SET write_pending=0,updated_at=? WHERE finding_id=? AND state='posting'").run(stamp(),id);
}
export function markFindingPosted(id:string,commentId:string):FindingComment{
 if(typeof commentId!=='string'||!/^[-\w]+(?:\.[-\w]+)*$/.test(commentId)||commentId.length>200)throw Error('feedback_schema');const now=stamp();
 handle().prepare(`UPDATE review_finding_comments SET comment_id=?,write_pending=0,state='posted',posted_at=COALESCE(posted_at,?),updated_at=? WHERE finding_id=? AND (comment_id IS NULL OR comment_id=?)`).run(commentId,now,now,id,commentId);
 const saved=getFindingComment(id);if(saved?.commentId!==commentId)throw Error('conflict');return saved;
}
function recheckRow(r:Record<string,unknown>):FindingRecheck{
 return {runId:Number(r.id),scope:String(r.recheck_scope),state:r.recheck_state as FindingRecheck['state'],outcome:r.recheck_outcome as string|null,
  notifiedAt:r.recheck_notified_at as string|null,decisions:JSON.parse(String(r.recheck_decisions))};
}
export function listFindingRechecks(state?:FindingRecheck['state']):FindingRecheck[]{
 return handle().prepare('SELECT * FROM learning_feedback_runs WHERE recheck_state IS NOT NULL AND (? IS NULL OR recheck_state=?) ORDER BY id').all(state??null,state??null).map(recheckRow);
}
export function listFindingCounterexamples(filter:{scope?:string}={}):FindingCounterexample[]{
 return handle().prepare('SELECT * FROM review_finding_counterexamples WHERE (? IS NULL OR scope=?) ORDER BY id').all(filter.scope??null,filter.scope??null).map(r=>({id:Number(r.id),findingId:String(r.finding_id),scope:String(r.scope),
  finding:JSON.parse(String(r.finding)),evidence:JSON.parse(String(r.evidence)),tutorReplyId:String(r.tutor_reply_id),tutorReply:String(r.tutor_reply),createdAt:String(r.created_at)}));
}
const RUN_SCOPE=/^run:([1-9]\d*):([1-9]\d*):proposal$/;
/** A request is terminal only because of disputed findings when every serious finding is disputed. */
function recheckEligible(scope:string){
 const m=RUN_SCOPE.exec(scope);if(!m)return null;
 const run=S.getFeedbackReview(Number(m[1]));
 if(!run||run.attempts!==Number(m[2])||run.state!=='blocked'||run.errorCode!=='feedback_validation'||run.acceptedAt||run.result!=null||run.validation?.status!=='revise')return null;
 const findings=validFindings(run.validation.findings);if(!findings)return null;
 const serious=findings.map((f,i)=>({f,id:findingId(scope,i,f)})).filter(x=>x.f.severity!=='minor');if(!serious.length)return null;
 const disposed=new Map(listFindingComments({scope}).map(r=>[r.findingId,r.disposition]));
 return serious.every(x=>disposed.get(x.id)==='disputed')?run:null;
}
/** Persist the latest verified reply, keeping a tombstone for a deleted decision. */
export function recordFindingDisposition(id:string,reply:ThreadReply|null){
 if(reply&&(!/^[-\w.]{1,200}$/.test(reply.id)||reply.content.length>12000))throw Error('feedback_schema');
 return inTransaction(()=>{
  const current=getFindingComment(id);if(!current||current.state!=='posted')return;
  const kind=reply?parseFindingReply(reply.content)??'pending':'pending';
  const replyId=reply?.id??current.tutorReplyId,createdAt=reply?.createdTime??current.tutorReplyCreatedAt,text=reply?.content??null;
  if(current.disposition===kind&&current.tutorReplyId===replyId&&current.tutorReply===text)return;
  const now=stamp();
  handle().prepare('UPDATE review_finding_comments SET disposition=?,tutor_reply_id=?,tutor_reply_created_at=?,tutor_reply=?,acknowledged_reply_id=NULL,disposition_at=?,updated_at=? WHERE finding_id=?').run(kind,replyId,createdAt,text,now,now,id);
  if(kind==='disputed'){
   const evidence={...current.evidence,reviewedFileId:current.evidence.fileId,fileId:current.fileId,commentId:current.commentId,anchor:current.anchor};
   handle().prepare(`INSERT INTO review_finding_counterexamples(finding_id,scope,finding,evidence,tutor_reply_id,tutor_reply,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(finding_id,tutor_reply_id,tutor_reply) DO NOTHING`)
    .run(id,current.scope,JSON.stringify(current.finding),JSON.stringify(evidence),replyId,text,now);
  }
 },'immediate');
}
export function acknowledgeFindingReply(row:FindingComment){
 handle().prepare('UPDATE review_finding_comments SET acknowledged_reply_id=?,updated_at=? WHERE finding_id=? AND tutor_reply_id=? AND tutor_reply=?')
  .run(row.tutorReplyId,stamp(),row.findingId,row.tutorReplyId,row.tutorReply);
}
export const decisionKey=(r:FindingComment)=>sha([r.findingId,r.tutorReplyId,r.tutorReply,r.disposition,r.dispositionAt]);
export function disputedDecisions(scope:string){
 return Object.fromEntries(listFindingComments({scope}).filter(r=>r.disposition==='disputed').map(r=>[r.findingId,decisionKey(r)]));
}
/** Consume the unique lesson-candidate budget before making a reviewer call. */
export function claimFindingRecheck(scope:FindingScope,leaseMs=30*60_000):S.FeedbackRun|null{
 if(!Number.isFinite(leaseMs)||leaseMs<=0||leaseMs>2*60*60_000)throw Error('feedback_lease');
 return inTransaction(()=>{
  const run=recheckEligible(scope.scope),artifact=run&&S.getFeedbackArtifact(run.fileId);
  if(!run||!run.proposal||!artifact||artifact.sourceVersion!==run.sourceVersion||artifact.feedbackHash!==run.feedbackHash||artifact.state==='cancelled'||
   artifact.bookingId!==null&&!handle().prepare("SELECT 1 FROM bookings_v2 WHERE id=? AND status='confirmed'").get(artifact.bookingId))return null;
  const lineage=sha([scope.bookingId===null?['sample',scope.deck.fileId]:['booking',scope.bookingId],scope.deck.version]);
  const now=stamp(),previous=JSON.stringify({...S.feedbackReviewEvidence(run.id)[0],recheck:'tutor-disputed-findings'});
  const claimed=handle().prepare(`UPDATE learning_feedback_runs SET prior_reviews=json_insert(prior_reviews,'$[#]',json(?)),state='working',attempts=attempts+1,lease_until=?,validation=NULL,error_code=NULL,updated_at=?,
   recheck_lineage=?,recheck_scope=?,recheck_state='started',recheck_decisions=?
   WHERE id=? AND state='blocked' AND attempts=? AND recheck_state IS NULL AND NOT EXISTS(SELECT 1 FROM learning_feedback_runs WHERE recheck_lineage=?) RETURNING id`)
   .get(previous,new Date(Date.now()+leaseMs).toISOString(),now,lineage,scope.scope,JSON.stringify(disputedDecisions(scope.scope)),run.id,run.attempts,lineage);
  if(!claimed)return null;
  handle().prepare("UPDATE learning_feedback_artifacts SET state='working',updated_at=? WHERE file_id=?").run(now,run.fileId);
  return S.getFeedbackReview(run.id);
 },'immediate');
}
function finishFindingRecheck(runId:number,outcome:string){
 handle().prepare("UPDATE learning_feedback_runs SET recheck_state='completed',recheck_outcome=?,updated_at=? WHERE id=? AND recheck_state='started'").run(outcome,stamp(),runId);
}
export function completeFindingRecheck(run:S.FeedbackRun,validation:Record<string,unknown>){
 return inTransaction(()=>{
  const done=S.completeFeedbackReview({id:run.id,attempt:run.attempts,proposal:run.proposal!,validation});
  if(!done)throw Error('paused');
  finishFindingRecheck(run.id,String(validation.status));
 },'immediate');
}
export function failFindingRecheck(run:S.FeedbackRun,code:string){
 inTransaction(()=>{
  if(S.failFeedbackReview({id:run.id,attempt:run.attempts,code}))finishFindingRecheck(run.id,'failed');
 },'immediate');
}
export function recoverFindingRechecks(){
 inTransaction(()=>{
  const now=stamp();
  const expired=handle().prepare(`UPDATE learning_feedback_runs SET state='blocked',error_code='feedback_recheck_expired',lease_until=NULL,updated_at=?
   WHERE state='working' AND recheck_state='started' AND lease_until<=? RETURNING file_id`).all(now,now);
  const block=handle().prepare("UPDATE learning_feedback_artifacts SET state='blocked',updated_at=? WHERE file_id=? AND state='working'");
  for(const r of expired)block.run(now,r.file_id);
  handle().prepare(`UPDATE learning_feedback_runs SET recheck_state='completed',recheck_outcome='failed',updated_at=?
   WHERE recheck_state='started' AND state<>'working'`).run(now);
 },'immediate');
}
export function markFindingRecheckNotified(runId:number){
 handle().prepare("UPDATE learning_feedback_runs SET recheck_notified_at=COALESCE(recheck_notified_at,?) WHERE id=? AND recheck_state='completed'").run(stamp(),runId);
}

// ── Feedback view ──────────────────────────────────────────────────
function feedbackText(r:FindingComment){
 return r.disposition==='accepted'
  ?`ממצא הבודק אושר בידי המורה (${r.anchor.label}): ${r.finding.issue}\nתיקון מבוקש: ${r.finding.requestedChange}`
  :`תיקון של המורה לממצא הבודק (${r.anchor.label}): ${r.finding.issue}\nתגובת המורה: ${r.tutorReply??''}`;
}
export function findingFeedback(row:FindingComment,thread:S.FeedbackComment):S.FeedbackComment|null{
 if(thread.deleted||row.disposition!=='accepted'&&row.disposition!=='correction')return null;
 return {id:`finding.${row.findingId}`,findingDecision:decisionKey(row),content:feedbackText(row).slice(0,12000),location:row.anchor.label,
  ...(row.anchor.quote?{quotedText:row.anchor.quote}:{}),resolved:!!thread.resolved,deleted:false,replies:[]};
}
export function findingReplyKey(r:FindingComment){return `finding.${decisionKey(r).slice(0,24)}`;}
export function dispositionReplyText(r:FindingComment):string{
 if(r.disposition==='accepted')return '🤖 בודק: נרשם — הממצא סומן "נכון" ונוסף לבקשות התיקון של החומר בגיליון. לביצוע התיקון בחרו "מוכן לסוכן". השרשור ייסגר אחרי שהתיקון יוחל וייבדק.';
 if(r.disposition==='correction')return '🤖 בודק: נרשם — התגובה נשמרה כתיקון של המורה ונוספה לבקשות התיקון בגיליון. השרשור ייסגר אחרי שהתיקון יוחל וייבדק.';
 const spent=listFindingRechecks().some(g=>g.runId===r.runId);
 return '🤖 בודק: הממצא סומן "שגוי" ונשמר כדוגמה נגדית לבודק.'+(spent?' מכסת הבדיקה החוזרת של גרסת השיעור כבר נוצלה.':'');
}
export function recheckReplyText(outcome:string):string{
 if(outcome==='pass')return '🤖 בודק: הבדיקה החוזרת הסתיימה וההצעה עברה. פרטי האישור מופיעים בגיליון.';
 if(outcome==='revise'||outcome==='blocked')return '🤖 בודק: הבדיקה החוזרת הסתיימה והבודק עדיין מבקש תיקון. הממצאים העדכניים יופיעו כהערות חדשות.';
 if(outcome==='superseded')return '🤖 בודק: מאז הבדיקה החוזרת נפתחה בדיקה חדשה. המצב העדכני מופיע בגיליון.';
 return '🤖 בודק: הבדיקה החוזרת לא הושלמה. פרטי המצב מופיעים בגיליון.';
}
