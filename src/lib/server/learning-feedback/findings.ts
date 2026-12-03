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
export interface FindingSource {fileId:string;mimeType:string;kind:string;bookingId:number|null;version:string;bundle:VisualLesson}
export interface FindingScope {scope:string;bookingId:number|null;runId:number|null;deck:FindingSource;findings:Finding[];evidence:Record<string,unknown>}
export interface FindingComment {
 findingId:string;scope:string;bookingId:number|null;runId:number|null;fileId:string;finding:Finding;anchor:FindingAnchor;evidence:Record<string,unknown>;
 commentId:string|null;state:'posting'|'posted';disposition:FindingDisposition;tutorReplyId:string|null;tutorReply:string|null;acknowledgedReplyId:string|null;
 createdAt:string;postedAt:string|null;dispositionAt:string|null;updatedAt:string;
}
export interface FindingRecheck {runId:number;scope:string;state:'granted'|'started'|'completed';outcome:string|null;notifiedAt:string|null;createdAt:string;updatedAt:string}
export interface FindingCounterexample {id:number;findingId:string;scope:string;finding:Finding;evidence:Record<string,unknown>;tutorReplyId:string;tutorReply:string;createdAt:string}
interface ThreadReply {id:string;content:string;deleted?:boolean;agent?:boolean}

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
/** Drive returns replies oldest first. The agent's own replies carry its marker and never decide. */
export function latestTutorReply(comment:{replies?:ThreadReply[]}):ThreadReply|null{
 return [...(comment.replies??[])].reverse().find(r=>!r.agent&&!r.deleted&&typeof r.content==='string'&&parseFindingReply(r.content)!==null)??null;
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
export function resolveFindingAnchor(bundle:VisualLesson,snapshot:FeedbackSnapshot,target:string):FindingAnchor{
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
/** Only the tutor deck (private notes and keys) takes reviewer comments; homework Docs are later shared. */
export function assertPrivateDeck(source:Pick<FindingSource,'kind'|'mimeType'>){if(source.kind!=='slides'||source.mimeType!==SLIDES)throw Error('privacy');}

// ── Which findings exist ──────────────────────────────────────────
function validFindings(value:unknown):Finding[]|null{
 if(!Array.isArray(value)||!value.length||value.length>80)return null;
 return value.every(f=>f&&['blocker','major','minor'].includes(f.severity)&&['target','issue','requestedChange'].every(k=>typeof f[k]==='string'&&f[k].trim()&&f[k].length<=2000))?value as Finding[]:null;
}
/** Findings of a published review-state native candidate, and of reviews of the published native files. */
export function findingScopes(sources:FindingSource[]):FindingScope[]{
 const decks=sources.filter(s=>s.kind==='slides'&&s.mimeType===SLIDES);
 const out:FindingScope[]=[];
 for(const deck of decks){
  if(deck.bookingId===null)continue;
  const job=getNativeLessonJob(deck.bookingId),v=(job?.snapshot as {validation?:NativeValidation}|undefined)?.validation,findings=validFindings(v?.findings);
  if(job?.state!=='review'||(job.bundle as {slides?:{id?:string}}|null)?.slides?.id!==deck.fileId||v?.contentHash!==deck.version||!findings)continue;
  out.push({scope:`job:${job.id}:${deck.version}`,bookingId:deck.bookingId,runId:null,deck,findings,evidence:{kind:'native-candidate',contentHash:v.contentHash,evidenceHash:v.evidenceHash,rulesHash:v.rulesHash}});
 }
 for(const source of sources){
  if(source.kind!=='slides'&&source.kind!=='homework')continue;
  const deck=decks.find(d=>d.bookingId===source.bookingId&&d.version===source.version);if(!deck)continue;
  const run=S.listFeedbackReviews(source.fileId)[0];if(!run||!['blocked','awaiting-review'].includes(run.state))continue;
  const applied=(run.result as {validation?:Record<string,unknown>}|null)?.validation,v=(applied??run.validation) as Record<string,unknown>|null;
  const findings=validFindings(v?.findings);if(!v||v.kind==='requires-generator-change'||!findings)continue;
  out.push({scope:`run:${run.id}:${run.attempts}:${applied?'applied':'proposal'}`,bookingId:source.bookingId,runId:run.id,deck,findings,
   evidence:{kind:'native-feedback-review',fileId:source.fileId,runId:run.id,attempt:run.attempts,sourceRevision:run.sourceRevision,contentHash:run.contentHash,evidenceHash:v.evidenceHash??null,rulesHash:v.rulesHash??null}});
 }
 return out;
}

// ── Persistence ────────────────────────────────────────────────────
function row(r:Record<string,unknown>|undefined):FindingComment|null{
 return r?{findingId:String(r.finding_id),scope:String(r.scope),bookingId:r.booking_id==null?null:Number(r.booking_id),runId:r.run_id==null?null:Number(r.run_id),fileId:String(r.file_id),
  finding:JSON.parse(String(r.finding)),anchor:JSON.parse(String(r.anchor)),evidence:JSON.parse(String(r.evidence)),commentId:r.comment_id as string|null,state:r.state as FindingComment['state'],
  disposition:r.disposition as FindingDisposition,tutorReplyId:r.tutor_reply_id as string|null,tutorReply:r.tutor_reply as string|null,acknowledgedReplyId:r.acknowledged_reply_id as string|null,
  createdAt:String(r.created_at),postedAt:r.posted_at as string|null,dispositionAt:r.disposition_at as string|null,updatedAt:String(r.updated_at)}:null;
}
export function getFindingComment(id:string){return row(handle().prepare('SELECT * FROM review_finding_comments WHERE finding_id=?').get(id));}
export function findingForComment(fileId:string,commentId:string){return row(handle().prepare('SELECT * FROM review_finding_comments WHERE file_id=? AND comment_id=?').get(fileId,commentId));}
export function listFindingComments(filter:{fileId?:string;scope?:string}={}):FindingComment[]{
 return handle().prepare('SELECT * FROM review_finding_comments WHERE (? IS NULL OR file_id=?) AND (? IS NULL OR scope=?) ORDER BY created_at,finding_id')
  .all(filter.fileId??null,filter.fileId??null,filter.scope??null,filter.scope??null).map(r=>row(r)!);
}
/** Reserve before the Drive write; the first anchor and evidence are kept for the finding's life. */
export function reserveFindingComment(input:{findingId:string;scope:FindingScope;finding:Finding;anchor:FindingAnchor}):FindingComment{
 if(!/^[a-f0-9]{32}$/.test(input.findingId))throw Error('feedback_schema');assertPrivateDeck(input.scope.deck);const now=stamp();
 handle().prepare(`INSERT INTO review_finding_comments(finding_id,scope,booking_id,run_id,file_id,finding,anchor,evidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(finding_id) DO NOTHING`)
  .run(input.findingId,input.scope.scope,input.scope.bookingId,input.scope.runId,input.scope.deck.fileId,JSON.stringify(input.finding),JSON.stringify(input.anchor),JSON.stringify(input.scope.evidence),now,now);
 return getFindingComment(input.findingId)!;
}
export function markFindingPosted(id:string,commentId:string):FindingComment{
 if(typeof commentId!=='string'||!/^[-\w]+(?:\.[-\w]+)*$/.test(commentId)||commentId.length>200)throw Error('feedback_schema');const now=stamp();
 handle().prepare(`UPDATE review_finding_comments SET comment_id=?,state='posted',posted_at=COALESCE(posted_at,?),updated_at=? WHERE finding_id=? AND (comment_id IS NULL OR comment_id=?)`).run(commentId,now,now,id,commentId);
 const saved=getFindingComment(id);if(saved?.commentId!==commentId)throw Error('conflict');return saved;
}
function recheckRow(r:Record<string,unknown>|undefined):FindingRecheck|null{return r?{runId:Number(r.run_id),scope:String(r.scope),state:r.state as FindingRecheck['state'],outcome:r.outcome as string|null,notifiedAt:r.notified_at as string|null,createdAt:String(r.created_at),updatedAt:String(r.updated_at)}:null;}
export function listFindingRechecks(state?:FindingRecheck['state']):FindingRecheck[]{return handle().prepare('SELECT * FROM review_finding_rechecks WHERE (? IS NULL OR state=?) ORDER BY created_at,run_id').all(state??null,state??null).map(r=>recheckRow(r)!);}
export function findingRecheckForRun(runId:number){return recheckRow(handle().prepare('SELECT * FROM review_finding_rechecks WHERE run_id=?').get(runId));}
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
/** Persist the tutor's latest decision first; Google replies follow. A disputed finding is a counterexample. */
export function recordFindingDisposition(input:{findingId:string;replyId:string;reply:string}):{row:FindingComment;changed:boolean}|null{
 const kind=parseFindingReply(input.reply);if(!kind)return null;
 if(typeof input.replyId!=='string'||!/^[-\w.]{1,200}$/.test(input.replyId)||input.reply.length>12000)throw Error('feedback_schema');
 return inTransaction(()=>{
  const current=getFindingComment(input.findingId);if(!current||current.state!=='posted')return null;
  if(current.tutorReplyId===input.replyId)return{row:current,changed:false};
  const now=stamp();
  handle().prepare('UPDATE review_finding_comments SET disposition=?,tutor_reply_id=?,tutor_reply=?,disposition_at=?,updated_at=? WHERE finding_id=?').run(kind,input.replyId,input.reply,now,now,input.findingId);
  if(kind==='disputed'){
   const evidence={...current.evidence,fileId:current.fileId,commentId:current.commentId,anchor:current.anchor};
   handle().prepare(`INSERT INTO review_finding_counterexamples(finding_id,scope,finding,evidence,tutor_reply_id,tutor_reply,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(finding_id,tutor_reply_id) DO NOTHING`)
    .run(input.findingId,current.scope,JSON.stringify(current.finding),JSON.stringify(evidence),input.replyId,input.reply,now);
   const run=recheckEligible(current.scope);
   // run_id is UNIQUE: one review-only recheck per request, ever.
   if(run)handle().prepare(`INSERT INTO review_finding_rechecks(run_id,scope,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(run_id) DO NOTHING`).run(run.id,current.scope,now,now);
  }
  return{row:getFindingComment(input.findingId)!,changed:true};
 });
}
export function acknowledgeFindingReply(id:string,replyId:string){handle().prepare('UPDATE review_finding_comments SET acknowledged_reply_id=?,updated_at=? WHERE finding_id=? AND tutor_reply_id=?').run(replyId,stamp(),id,replyId);}
/** Consume the grant before any model call, then move the blocked request to a leased review-only attempt.
 * The stored proposal and its source snapshot are kept; no creator call, no attempt or repair reset. */
export function claimFindingRecheck(runId:number,leaseMs=30*60_000):S.FeedbackRun|null{
 if(!Number.isFinite(leaseMs)||leaseMs<=0||leaseMs>2*60*60_000)throw Error('feedback_lease');
 return inTransaction(()=>{
  const grant=findingRecheckForRun(runId);if(grant?.state!=='granted')return null;
  const run=recheckEligible(grant.scope),artifact=run&&S.getFeedbackArtifact(run.fileId);
  const now=stamp();
  if(!run||run.id!==runId||!run.proposal||!artifact||artifact.sourceVersion!==run.sourceVersion||artifact.feedbackHash!==run.feedbackHash||artifact.state==='cancelled'||
   artifact.bookingId!==null&&!handle().prepare("SELECT 1 FROM bookings_v2 WHERE id=? AND status='confirmed'").get(artifact.bookingId)){
   handle().prepare("UPDATE review_finding_rechecks SET state='completed',outcome='ineligible',updated_at=? WHERE run_id=? AND state='granted'").run(now,runId);return null;
  }
  handle().prepare("UPDATE review_finding_rechecks SET state='started',updated_at=? WHERE run_id=? AND state='granted'").run(now,runId);
  const previous=JSON.stringify({...S.feedbackReviewEvidence(run.id)[0],recheck:'tutor-disputed-findings'});
  const claimed=handle().prepare(`UPDATE learning_feedback_runs SET prior_reviews=json_insert(prior_reviews,'$[#]',json(?)),state='working',attempts=attempts+1,lease_until=?,error_code=NULL,updated_at=?
   WHERE id=? AND state='blocked' AND attempts=? AND accepted_at IS NULL RETURNING id`).get(previous,new Date(Date.now()+leaseMs).toISOString(),now,run.id,run.attempts);
  if(!claimed)throw Error('paused');
  handle().prepare("UPDATE learning_feedback_artifacts SET state='working',updated_at=? WHERE file_id=?").run(now,run.fileId);
  return S.getFeedbackReview(run.id);
 });
}
export function finishFindingRecheck(runId:number,outcome:string){
 if(!/^[a-z0-9:_-]{1,100}$/.test(outcome))throw Error('feedback_schema');
 handle().prepare("UPDATE review_finding_rechecks SET state='completed',outcome=?,updated_at=? WHERE run_id=? AND state='started'").run(outcome,stamp(),runId);
}
export function markFindingRecheckNotified(runId:number){handle().prepare("UPDATE review_finding_rechecks SET notified_at=COALESCE(notified_at,?),updated_at=? WHERE run_id=? AND state='completed'").run(stamp(),stamp(),runId);}

// ── Feedback view ──────────────────────────────────────────────────
function feedbackText(r:FindingComment){
 return r.disposition==='accepted'
  ?`ממצא הבודק אושר בידי המורה (${r.anchor.label}): ${r.finding.issue}\nתיקון מבוקש: ${r.finding.requestedChange}`
  :`תיקון של המורה לממצא הבודק (${r.anchor.label}): ${r.finding.issue}\nתגובת המורה: ${r.tutorReply??''}`;
}
/** Agent finding threads are never ingested as tutor feedback. Accepted findings and free-text corrections
 * re-enter the existing proposal flow as one stable comment per thread (same id, so replies and resolution work). */
export function feedbackView<C extends S.FeedbackComment>(fileId:string,raw:C[]):{feedback:S.FeedbackComment[];threads:Array<{comment:C;row:FindingComment}>}{
 const feedback:S.FeedbackComment[]=[],threads:Array<{comment:C;row:FindingComment}>=[];
 for(const comment of raw){
  const mapped=findingForComment(fileId,comment.id);
  if(!mapped){if(!findingIdFromContent(comment.content))feedback.push(comment);continue;}
  threads.push({comment,row:mapped});
  if(comment.deleted||mapped.disposition!=='accepted'&&mapped.disposition!=='correction')continue;
  feedback.push({id:comment.id,content:feedbackText(mapped).slice(0,12000),location:mapped.anchor.label,...(mapped.anchor.quote?{quotedText:mapped.anchor.quote}:{}),resolved:!!comment.resolved,deleted:false,replies:[]});
 }
 return{feedback,threads};
}
export function findingReplyKey(r:FindingComment){return `finding.${sha([r.findingId,r.tutorReplyId]).slice(0,24)}`;}
/** Hebrew in-thread acknowledgement of the recorded outcome. Never resolves the thread. */
export function dispositionReplyText(r:FindingComment):string{
 if(r.disposition==='accepted')return '🤖 בודק: נרשם — הממצא סומן "נכון" ונוסף לבקשות התיקון של המצגת בגיליון. לביצוע התיקון בחרו "מוכן לסוכן". השרשור ייסגר רק אחרי שהתיקון יוחל וייבדק.';
 if(r.disposition==='correction')return '🤖 בודק: נרשם — התגובה נשמרה כתיקון של המורה ונוספה לבקשות התיקון בגיליון. השרשור ייסגר רק אחרי שהתיקון יוחל וייבדק.';
 const grant=r.runId==null?null:findingRecheckForRun(r.runId);
 const recheck=grant?.scope===r.scope?' כל הממצאים המהותיים סומנו "שגוי", ולכן תתבצע בדיקה חוזרת אחת בלבד של אותה הצעה — בלי יצירה מחדש.':grant?' בדיקה חוזרת כבר נוצלה עבור הבקשה הזו, ולא תתבצע בדיקה נוספת.':'';
 return `🤖 בודק: נרשם — הממצא סומן "שגוי" ונשמר כדוגמה נגדית לבודק.${recheck}`;
}
export function recheckReplyText(outcome:string):string{
 return outcome==='pass'
  ?'🤖 בודק: הבדיקה החוזרת (היחידה) הסתיימה — ההצעה עברה וממתינה לאישור בגיליון. השרשור נסגר.'
  :'🤖 בודק: הבדיקה החוזרת (היחידה) הסתיימה, והבודק עדיין מבקש תיקון. הממצאים העדכניים פורסמו כהערות חדשות; לא תתבצע בדיקה חוזרת נוספת.';
}
