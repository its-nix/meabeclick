import { observeOperation } from '../telemetry.ts';
import {googleApprovalSheet} from '../native-learning/approval-google.ts';
import {homeworkDeliveryStarted} from '../native-learning/homework-share.ts';
import {decodeWorkspaceRows,type WorkspaceCell} from '../../learning/workspace.ts';
import {nativeStudentFolder} from '../native-learning/homework-placement.ts';
import {getStudentById} from '../entities.ts';
/** Google is the review surface; SQLite leases and immutable proposals make retries safe. */
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {mkdtemp,rm,readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeWorkspace,type NativeWorkspace} from '../learning-archive.ts';
import {learningService} from '../learning-google.ts';
import {centralDriveApi,centralFileUrl,type CentralAccess} from '../central-drive/api.ts';
import {listNativeLessonJobs,getNativeLessonJob} from '../native-learning/jobs.ts';
import {nativeActivitySource} from '../native-learning/activities.ts';
import {reviewNativeCandidate,type NativeValidation,type ReviewImage} from '../native-learning/validation.ts';
import type {VisualLesson} from '../../learning/deck/model.ts';
import * as S from './store.ts';
import {hasReplayReceipt,replayApprovalToken,replayEnabled,replayProposal,replayState,replayText} from './replay.ts';
import {checkedPolicyScope,type PolicyScope} from './rules.ts';
import {markLearningFeedbackWorkerCycle} from '../runtime-health.ts';
import * as G from './google.ts';
import {ruleBoard,topicQuality} from './control.ts';
import * as D from './guidelines.ts';
import {proposeFeedbackFix,checkedFeedbackProposal} from './proposal.ts';
import * as F from './findings.ts';
import * as FG from './findings-google.ts';

export interface FeedbackSource {fileId:string;title:string;mimeType:string;kind:S.FeedbackArtifact['kind'];parentId:string;bookingId:number|null;version:string;model:string;bundle:VisualLesson;staffOnly?:boolean}
interface Services {
 enabled:()=>boolean;assertCurrent:()=>void;sources:()=>Promise<FeedbackSource[]>;
 comments:(source:FeedbackSource)=>Promise<S.FeedbackComment[]>;read:(source:FeedbackSource)=>Promise<G.FeedbackSnapshot>;
 sheet:(artifacts:G.FeedbackArtifactRow[],items:G.FeedbackItemRow[])=>Promise<{commands:G.FeedbackSheetCommand[]}>;
 control?:(rules:G.RuleSheetRow[],quality:G.QualitySheetRow[])=>Promise<{commands:G.FeedbackSheetCommand[]}>;
 guide?:()=>Promise<unknown>;
 ack:(command:G.FeedbackSheetCommand)=>Promise<void>;assertPolicyApproval?:(command:G.FeedbackSheetCommand)=>Promise<void>;
 propose:typeof proposeFeedbackFix;review:typeof reviewNativeCandidate;replay?:typeof replayProposal;
 evidence:(source:FeedbackSource,snapshot:G.FeedbackSnapshot,directory:string,targetIds?:string[])=>Promise<ReviewImage[]>;
 assertEditable?:(source:FeedbackSource)=>Promise<void>;
 apply:(snapshot:G.FeedbackSnapshot,patches:G.FeedbackPatch[],beforeWrite?:()=>void,restoreFrom?:G.FeedbackSnapshot)=>Promise<G.FeedbackSnapshot>;
 reply:(source:FeedbackSource,comment:S.FeedbackComment,run:S.FeedbackRun,text:string,resolve:boolean,phase:string)=>Promise<unknown>;
 /** Reviewer findings as comments on the tutor-private deck. Absent: findings stay in the Sheet only. */
 findingComments?:{read:(deck:FeedbackSource,commentIds:string[])=>Promise<{threads:S.FeedbackComment[];tutorEmails:ReadonlySet<string>}>;list:(deck:FeedbackSource)=>Promise<FG.AgentFindingComment[]>;create:(deck:FeedbackSource,content:string,anchor:F.FindingAnchor)=>Promise<string>};
 findingReply?:(deck:FeedbackSource,commentId:string,key:string,text:string,resolve:boolean,beforeSend?:()=>Promise<boolean>)=>Promise<unknown>;
}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const safeCode=(e:unknown)=>{const c=(e as {kind?:unknown;code?:unknown;message?:unknown})?.kind??(e as {code?:unknown})?.code??(e as Error)?.message;return typeof c==='string'&&/^(?:engine-[a-z-]+|native_review_[a-z_]+|native_feedback_policy_limit|feedback_[a-z_]+|paused|conflict|privacy|ownership|permissions|authorization|quota|api_setup|source_limit|google_response|disabled|disconnected)$/.test(c)?c:'feedback_failed';};
/** Context that is only ever quoted: no file data is patched. */
const quoteOnly=(kind:S.FeedbackArtifact['kind'])=>kind==='sheet'||kind==='guide';
const modelName=()=>process.env.NATIVE_LESSON_MODEL??'gpt-5.6-terra';
const baseApprovalToken=(run:S.FeedbackRun)=>run.id+'.'+run.attempts;
const hasReplayablePolicy=(proposal:S.FeedbackProposal|undefined|null)=>Boolean(proposal?.policySuggestion&&checkedPolicyScope(proposal));
const approvalToken=(run:S.FeedbackRun)=>run.state==='stale'?'':baseApprovalToken(run)+(hasReplayablePolicy(run.proposal)?replayApprovalToken(replayState(run)):'');
function latest(fileId:string){return S.listFeedbackReviews(fileId)[0]??null;}
const humanError=(code:string)=>code==='feedback_policy_owner'?'רק בעל הגיליון יכול לאשר כללים. יש להסיר הרשאות עריכה מחשבונות אחרים.':code==='feedback_policy_replay_required'?'כדי לאשר את הכלל נדרשת בדיקה חוזרת עדכנית.':code==='native_feedback_policy_limit'?'הכלל לא אושר כי ההנחיות המצטברות חורגות ממגבלת 32,000 בתים או 100 כללים. בטלו כלל קיים ונסו שוב.':code==='feedback_assigned_material'?'החומר אושר או הוקצה לתלמיד. לתיקון חומר שנמסר יש להשתמש בגרסה חדשה. אם השיתוף עדיין ממתין לבדיקה, החזירו את החומר וההקצאה לטיוטה ובקשו בדיקה מחדש.':code==='api_setup'?'יש להפעיל את ממשקי Google הנדרשים.':code==='feedback_stale_approval'?'האישור התייחס לבדיקה קודמת. יש לעיין בהצעה המעודכנת ולבחור אישור מחדש.':code==='feedback_conflict'?'הקובץ השתנה במהלך הבדיקה. יש להגיש את הגרסה המעודכנת לבדיקה.':code==='engine-quota'?'מכסת המנוע נוצלה. הבקשה נשמרה לניסיון נוסף.':code==='feedback_validation'?'הבודק ביקש תיקונים נוספים; השינוי טרם אושר.':'הטיפול לא הושלם. הבקשה נשמרה לבדיקה נוספת.';
const restoredMessage='הנוסח שנבדק שוחזר והאישור הקודם אינו תקף. בחרו מוכן לסוכן לבדיקה חדשה.';
const reviewMessage=(code:string)=>code==='feedback_restored'?restoredMessage:
 code==='feedback_policy_replay_disabled'?'הכלל ממתין: בדיקה חוזרת כבויה בשרת, ולכן לא ניתן להפעיל כללים חדשים.':
 code==='feedback_policy_replay_regression'?'הכלל לא אושר: בבדיקה החוזרת שיעורים שעברו בדיקה נכשלו איתו. יש לנסח את הכלל מחדש.':
 code==='feedback_restore_failed'?'התיקון לא אומת ולא ניתן היה לשחזר את הנוסח הקודם. יש לבדוק את הקובץ ידנית.':
 code==='feedback_attempts_exhausted'?'הבדיקה נקטעה שוב ושוב ונעצרה. לבדיקה חוזרת בחרו מוכן לסוכן.':
 code==='feedback_apply_attempts_exhausted'?'יישום התיקון הופסק לאחר שלושה ניסיונות. בחרו מוכן לסוכן לבדיקה חדשה.':
 code==='feedback_changed'?'המשוב הפתוח השתנה מאז הבדיקה. יש לבדוק את המשוב המעודכן.':
 code==='feedback_apply_pending'?'יישום התיקון עדיין בטיפול. בחרו מוכן לסוכן לאחר סיום הטיפול.':
 code==='feedback_apply_paused_too_long'?'יישום התיקון מושהה יותר מיממה. בדקו את הקובץ והחיבור לפני ניסיון נוסף.':
 code==='feedback_source_unavailable'?'קובץ המקור אינו זמין. בדקו שהוא במרחב הבדיקה לפני ניסיון נוסף.':
 code==='paused'||code==='disabled'?'בדיקת התיקון מושהית ותתחדש כשהקובץ והחיבור יהיו זמינים.':humanError(code);
function runMessage(run:S.FeedbackRun){
 const result=run.result as {restoreReason?:string;restored?:{failed?:string}}|null;
 if(result?.restored?.failed==='feedback_assigned_material')return 'השחזור נעצר כי החומר נמסר. יש לבדוק את הקובץ ידנית.';
 const cause=result?.restoreReason;
 return run.errorCode==='feedback_restored'&&cause?`${restoredMessage} ${reviewMessage(cause)}`:run.errorCode?reviewMessage(run.errorCode):'';
}
function verificationText(run:S.FeedbackRun|null){if(!run)return '';const final=run.result as any,validation=final?.validation??run.validation,outcome=final?.finalOutcome??validation?.status;return[(outcome==='pass'?'עבר בדיקה עצמאית':outcome==='blocked'||outcome==='revise'?'נדרשים תיקונים':'טרם אומת'),...(run.errorCode?[reviewMessage(run.errorCode)]:[]),...(validation?.findings??[]).map((f:any)=>[f.issue,f.requestedChange].filter(Boolean).join(' — '))].join('\n');}
const commentSignature=(c:S.FeedbackComment)=>hash([c.content,c.findingDecision??'',c.quotedText??'',c.location??'',c.author??'',(c.replies??[]).filter(r=>!r.agent).map(r=>({id:r.id,content:r.content,author:r.author??'',deleted:!!r.deleted})).sort((a,b)=>a.id.localeCompare(b.id))]);
function policyText({level,scopeKey,target,artifactType}:PolicyScope){
 return `רמה ${level} · תחולה ${scopeKey??'כללי'} · יעד ${target} · סוג חומר ${artifactType}`;
}
function proposalPolicyText(proposal:S.FeedbackProposal|undefined|null){
 const scope=proposal?.policySuggestion&&checkedPolicyScope(proposal);
 return scope?`${proposal.policySuggestion} · ${policyText(scope)}`:'';
}
function rows(sources:FeedbackSource[],errors:Map<string,string>=new Map()){
 const policies=S.listFeedbackPolicies(),adopted=new Set(policies.map(policy=>policy.runId));
 const artifacts:G.FeedbackArtifactRow[]=sources.map(source=>{
  const artifact=S.getFeedbackArtifact(source.fileId)!,run=latest(source.fileId),error=errors.get(source.fileId);
  const replay=run&&hasReplayablePolicy(run.proposal)?replayState(run):undefined;
  const suffix=replay?replayApprovalToken(replay):'';
  const token=run?approvalToken(run):'';
  const unadopted=run&&!adopted.has(run.id);
  const retryReplay=Boolean(unadopted&&['awaiting-review','accepted'].includes(run.state)&&replay?.retryable);
  const policyPending=unadopted&&run.state==='accepted'&&replay;
  const policyNote=policyPending&&replay.status==='off'?reviewMessage('feedback_policy_replay_disabled'):
   policyPending&&suffix.startsWith('.r')?`לאישור הכלל, יש להוסיף מחשבון הבעלים הערה חדשה בגיליון: accept-policy ${token} ואז לבחור אישור כלל להמשך.`:'';
  return{fileId:source.fileId,title:source.title,url:centralFileUrl({id:D.feedbackDriveId(source.fileId),name:source.title,mimeType:source.mimeType}),
   kind:source.kind,sourceVersion:source.version,state:error&&error!=='feedback_stale_approval'&&!error.startsWith('feedback_policy_')?'blocked':artifact.state,
   summary:[error&&run?.errorCode!=='feedback_restored'?reviewMessage(error):run?runMessage(run):'',run?.proposal?.summary??'',
    proposalPolicyText(run?.proposal),run&&replay?replayText(run,replay,{retryReplay}):'',
    error==='feedback_policy_replay_disabled'?'':policyNote].filter(Boolean).join(' · '),
   runId:token,retryReplay,updatedAt:artifact.updatedAt};
 });
 for(const policy of policies){const run=S.getFeedbackReview(policy.runId),source=run&&(sources.find(s=>s.fileId===run.fileId)??S.getFeedbackArtifact(run.fileId));if(run&&source)artifacts.push({fileId:'policy:'+run.id,title:'כלל לשיעורים עתידיים · '+source.title,url:centralFileUrl({id:D.feedbackDriveId(source.fileId),name:source.title,mimeType:source.mimeType}),kind:'policy',sourceVersion:run.sourceVersion,state:policy.revokedAt?'revoked':'accepted',summary:`${policy.guidance} · ${policyText(policy)}`,runId:baseApprovalToken(run),updatedAt:run.updatedAt});}
 const items=sources.flatMap(source=>{const run=latest(source.fileId);return S.listFeedbackComments(source.fileId).filter(c=>!c.deleted).map(c=>({id:source.fileId+':'+c.id,fileId:source.fileId,location:c.quotedText??c.location??'כל הקובץ',content:c.content,state:c.resolved?'resolved':run?.state??'collecting',proposal:run?.proposal?[run.proposal.summary,...run.proposal.patches.map(p=>`${p.targetId}: ${p.oldText} → ${p.newText}`),...(run.proposal.policySuggestion?[`הצעה נפרדת להנחיה עתידית: ${proposalPolicyText(run.proposal)}`]:[])].join('\n'):'',verification:verificationText(run)}));});
 return{artifacts,items};
}
/** Only the registered, unpublished draft can receive an in-place correction. */
export function assertEditableBookingMaterial(grids:Record<string,WorkspaceCell[][]>,jobId:number,kind:'slides'|'homework',fileId:string){
 const materialId=`native-${jobId}-${kind}`;
 const materials=decodeWorkspaceRows(grids,'Materials').rows.filter(row=>row.material_id===materialId);
 const material=materials[0];
 if(materials.length!==1||!['review','draft'].includes(String(material.review_status))||
    material.publication_status!=='draft'||material.release_id||
    centralFileUrl({id:fileId,name:'',mimeType:kind==='homework'?G.FEEDBACK_DOC:G.FEEDBACK_SLIDES})!==material.url)throw Error('feedback_assigned_material');
 const assigned=decodeWorkspaceRows(grids,'Assignments').rows.filter(row=>row.material_id===materialId);
 if(assigned.some(row=>row.status!=='draft')||(kind==='homework'&&assigned.length!==1))throw Error('feedback_assigned_material');
}
export async function assertFeedbackPolicyApproval(api:G.FeedbackGoogleApi,indexId:string,parentId:string,ownerEmail:string,command:G.FeedbackSheetCommand){
 const expected='accept-policy '+command.reviewToken;
 const comments=await G.listPolicyApprovalComments(api,indexId,expected);
 // The cell has no author. Require a matching Drive comment from the connected, verified owner.
 const file=await G.verifyFeedbackFile(api,indexId,parentId,ownerEmail,{ownerOnlyWrites:true});
 if(file.mimeType!==G.FEEDBACK_SHEET||!comments.some(comment=>
  comment.author?.me===true&&comment.deleted!==true&&comment.resolved!==true&&comment.content.trim()===expected))throw Error('feedback_stale_approval');
}
export function feedbackWorkflow(services:Services){
 let active:Promise<void>|null=null;let cursor=0;
 let lastCycle:{finishedAt:string;status:'ok'|'partial'|'failed';errors:Record<string,number>;ruleActivationBlockedReason?:'feedback_policy_replay_disabled'}|null=null;
 const stamp=()=>new Date().toISOString();
 const enabled=()=>{services.assertCurrent();if(!services.enabled())throw Error('disabled');};
 function fence(run:S.FeedbackRun,state:'working'|'applying',allowChangedFeedback=false){
  enabled();const current=S.getFeedbackReview(run.id),artifact=S.getFeedbackArtifact(run.fileId);
  if(!current||current.state!==state||current.attempts!==run.attempts||!current.leaseUntil||Date.parse(current.leaseUntil)<=Date.now()||!artifact||artifact.sourceVersion!==run.sourceVersion||artifact.state==='cancelled')throw Error('paused');
  if(!allowChangedFeedback&&artifact.feedbackHash!==run.feedbackHash)throw Error('feedback_changed');
 }
 function relatedDeck(source:FeedbackSource,sources:FeedbackSource[]){
  if(quoteOnly(source.kind))return;
  return sources.find(deck=>F.isPrivateDeck(deck)&&deck.bookingId===source.bookingId&&deck.version===source.version);
 }
 async function readDecisions(deck:FeedbackSource,ack=false,findingId?:string){
  if(!services.findingComments)return [];
  enabled();F.assertPrivateDeck(deck);
  const mappings=F.listFindingComments({fileId:deck.fileId}).filter(r=>r.commentId&&r.evidence.candidateVersion===deck.version&&(!findingId||r.findingId===findingId));
  if(!mappings.length)return [];
  const {threads,tutorEmails}=await services.findingComments.read(deck,mappings.map(r=>r.commentId!)),byId=new Map(threads.map(c=>[c.id,c]));
  enabled();
  const current=mappings.map(row=>{
   const thread=byId.get(row.commentId!);
   const reply=thread&&!thread.deleted?F.latestFindingReply(thread.replies??[],F.getFindingComment(row.findingId)!):null;
   const verified=reply&&F.verifiedFindingReply(reply,tutorEmails);
   F.recordFindingDisposition(row.findingId,verified?reply:null);
   return{row:F.getFindingComment(row.findingId)!,thread,unknown:verified?null:reply};
  });
  if(ack&&services.findingReply)for(const {row,thread,unknown} of current){
   if(!thread||thread.deleted)continue;
   if(unknown){
    const key=`identity.${hash([row.findingId,unknown.id]).slice(0,24)}`;
    if(!thread.replies?.some(r=>r.agent&&r.content.startsWith(`[MeaBeclick agent ${key}]`))){
     await services.findingReply(deck,thread.id,key,'🤖 בודק: זהות כותב התגובה לא אומתה ב-Drive. הממצא ממתין לתגובה מחשבון הבעלים המחובר.',false);
    }
   }else if(row.disposition!=='pending'&&row.acknowledgedReplyId!==row.tutorReplyId){
    await services.findingReply(deck,thread.id,F.findingReplyKey(row),F.dispositionReplyText(row),false);
    F.acknowledgeFindingReply(row);
   }
  }
  return current;
 }
 function ordinaryComments(source:FeedbackSource,raw:S.FeedbackComment[]){
  const mapped=new Set(F.listFindingComments({fileId:source.fileId}).map(r=>r.commentId));
  return raw.filter(c=>!mapped.has(c.id)&&!F.findingIdFromContent(c.content));
 }
 async function refresh(source:FeedbackSource,sources:FeedbackSource[],ack=false){
  enabled();const feedback=ordinaryComments(source,await services.comments(source));
  const deck=relatedDeck(source,sources);
  if(deck){
   for(const {row,thread} of await readDecisions(deck,ack)){
    if(!thread||row.evidence.feedbackFileId!==source.fileId)continue;
    const item=F.findingFeedback(row,thread);if(item)feedback.push(item);
   }
  }
  enabled();S.ingestFeedbackComments(source.fileId,feedback);
 }
 async function notify(source:FeedbackSource,run:S.FeedbackRun,text:string,sources:FeedbackSource[],resolve=false,customPhase?:string){
  const phase=customPhase??(resolve?'accepted-':'proposal-')+run.attempts,delivery=S.claimFeedbackNotification(run.id,phase);if(!delivery)return;
  const live=new Map(ordinaryComments(source,await services.comments(source)).map(c=>[c.id,c]));
  const accepted=run.result as {revision?:string;contentHash?:string;validation?:{status?:string}}|null;
  const currentVersion=async()=>{
   if(!resolve||!accepted?.revision)return true;
   const now=await services.read(source);
   return now.revision===accepted.revision&&now.contentHash===accepted.contentHash;
  };
  const isApplied=()=>resolve&&phase.startsWith('accepted-')&&run.state==='accepted'&&!!run.acceptedAt&&accepted?.validation?.status==='pass'&&!!accepted.revision&&latest(source.fileId)?.id===run.id;
  const matchesVersion=await currentVersion();
  text=text.slice(0,5400);
  const deck=relatedDeck(source,sources);
  for(const original of run.comments.filter(c=>!c.deleted&&!c.resolved)){
   enabled();
   if(original.findingDecision){
    if(!deck||!services.findingReply||!isApplied())continue;
    const findingId=original.id.slice('finding.'.length);
    const decision=F.getFindingComment(findingId);
    if(!matchesVersion||!decision?.commentId||decision.fileId!==deck.fileId||decision.evidence.feedbackFileId!==source.fileId)continue;
    await services.findingReply(deck,decision.commentId,`finding-applied.${run.id}.${run.attempts}`,text,true,async()=>{
     if(!await currentVersion())return false;
     const [live]=await readDecisions(deck,false,findingId);
     const confirmed=live?.thread&&F.findingFeedback(live.row,live.thread);
     return !!confirmed&&!confirmed.resolved&&commentSignature(confirmed)===commentSignature(original)&&isApplied();
    });
    continue;
   }
   const comment=live.get(original.id);if(!comment||comment.deleted)continue;
   const unchanged=commentSignature(comment)===commentSignature(original)&&matchesVersion&&latest(source.fileId)?.id===run.id;
   await services.reply(source,comment,run,unchanged?text:text+' נוספו הערות מאז הבדיקה; השרשור נשאר פתוח לבדיקה נוספת.',resolve&&!comment.resolved&&unchanged,phase);
  }
  const recheck=F.listFindingRechecks('completed').find(g=>g.runId===run.id&&g.outcome==='pass');
  if(deck&&recheck&&services.findingReply&&matchesVersion&&isApplied()){
   for(const [findingId,key] of Object.entries(recheck.decisions)){
    const row=F.getFindingComment(findingId);
    if(!row?.commentId||row.fileId!==deck.fileId)continue;
    await services.findingReply(deck,row.commentId,`recheck-applied.${run.id}`,text,true,async()=>{
     if(!await currentVersion())return false;
     const [live]=await readDecisions(deck,false,findingId);
     return !!live?.thread&&!live.thread.deleted&&!live.thread.resolved&&live.row.disposition==='disputed'&&F.decisionKey(live.row)===key&&isApplied();
    });
   }
  }
  S.finishFeedbackNotification(run.id,phase,delivery.attempt);
 }
 async function validate(source:FeedbackSource,snapshot:G.FeedbackSnapshot,proposal:S.FeedbackProposal,comments:S.FeedbackComment[],stage:string,unverifiedHomework:ReturnType<typeof S.pendingHomeworkReviews>=[],extra:Record<string,unknown>&{instruction?:string}={}){
  const dir=await mkdtemp(join(tmpdir(),'mea-feedback-review-'));
  try{
   const images=await services.evidence(source,snapshot,dir,proposal.patches.map(p=>p.targetId));enabled();
   const instruction=unverifiedHomework.length
    ?[extra.instruction,'Verify the entire resulting homework document, including the previous unresolved edits and current human feedback. Require revision if any earlier concern remains unaddressed.'].filter(Boolean).join(' ')
    :extra.instruction;
   return await services.review({bundle:source.bundle,model:source.model,images,feedback:comments,context:{stage,...extra,...(unverifiedHomework.length?{unverifiedHomework}:{}),...(instruction?{instruction}:{}),nativeSnapshot:snapshot,proposedPatches:proposal.patches,policySuggestion:proposal.policySuggestion??null,policyMetadata:proposal.policySuggestion?checkedPolicyScope(proposal):null,scope:quoteOnly(source.kind)?'future-guidance-only; comment-quotes-not-current-sheet-values; image-is-feedback-context-not-sheet-layout; no-sheet-data-edits':'wording-only-no-quantity-or-diagram-changes'}});
  }finally{await rm(dir,{recursive:true,force:true});}
 }
 const MAX_APPLY_ATTEMPTS=3;
 const retryableApplyErrors=new Set(['engine-quota','engine-auth','engine-timeout','engine-missing','engine-home-guidance','quota','google_response','feedback_failed','disconnected']);
 const isPaused=(code:string)=>code==='paused'||code==='disabled';
 const canWaitForApply=(run:S.FeedbackRun,code:string,budget:number)=>isPaused(code)?
  Date.now()-Date.parse(run.acceptedAt??'')<24*60*60_000:run.applyAttempts<budget&&retryableApplyErrors.has(code);
 type ApplyProof={stage:'preparing-native-feedback'|'writing-native-feedback'|'applied-native-feedback'|'restoring-native-feedback';revision:string;contentHash:string;finalOutcome:string;validation:Awaited<ReturnType<typeof validate>>|null;restoreReason?:string};
 function checkpointApply(run:S.FeedbackRun,proof:ApplyProof){
  fence(run,'applying',true);
  if(!S.recordFeedbackEvidence({id:run.id,attempt:run.attempts,result:proof}))throw Error('paused');
  return proof;
 }
 // Preparing can write once. Writing reconciles readback. Applied verifies or restores. A final inverse failure requires manual review.
 async function apply(source:FeedbackSource,run:S.FeedbackRun,sources:FeedbackSource[],recordError:(code:string)=>void,command?:G.FeedbackSheetCommand){
  let current:S.FeedbackRun|null=run;
  let proof:ApplyProof|null=null;
  let original:G.FeedbackSnapshot|null=null;
  let unchanged=false;
  try{
   let preflightError:unknown;
   if(run.state!=='applying'){
    try{
     await refresh(source,sources);
     if(run.proposal?.patches.length)await services.assertEditable?.(source);
    }catch(error){
     if(!retryableApplyErrors.has(safeCode(error)))throw error;
     preflightError=error;
    }
   }
   current=S.beginFeedbackApply({id:run.id,sourceRevision:run.sourceRevision,contentHash:run.contentHash,leaseMs:30*60_000});
   if(!current){if(command&&run.state==='accepted')await services.ack(command);return;}
   const applying=current;
   if(command)await services.ack(command);
   if(preflightError)throw preflightError;
   fence(current,'applying',true);const proposal=current.proposal!,snapshot=proposal.sourceSnapshot as G.FeedbackSnapshot;
   if(!snapshot||snapshot.fileId!==source.fileId||snapshot.revision!==current.sourceRevision||snapshot.contentHash!==current.contentHash)throw Error('feedback_conflict');
   const {sourceSnapshot:_snapshot,reviewBundle:_bundle,...proposalFields}=proposal;
   checkedFeedbackProposal(proposalFields,snapshot);
   const pending=current.result as ApplyProof|null;
   let after:G.FeedbackSnapshot;
   if(proposal.patches.length){
    original=snapshot;
    proof=pending;
    if(pending?.stage==='restoring-native-feedback')throw Error(pending.restoreReason??'feedback_validation');
    const observed=await services.read(source);
    const state=G.feedbackPatchState(snapshot,observed,proposal.patches);
    // Only legacy claims can lack a journal once they reached a write.
    const mayHaveWritten=pending?pending.stage!=='preparing-native-feedback':run.state==='applying'||run.state==='blocked'&&run.applyAttempts===0;
    if(state==='applied'&&mayHaveWritten){
     if(pending?.stage==='applied-native-feedback'&&(pending.revision!==observed.revision||pending.contentHash!==observed.contentHash))throw Error('feedback_conflict');
     after=observed;
    }else{
     if(state!=='original'||pending?.stage==='applied-native-feedback'){
      unchanged=pending?.stage==='preparing-native-feedback';
      throw Error('feedback_conflict');
     }
     unchanged=true;
     await refresh(source,sources);fence(applying,'applying');
     if(applying.applyAttempts>MAX_APPLY_ATTEMPTS)throw Error('feedback_apply_attempts_exhausted');
     if(run.state==='applying')await services.assertEditable?.(source);
     let writeStarted=false;
     try{
      after=await services.apply(snapshot,proposal.patches,()=>{
       fence(applying,'applying');
       proof=checkpointApply(applying,{stage:'writing-native-feedback',revision:snapshot.revision,contentHash:snapshot.contentHash,finalOutcome:'unverified',validation:null});
       writeStarted=true;unchanged=false;
      });
      unchanged=false;
     }
     catch(error){
      if(!writeStarted){
       if(safeCode(error)==='conflict')throw Error('feedback_conflict');
       throw error;
      }
      const live=await services.read(source);
      const outcome=G.feedbackPatchState(snapshot,live,proposal.patches);
      if(outcome==='conflict')throw Error('feedback_conflict');
      unchanged=outcome==='original';
      if(unchanged)throw error;
      after=live;
     }
    }
   }else{
    after=await services.read(source);
    if(after.revision!==snapshot.revision||after.contentHash!==snapshot.contentHash)throw Error('feedback_conflict');
   }
   const priorValidation=pending?.stage==='applied-native-feedback'?pending.validation:null;
   const applied:ApplyProof={stage:'applied-native-feedback',revision:after.revision,contentHash:after.contentHash,finalOutcome:priorValidation?.status??'unverified',validation:priorValidation};
   proof=checkpointApply(applying,applied);
   await refresh(source,sources);
   fence(current,'applying',true);S.applicationFeedbackHash(current);
   const prior=source.kind==='homework'&&proposal.patches.length?S.pendingHomeworkReviews(source.fileId).filter(r=>r.id!==applying.id):[];
   if(!priorValidation&&applying.applyAttempts>MAX_APPLY_ATTEMPTS)throw Error('feedback_apply_attempts_exhausted');
   const validation=priorValidation??await validate(source,after,proposal,current.comments,'applied-native-feedback',prior);
   proof=checkpointApply(applying,{...applied,validation,finalOutcome:validation.status});
   if(validation.status!=='pass')throw Error('feedback_validation');
   await refresh(source,sources);const verified=await services.read(source);if(verified.revision!==after.revision||verified.contentHash!==after.contentHash)throw Error('feedback_conflict');fence(current,'applying',true);
   const feedbackHash=S.applicationFeedbackHash(current);
   const accepted=S.finishFeedbackApply({id:current.id,attempt:current.attempts,feedbackHash,reviewedHomework:prior,result:{revision:after.revision,contentHash:after.contentHash,validation,editorialParent:current.sourceVersion,policyActive:false,unchangedSheetData:source.kind==='sheet'}});
   if(!accepted)throw Error('paused');
   try{await notify(source,accepted,proposal.patches.length?'השינוי שאושר הוחל ונבדק בידי סוכן בודק חדש. הערות המציג והקישור נשמרו.':'הצעת ההנחיה נבדקה ונשמרה. לא שונו נתוני הקובץ. הפעלת ההנחיה בשיעורים עתידיים דורשת אישור נפרד בגיליון.',sources,proposal.patches.length>0,'accepted-'+accepted.attempts);}catch(e){recordError(safeCode(e));/* Delivery retries never downgrade successful native validation. */}
  }catch(e){if(command&&safeCode(e)==='feedback_assigned_material'&&current?.state!=='applying'){
    S.failFeedbackReview({id:run.id,attempt:run.attempts,code:'feedback_assigned_material'});
    await services.ack(command);throw e;
   }
   let code=safeCode(e),restored:{revision:string;contentHash:string}|{failed:string}|undefined;
   const journal=proof as ApplyProof|null;
   const defer=(reason:string)=>{
    if(current)S.deferFeedbackApply({id:current.id,attempt:current.attempts,code:reason});
    recordError(reason);
   };
   if(current?.state==='applying'&&(isPaused(code)||journal?.stage!=='restoring-native-feedback')&&
      canWaitForApply(current,code,MAX_APPLY_ATTEMPTS)){
    defer(code);return;
   }
   if(original&&journal?.stage==='writing-native-feedback'&&!unchanged&&current&&code!=='feedback_conflict'){
    code='feedback_restore_failed';
   }
   if(current?.state==='applying'&&current.applyAttempts>=MAX_APPLY_ATTEMPTS&&(!journal||journal.stage==='preparing-native-feedback'||unchanged)&&retryableApplyErrors.has(code)){
    recordError(code);code='feedback_apply_attempts_exhausted';
   }
   if(original&&journal&&(journal.stage==='applied-native-feedback'||journal.stage==='restoring-native-feedback')&&current&&code!=='paused'&&code!=='disabled'){
    try{
     const applying=current,assertCurrent=()=>fence(applying,'applying',true);
     const restoring:ApplyProof={...journal,stage:'restoring-native-feedback',restoreReason:journal.restoreReason??code,finalOutcome:'blocked'};
     proof=checkpointApply(applying,restoring);
     const back=await restore(source,original,restoring,current.proposal!.patches,assertCurrent,current.applyAttempts<=MAX_APPLY_ATTEMPTS+1);
     restored={revision:back.revision,contentHash:back.contentHash};
     proof={...restoring,stage:'applied-native-feedback'};code='feedback_restored';
    }catch(restoreError){
     const failure=safeCode(restoreError);
     if(canWaitForApply(current,failure,MAX_APPLY_ATTEMPTS+1)){defer(failure);return;}
     restored={failed:failure};code='feedback_restore_failed';
    }
   }
   if(current?.state==='applying'&&isPaused(code))code='feedback_apply_paused_too_long';
   recordError(code==='feedback_restored'&&proof?.restoreReason?proof.restoreReason:code);
   if(current){
    const result=proof?{...proof,finalOutcome:'blocked',errorCode:code,...(restored?{restored}:{})}:undefined;
    const failed=S.failFeedbackReview({id:current.id,attempt:current.attempts,code,result,restoredHomework:source.kind==='homework'&&(unchanged||code==='feedback_restored')});
    if(!failed&&result&&proof?.stage!=='restoring-native-feedback')S.recordFeedbackEvidence({id:current.id,attempt:current.attempts,result});
   }
  }
 }
 /** Resume the recorded inverse, or confirm the original text after a lost response. */
 async function restore(source:FeedbackSource,before:G.FeedbackSnapshot,proof:ApplyProof,patches:G.FeedbackPatch[],assertCurrent:()=>void,allowWrite:boolean){
  const original=new Map(before.targets.map(target=>[target.id,target.text]));
  const matches=(snapshot:G.FeedbackSnapshot)=>snapshot.targets.length===original.size&&snapshot.targets.every(target=>target.text===original.get(target.id));
  const after=await services.read(source);
  assertCurrent();
  if(matches(after))return after;
  if(after.revision!==proof.revision||after.contentHash!==proof.contentHash)throw Error('feedback_conflict');
  if(!allowWrite)throw Error('feedback_apply_attempts_exhausted');
  try{
   const back=await services.apply(after,patches.map(p=>({targetId:p.targetId,oldText:p.newText,newText:p.oldText})),assertCurrent,before);
   if(!matches(back))throw Error('feedback_restore_failed');
   return back;
  }catch(e){
   assertCurrent();
   const back=await services.read(source).catch(()=>null);
   if(back&&matches(back))return back;
   throw e;
  }
 }
 /** Re-review only the sealed proposal, with the current verified disputes. */
 async function disputedRechecks(sources:FeedbackSource[],recordError:(code:string)=>void){
  if(!services.findingComments||!services.findingReply)return;
  for(const scope of F.findingScopes(sources)){
   const prior=scope.runId===null?null:S.getFeedbackReview(scope.runId);
   const source=prior&&sources.find(s=>s.fileId===prior.fileId),deck=sources.find(s=>s.fileId===scope.deck.fileId);
   if(!source||!deck||prior?.state!=='blocked'||!F.listFindingComments({scope:scope.scope}).length)continue;
   let run:S.FeedbackRun|null=null;
   try{
    await readDecisions(deck);
    run=F.claimFindingRecheck(scope);if(!run)continue;
    const proposal=run.proposal!,snapshot=await services.read(source);fence(run,'working');
    const sealed=proposal.sourceSnapshot as G.FeedbackSnapshot|undefined;
    if(snapshot.revision!==run.sourceRevision||snapshot.contentHash!==run.contentHash||sealed?.revision!==run.sourceRevision||sealed.contentHash!==run.contentHash)throw Error('feedback_conflict');
    const decisions=hash(F.disputedDecisions(scope.scope));
    const reviewerDisputes=F.listFindingComments({scope:scope.scope}).filter(c=>c.disposition==='disputed').map(c=>({finding:c.finding,tutorReply:c.tutorReply}));
    const validation=await validate(source,snapshot,proposal,run.comments,'disputed-review-recheck',source.kind==='homework'?S.pendingHomeworkReviews(source.fileId):[],{reviewerDisputes,instruction:'The tutor disputed the listed findings of the previous independent review of this same proposal. Re-examine each disputed finding against the evidence and keep it only if the evidence supports it. Apply every other review criterion unchanged.'});
    const verified=await services.read(source);await refresh(source,sources);
    if(verified.revision!==snapshot.revision||verified.contentHash!==snapshot.contentHash||hash(F.disputedDecisions(scope.scope))!==decisions)throw Error('feedback_conflict');
    fence(run,'working');
    F.completeFindingRecheck(run,validation as unknown as Record<string,unknown>);
   }catch(e){const code=safeCode(e);recordError(code);if(run)F.failFindingRecheck(run,code);}
  }
  for(const grant of F.listFindingRechecks('completed').filter(g=>!g.notifiedAt)){
   try{
    const rows=F.listFindingComments({scope:grant.scope}),deck=sources.find(s=>s.fileId===rows[0]?.fileId);
    if(!deck)continue;
    for(const {row,thread} of await readDecisions(deck)){
     if(!thread||thread.deleted||grant.decisions[row.findingId]!==F.decisionKey(row))continue;
     enabled();await services.findingReply(deck,thread.id,`recheck.${grant.runId}`,F.recheckReplyText(grant.outcome??'failed'),false);
    }
    F.markFindingRecheckNotified(grant.runId);
   }catch(e){recordError(safeCode(e));}
  }
 }
 /** Post each stored finding once on the lesson's private deck, anchored to its slide when it resolves. */
 async function postFindings(sources:FeedbackSource[],recordError:(code:string)=>void){
  const comments=services.findingComments;if(!comments)return;
  const byDeck=new Map<string,F.FindingScope[]>();
  for(const scope of F.findingScopes(sources))byDeck.set(scope.deck.fileId,[...(byDeck.get(scope.deck.fileId)??[]),scope]);
  let budget=20;
  for(const scopes of byDeck.values()){
   if(budget<=0)break;
   const deck=sources.find(s=>s.fileId===scopes[0].deck.fileId)!;
   const pending=scopes.flatMap(scope=>scope.findings.map((finding,i)=>({scope,finding,id:F.findingId(scope.scope,i,finding)}))).filter(x=>F.getFindingComment(x.id)?.state!=='posted');
   if(!pending.length)continue;
   try{
    enabled();F.assertPrivateDeck(deck);
    const snapshot=await services.read(deck);enabled();
    let existing:Map<string,string>|undefined;
    for(const x of pending){
     if(budget<=0)break;enabled();
     const homework=sources.find(s=>s.kind==='homework'&&s.bookingId===deck.bookingId&&s.version===deck.version);
     const homeworkQuestion=deck.bundle.homework.find(q=>q.id===x.finding.target);
     const homeworkReview=!!homework&&x.scope.evidence.fileId===homework.fileId;
     const target=homeworkReview||homeworkQuestion?homework:deck;
     const reviewed=x.scope.runId!==null&&homeworkReview?S.getFeedbackReview(x.scope.runId)?.proposal?.sourceSnapshot as G.FeedbackSnapshot|undefined:undefined;
     const anchor=F.resolveFindingAnchor(deck.bundle,snapshot,x.finding.target,reviewed);
     anchor.quote ||= homeworkQuestion?.prompt.slice(0,300)||deck.bundle.title.slice(0,300);
     const row=F.reserveFindingComment({findingId:x.id,scope:x.scope,finding:x.finding,anchor,feedbackFileId:target?.fileId});
     if(row.state==='posted')continue;
     const claimed=F.claimFindingWrite(x.id);
     try{
      existing??=new Map((await comments.list(deck)).filter(c=>c.me&&!c.deleted).flatMap(c=>{const id=F.findingIdFromContent(c.content);return id?[[id,c.id] as const]:[];}));
     }catch(e){if(claimed)F.releaseFindingWrite(x.id);throw e;}
     const known=existing.get(x.id);if(known){F.markFindingPosted(x.id,known);continue;}
     if(!claimed||F.getFindingComment(x.id)?.state==='posted')break;
     budget--;
     try{F.markFindingPosted(x.id,await comments.create(deck,F.findingCommentBody(x.finding,row.anchor,x.id),row.anchor));}
     catch(e){if(e instanceof FG.FindingWriteRejected)F.releaseFindingWrite(x.id);throw e;}
    }
   }catch(e){recordError(safeCode(e));}
  }
 }
 async function cycle(){
  if(!services.enabled())return;enabled();const sources=await services.sources();
  if(sources.length>10000)throw Error('source_limit');const errors=new Map<string,string>();
  for(const source of sources){enabled();S.registerFeedbackArtifact({fileId:source.fileId,title:source.title,mimeType:source.mimeType,kind:source.kind,bookingId:source.bookingId,sourceVersion:source.version});}
  const categories:Record<string,number>={};
  const recordError=(code:string)=>{
   const category=S.feedbackFailureCategory(code)!;
   categories[category]=(categories[category]??0)+1;
  };
  const window=sources.length?Array.from({length:Math.min(50,sources.length)},(_,i)=>sources[(cursor+i)%sources.length]):[];cursor=sources.length?(cursor+window.length)%sources.length:0;
  for(const source of window)try{await refresh(source,sources,source.kind==='slides');}catch(e){errors.set(source.fileId,safeCode(e));}
  const view=rows(sources,errors),control=await services.sheet(view.artifacts,view.items);enabled();
  // Rule and quality surfaces are additions: their failure is reported and the review loop continues.
  async function surface<T>(work:()=>Promise<T>|undefined):Promise<T|undefined>{try{return await work();}catch(e){recordError(safeCode(e));}finally{enabled();}}
  const board=()=>surface(()=>services.control?.(ruleBoard(new Set(sources.map(s=>s.fileId))),topicQuality()));
  const ruleCommands=(await board())?.commands??[];
  let replayUsed=false;
  for(const command of [...control.commands,...ruleCommands]){
   const policy=/^policy:([1-9]\d*)$/.exec(command.fileId);
   if(policy){const run=S.getFeedbackReview(Number(policy[1]));if(command.command==='revoke-policy'&&run&&command.reviewToken===baseApprovalToken(run)&&S.getFeedbackArtifact(run.fileId)){S.revokeFeedbackPolicy(run.id);await services.ack(command);}continue;}
   const source=sources.find(s=>s.fileId===command.fileId);if(!source)continue;
   try{
    enabled();const run=latest(source.fileId);
    if(command.command!=='ready'&&(!run||!command.reviewToken||command.reviewToken!==approvalToken(run)))throw Error('feedback_stale_approval');
    if(command.command==='ready'){
     const snapshot=await services.read(source);await refresh(source,sources);S.queueFeedbackReview(source.fileId,snapshot.revision,snapshot.contentHash,{retry:true});await services.ack(command);
    }else if(command.command==='changes'){
     if(run)S.rejectFeedbackReview(run.id);await services.ack(command);
    }else if(command.command==='accept'){
     if(!run)continue;await apply(source,run,sources,recordError,command);
    }else if(command.command==='retry-replay'){
     if(replayUsed)continue;
     if(!run||!['awaiting-review','accepted'].includes(run.state)||!hasReplayablePolicy(run.proposal)||!replayState(run).retryable||S.listFeedbackPolicies().some(policy=>policy.runId===run.id))throw Error('feedback_stale_approval');
     replayUsed=true;
     await (services.replay??replayProposal)(run,undefined,{retry:true});
     await services.ack(command);
    }else if(command.command==='accept-policy'){
     if(!run)continue;
     await refresh(source,sources);
     const snapshot=await services.read(source),applied=run.result as {revision?:string;contentHash?:string}|null;
     const current=latest(source.fileId);
     if(current?.id!==run.id||current.state!=='accepted'||current.sourceVersion!==source.version||
        (source.kind==='guide'&&S.getFeedbackArtifact(source.fileId)?.feedbackHash!==current.feedbackHash)||
        snapshot.revision!==(applied?.revision??run.sourceRevision)||snapshot.contentHash!==(applied?.contentHash??run.contentHash)||
        command.reviewToken!==approvalToken(current))throw Error('feedback_stale_approval');
     if(!replayEnabled())throw Error('feedback_policy_replay_disabled');
     enabled();
     if(!services.assertPolicyApproval)throw Error('feedback_stale_approval');
     await services.assertPolicyApproval(command);enabled();
     const approved=latest(source.fileId);
     if(!approved||command.reviewToken!==approvalToken(approved))throw Error('feedback_stale_approval');
     S.approveFeedbackPolicy(run.id);await services.ack(command);await notify(source,run,'ההנחיה אושרה לשימוש עתידי לפי הרמה, התחולה, היעד וסוג החומר שנבחרו. חומרים קיימים ונתוני תלמידים לא הוחלפו.',sources,true,'policy');
    }else if(command.command==='revoke-policy'){
     if(run)S.revokeFeedbackPolicy(run.id);await services.ack(command);
    }
   }catch(e){
    const code=safeCode(e);errors.set(source.fileId,code);
    // Clear rejected commands so the Sheet can display the error on their row.
    if(['feedback_apply_pending','feedback_stale_approval','feedback_policy_replay_required','feedback_policy_replay_disabled','feedback_policy_replay_regression','feedback_policy_owner','native_feedback_policy_limit'].includes(code))await services.ack(command);
   }
  }
  // The first three attempts can apply or verify. A final recovery can restore or confirm an inverse write.
  for(const pending of S.listFeedbackReviews().filter(r=>r.state==='applying'&&r.leaseUntil&&Date.parse(r.leaseUntil)<=Date.now())){
   const source=sources.find(s=>s.fileId===pending.fileId);
   if(source)await apply(source,pending,sources,recordError);
   else{
    S.markFeedbackApplySourceUnavailable({id:pending.id,attempt:pending.attempts});
    recordError('feedback_source_unavailable');
   }
  }
  F.recoverFindingRechecks();
  for(let count=0;count<5;count++){
   enabled();const run=S.claimFeedbackReview({leaseMs:30*60_000});if(!run)break;
   const source=sources.find(s=>s.fileId===run.fileId);
   if(!source){recordError('feedback_source_unavailable');S.failFeedbackReview({id:run.id,attempt:run.attempts,code:'feedback_source_unavailable'});continue;}
   try{
    const snapshot=await services.read(source);fence(run,'working');
    if(snapshot.revision!==run.sourceRevision||snapshot.contentHash!==run.contentHash)throw Error('feedback_conflict');
    const rawProposal=await services.propose({snapshot,comments:run.comments,model:source.model});fence(run,'working');
    const proposal=checkedFeedbackProposal(rawProposal,snapshot);
    if(proposal.scope==='generator-change'||!proposal.patches.length&&!proposal.policySuggestion){const[kind,requestedChange]=source.kind==='guide'?['requires-owner-decision','לא הוצע נוסח חלופי. לביטול הכלל בחרו "ביטול כלל להמשך" בלשונית כללים מוצעים; לשינוי כתבו בהערה את הנוסח הרצוי.']:['requires-generator-change','נדרש שינוי במחולל או בעיצוב ולא תיקון טקסט אוטומטי.'];S.completeFeedbackReview({id:run.id,attempt:run.attempts,proposal:{...proposal,sourceSnapshot:snapshot},validation:{status:'blocked',kind,findings:[{severity:'major',target:source.fileId,issue:proposal.summary,requestedChange}]}});continue;}
    const validation=await validate(source,snapshot,proposal,run.comments,'proposal');
    await refresh(source,sources);const verified=await services.read(source);if(verified.revision!==snapshot.revision||verified.contentHash!==snapshot.contentHash)throw Error('feedback_conflict');fence(run,'working');
    const done=S.completeFeedbackReview({id:run.id,attempt:run.attempts,proposal:{...proposal,sourceSnapshot:snapshot},validation:validation as unknown as Record<string,unknown>});
    if(done)await notify(source,done,validation.status==='pass'?`הצעה נבדקה בידי סוכן חדש וממתינה לאישור בגיליון. ${proposal.summary}`:`הבודק ביקש תיקון נוסף; הקובץ לא שונה. ${proposal.summary}`,sources);
   }catch(e){const code=safeCode(e);recordError(code);S.failFeedbackReview({id:run.id,attempt:run.attempts,code});if(['engine-auth','engine-quota','engine-missing','engine-home-guidance'].includes(code))break;}
  }
  await disputedRechecks(sources,recordError);
  await postFindings(sources,recordError);
  // Delivery retries use their original phase and historical proposal, never another model call.
  for(const delivery of S.listPendingFeedbackNotifications(50)){
   const run=S.getFeedbackReview(delivery.runId),source=run&&sources.find(s=>s.fileId===run.fileId);if(!run)continue;if(!source){const artifact=S.getFeedbackArtifact(run.fileId);if(artifact?.bookingId!=null&&getNativeLessonJob(artifact.bookingId)?.state==='cancelled'){const obsolete=S.claimFeedbackNotification(run.id,delivery.phase);if(obsolete)S.finishFeedbackNotification(run.id,delivery.phase,obsolete.attempt);}continue;}
   const policy=delivery.phase==='policy',accepted=delivery.phase.startsWith('accepted-'),proposalAttempt=/^proposal-([0-9]+)$/.exec(delivery.phase);
   if(proposalAttempt&&Number(proposalAttempt[1])!==run.attempts){const obsolete=S.claimFeedbackNotification(run.id,delivery.phase);if(obsolete)S.finishFeedbackNotification(run.id,delivery.phase,obsolete.attempt);continue;}
   if(policy&&(run.state!=='accepted'||S.listFeedbackPolicies().find(p=>p.runId===run.id)?.revokedAt)||!policy&&!accepted&&!['awaiting-review','blocked'].includes(run.state)||accepted&&run.state!=='accepted'){const obsolete=S.claimFeedbackNotification(run.id,delivery.phase);if(obsolete)S.finishFeedbackNotification(run.id,delivery.phase,obsolete.attempt);continue;}
   try{await notify(source,run,policy?'ההנחיה אושרה בנפרד לשיעורים עתידיים.':accepted?'השינוי שאושר הוחל ואומת בידי סוכן חדש.':`הצעה מאומתת ממתינה לאישור בגיליון. ${run.proposal?.summary??''}`,sources,policy||accepted&&Boolean(run.proposal?.patches.length),delivery.phase);}catch(e){recordError(safeCode(e));/* Retain the delivery claim for bounded retry after lease expiry. */}
  }
  const adopted=new Set(S.listFeedbackPolicies().map(policy=>policy.runId));
  const pendingRules=sources.map(source=>latest(source.fileId))
    .filter(run=>run&&['awaiting-review','accepted'].includes(run.state)&&hasReplayablePolicy(run.proposal)&&!adopted.has(run.id))
    .sort((a,b)=>a!.id-b!.id);
  if(replayEnabled()&&!replayUsed){
   const pending=pendingRules.find(run=>run&&!hasReplayReceipt(run.id));
   if(pending){enabled();await (services.replay??replayProposal)(pending);}
  }
  const after=rows(sources,errors);await services.sheet(after.artifacts,after.items);
  await board();await surface(()=>services.guide?.());
  for(const code of errors.values())if(code!=='feedback_policy_replay_disabled')recordError(code);
  const rulesBlocked=!replayEnabled()&&pendingRules.length>0;
  lastCycle={finishedAt:stamp(),status:Object.keys(categories).length?'partial':'ok',errors:categories,
   ...(rulesBlocked?{ruleActivationBlockedReason:'feedback_policy_replay_disabled'}:{})};
 }
 return{status(){return {running:active!==null,lastCycle};},queue(){if(active)return;active=observeOperation('feedback.collect', cycle, () => lastCycle?.status !== 'partial').catch(e=>{lastCycle={finishedAt:stamp(),status:'failed',errors:{[S.feedbackFailureCategory(safeCode(e))!]:1}};}).finally(()=>{active=null;});},async settled(){while(active)await active;}};
}

interface SampleRegistration {version:1;receipt:{version?:number;state?:string;notesLocation?:string;reviewFolderId:string;slides:{id:string};homework:{id:string}};source:{bundle:VisualLesson;version:string;model?:string}}
const samplePath=()=>join(process.env.DATA_DIR??'./data','learning-feedback','sample.json');
/** Rule requests raised by comments on the guidelines Doc. Read only after its readers are verified. */
async function guideRequests(api:ReturnType<typeof centralDriveApi>,workspace:NativeWorkspace,documentId:string){
 const reference=nativeActivitySource('sample');if(!reference)return [];
 const comments=await G.listFeedbackComments(api,documentId);
 return D.guideSources({docId:documentId,parentId:workspace.workspaceId,comments,bundle:reference.bundle,model:modelName()});
}
async function registeredSources(workspace:NativeWorkspace,api?:ReturnType<typeof centralDriveApi>):Promise<FeedbackSource[]>{
 const sources:FeedbackSource[]=[];
 for(const job of listNativeLessonJobs().filter(j=>j.state==='review')){
  const authored=(job.snapshot as any).authored,receipt=job.bundle as any;if(!authored?.bundle||!receipt?.reviewFolderId)continue;
  for(const [kind,file]of [['slides',receipt.slides],['homework',receipt.homework]] as const)if(file?.id&&!(kind==='homework'&&homeworkDeliveryStarted(file.id)))sources.push({fileId:file.id,title:kind==='slides'?'מצגת למורה':'שיעורי בית',mimeType:kind==='slides'?G.FEEDBACK_SLIDES:G.FEEDBACK_DOC,kind,parentId:receipt.reviewFolderId,bookingId:job.bookingId,staffOnly:kind==='slides'&&F.staffDeckReceipt(receipt,{fileId:file.id,parentId:receipt.reviewFolderId}),version:authored.version,model:authored.model??modelName(),bundle:authored.bundle});
 }
 let sample:SampleRegistration|null=null;try{const text=await readFile(samplePath(),'utf8');if(text.length>2_000_000)throw Error('source_limit');sample=JSON.parse(text);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 if(sample?.version===1)for(const[kind,file]of [['slides',sample.receipt.slides],['homework',sample.receipt.homework]] as const)sources.push({fileId:file.id,title:kind==='slides'?'נורמלית · מצגת לבדיקה':'נורמלית · שיעורי בית לבדיקה',mimeType:kind==='slides'?G.FEEDBACK_SLIDES:G.FEEDBACK_DOC,kind,parentId:sample.receipt.reviewFolderId,bookingId:null,staffOnly:kind==='slides'&&F.staffDeckReceipt(sample.receipt,{fileId:file.id,parentId:sample.receipt.reviewFolderId}),version:sample.source.version,model:sample.source.model??modelName(),bundle:sample.source.bundle});
 if(api){const reference=nativeActivitySource('sample');if(reference){const meta=await api.json(`https://www.googleapis.com/drive/v3/files/${workspace.indexId}?fields=id,parents,mimeType`);if(meta.id!==workspace.indexId||meta.mimeType!==G.FEEDBACK_SHEET||meta.parents?.length!==1)throw Error('conflict');sources.push({fileId:workspace.indexId,title:'רישום ההוראה · הערות לשיפור התהליך',mimeType:G.FEEDBACK_SHEET,kind:'sheet',parentId:meta.parents[0],bookingId:null,version:hash(['feedback-index',workspace.indexId]),model:modelName(),bundle:reference.bundle});}}
 return sources;
}
let bootstrap:Promise<SampleRegistration>|null=null;
export function bootstrapFeedbackSample(){return bootstrap??=(createFeedbackSample().finally(()=>{bootstrap=null;}));}
async function createFeedbackSample(){
 const workspace=nativeWorkspace();if(!workspace)throw Error('workspace_unavailable');
 try{return JSON.parse(await readFile(samplePath(),'utf8')) as SampleRegistration;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const source=nativeActivitySource('sample');if(!source)throw Error('source_unavailable');
 const access=learningService().syncAccess();const{publishNativeReviewBundle}=await import('../native-learning/bundle.ts');
 const receipt=await publishNativeReviewBundle({bundle:source.bundle,key:'feedback-sample-'+source.version,title:'נורמלית · משוב',activityBaseUrl:new URL('/app/native-review-activities/sample',process.env.SITE_URL).href},{access,workspace});
 const registration:SampleRegistration={version:1,receipt,source:{bundle:source.bundle,version:source.version,model:source.model}};
 await mkdir(join(process.env.DATA_DIR??'./data','learning-feedback'),{recursive:true,mode:0o700});const temp=samplePath()+'.tmp';await writeFile(temp,JSON.stringify(registration),{mode:0o600});await rename(temp,samplePath());return registration;
}
let singleton:ReturnType<typeof feedbackWorkflow>|undefined;
export function learningFeedbackWorker(){
 if(singleton)return singleton;
 let api:ReturnType<typeof centralDriveApi>,access:CentralAccess,workspace:NativeWorkspace,index:FeedbackSource;
 let guideFile:Promise<string>|null=null;
 const verifyGuide=async()=>{
  access.assertCurrent();
  const owner=access.config.ownerEmail,tutors=D.guideReaders();
  await api.privateFolder(workspace.workspaceId,access.config.learningFolderId);
  await G.verifyGuideSharing(api,workspace.workspaceId,owner,tutors);
  const documentId=await (guideFile??=api.native('teaching-guidelines',D.GUIDE_TITLE,G.FEEDBACK_DOC,workspace.workspaceId).then(out=>out.file.id));
  await G.verifyGuideDoc(api,documentId,workspace.workspaceId,owner,tutors);
  return documentId;
 };
 const verify=async(source:FeedbackSource)=>{
  access.assertCurrent();
  if(source.kind==='guide'){if(await verifyGuide()!==D.feedbackDriveId(source.fileId))throw Error('conflict');return;}
  const job=source.bookingId===null?null:getNativeLessonJob(source.bookingId);
  if(source.bookingId!==null&&job?.state!=='review')throw Error('paused');
  let parent=source.parentId;
  if(source.kind==='sheet'){
   let child=parent,found=false;
   for(let depth=0;depth<8;depth++){
    if(child===access.config.learningFolderId){found=true;break;}
    const meta=await api.json(`https://www.googleapis.com/drive/v3/files/${child}?fields=id,parents`);
    if(meta.parents?.length!==1)throw Error('conflict');
    await api.privateFolder(child,meta.parents[0]);
    child=meta.parents[0];
   }
   if(!found)throw Error('conflict');
  }else{
   await api.privateFolder(workspace.workspaceId,access.config.learningFolderId);
   await api.privateFolder(workspace.reviewId,workspace.workspaceId);
   await api.privateFolder(parent,workspace.reviewId);
   if(source.kind==='homework'&&job){
    if(homeworkDeliveryStarted(source.fileId))throw Error('feedback_assigned_material');
    const meta=await api.json(`https://www.googleapis.com/drive/v3/files/${source.fileId}?fields=id,parents`);
    if(meta.parents?.length!==1)throw Error('conflict');
    if(meta.parents[0]!==parent){
     const student=getStudentById(job.studentId);
     if(!student)throw Error('ownership');
     const folder=await nativeStudentFolder(api,access.config.learningFolderId,workspace,student,true);
     if(meta.parents[0]!==folder.id)throw Error('conflict');
     parent=folder.id;
    }
   }
  }
  await G.verifyFeedbackFile(api,source.fileId,parent,access.config.ownerEmail);
 };
 const verifyFindingDeck=async(deck:FeedbackSource)=>{
  F.assertPrivateDeck(deck);
  await verify(deck);
  const tutorEmails=F.assignedTutorEmails(deck.bookingId);
  await G.verifyStaffDeck(api,deck.fileId,deck.parentId,access.config.ownerEmail,tutorEmails);
  return tutorEmails;
 };
 singleton=feedbackWorkflow({
  enabled:()=>process.env.LEARNING_FEEDBACK_ENABLED==='true',assertCurrent(){access?.assertCurrent();if(workspace&&nativeWorkspace()?.archiveId!==workspace.archiveId)throw Error('paused');},
  async sources(){workspace=nativeWorkspace()!;if(!workspace)throw Error('workspace_unavailable');access=learningService().syncAccess();api=centralDriveApi({access,checkpoint:{read:()=>null,write:()=>{}}});await api.prepare();const sources=await registeredSources(workspace,api);const foundIndex=sources.find(s=>s.fileId===workspace.indexId&&s.kind==='sheet');if(!foundIndex)throw Error('conflict');index=foundIndex;await verify(index);
   guideFile=null;
   try{sources.push(...await guideRequests(api,workspace,await verifyGuide()));}catch{/* The guide sync reports its own failure. */}
   return sources;},
  async comments(source){await verify(source);if(source.kind==='guide')return D.guideComments(source.fileId,await G.listFeedbackComments(api,D.feedbackDriveId(source.fileId)));const mapped=new Set(F.listFindingComments({fileId:source.fileId}).map(r=>r.commentId));return G.listFeedbackComments(api,source.fileId,undefined,c=>!mapped.has(c.id)&&!F.findingIdFromContent(c.content)&&!(source.fileId===index.fileId&&G.isPolicyApprovalComment(c.content)));},async read(source){await verify(source);if(source.kind==='guide')return D.guideSnapshot(source.fileId);if(source.kind==='sheet'){const comments=await G.listFeedbackComments(api,source.fileId,undefined,c=>!G.isPolicyApprovalComment(c.content)),targets=comments.filter(c=>!c.deleted&&!c.resolved&&c.quotedText).map(c=>({id:'comment-quote:'+c.id,text:c.quotedText!,kind:'cell' as const,editable:false}));const version=hash(targets);return{fileId:source.fileId,mimeType:source.mimeType,revision:version,contentHash:version,targets};}return G.readFeedbackSnapshot(api,source.fileId,source.mimeType);},
  assertPolicyApproval:command=>assertFeedbackPolicyApproval(api,index.fileId,index.parentId,access.config.ownerEmail,command),
  sheet:(artifacts,items)=>G.syncFeedbackSheet(api,workspace.indexId,artifacts,items),ack:command=>G.ackFeedbackCommand(api,workspace.indexId,command),
  control:(rules,quality)=>G.syncControlSheet(api,workspace.indexId,rules,quality),
  async guide(){const documentId=await verifyGuide();await G.syncGuideDoc(api,documentId,D.renderGuidelines(),verifyGuide);},
  propose:proposeFeedbackFix,review:reviewNativeCandidate,evidence:async(source,snapshot,dir,targetIds)=>{await verify(source);if(quoteOnly(source.kind)){const text='Human-quoted feedback context; NOT a rendered Sheet. No spreadsheet data may be edited.\n'+snapshot.targets.map(t=>t.text).join('\n');const png=await sharp({text:{text:text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),font:'Heebo 24',fontfile:join(process.cwd(),'static/learning-assets/native-fonts/Heebo.ttf'),width:1200,rgba:true}}).png().toBuffer();const file=join(dir,'quoted-feedback-context.png');await writeFile(file,png,{mode:0o600});return[{name:'quoted-feedback-context-not-sheet-render.png',path:file,sha256:createHash('sha256').update(png).digest('hex')}];}return G.feedbackVisualEvidence(api,snapshot,dir,targetIds);},
  async assertEditable(source){
   if(source.bookingId===null||quoteOnly(source.kind))return;
   const job=getNativeLessonJob(source.bookingId);
   if(!job||job.state!=='review')throw Error('conflict');
   const {grids}=await googleApprovalSheet(api,workspace.indexId).read();
   assertEditableBookingMaterial(grids,job.id,source.kind,source.fileId);
  },
  async apply(snapshot,patches,beforeWrite,restoreFrom){const source=(await registeredSources(workspace,api)).find(s=>s.fileId===snapshot.fileId);if(!source)throw Error('feedback_assigned_material');await verify(source);return G.applyFeedbackPatches(api,snapshot,patches,()=>{
   beforeWrite?.();
   if(homeworkDeliveryStarted(source.fileId))throw Error('feedback_assigned_material');
  },restoreFrom);},
  async reply(source,comment,run,text,resolve,phase){await verify(source);return G.appendReplyOnce(api,D.feedbackDriveId(source.fileId),comment.id,String(run.id)+'.'+phase,text,{resolve});},
  findingComments:{
   async read(deck,commentIds){
    const tutorEmails=await verifyFindingDeck(deck),threads:G.FeedbackGoogleComment[]=[];
    for(const commentId of commentIds){
     const thread=await G.readFindingThread(api,deck.fileId,commentId);if(thread)threads.push(thread);
    }
    return{threads,tutorEmails};
   },
   async list(deck){await verifyFindingDeck(deck);return FG.listAgentFindingComments(api,deck.fileId);},
   async create(deck,content,anchor){
    return FG.createFindingComment(api,deck.fileId,content,anchor,async()=>{await verifyFindingDeck(deck);});
   },
  },
  async findingReply(deck,commentId,key,text,resolve,confirm){
   await verifyFindingDeck(deck);
   const changed=new Error('finding_decision_changed');
   try{
    return await G.appendReplyOnce(api,deck.fileId,commentId,key,text,{resolve,beforeSend:async()=>{
     await verifyFindingDeck(deck);
     if(confirm&&!await confirm())throw changed;
    }});
   }catch(e){if(e!==changed)throw e;}
  },
 });return singleton;
}
let timer:ReturnType<typeof setInterval>|undefined;
export function startLearningFeedbackWorker(){if(timer)return;markLearningFeedbackWorkerCycle();learningFeedbackWorker().queue();timer=setInterval(()=>{markLearningFeedbackWorkerCycle();learningFeedbackWorker().queue();},5*60_000);timer.unref();}
