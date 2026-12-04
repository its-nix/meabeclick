/**
 * The teaching guidelines Doc, generated one way from approved rules. A comment on a rule line
 * becomes a read-only feedback source for that rule, handled by the ordinary proposal flow.
 */
import {createHash} from 'node:crypto';
import {handle} from '../db.ts';
import {loadTemplates} from '../plans/templates.ts';
import {feedbackRules,type FeedbackRule,type PolicyScope} from './rules.ts';
import {listFeedbackArtifacts} from './store.ts';
import {FEEDBACK_DOC,verifyGuideDoc,verifyGuideFolder,type FeedbackGoogleApi,type FeedbackSnapshot,type GuideParagraph} from './google.ts';
import type {FeedbackSource} from './worker.ts';
import type {VisualLesson} from '../../learning/deck/model.ts';

export const GUIDE_TITLE='מדריך ההוראה';
export const targetLabels:Record<PolicyScope['target'],string>={generator:'מחולל',reviewer:'בודק',both:'מחולל ובודק'};
export const artifactLabels:Record<PolicyScope['artifactType'],string>={any:'כל החומרים',slides:'מצגות',homework:'שיעורי בית',game:'משחקים',chat:'שאלות תלמידים'};
export const trackTitle=(template:{subject:string;track:string})=>`${template.subject} ${template.track}`;
export interface GuideRule extends FeedbackRule {createdAt:string}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const oneLine=(text:string)=>text.replace(/[\u0000-\u001f\u007f\u2028\u2029\uE000-\uF8FF\uFFFC]+/g,' ').replace(/ {2,}/g,' ').trim();
export function guideRules():GuideRule[]{
 const created=new Map(handle().prepare('SELECT id,created_at FROM learning_feedback_policies').all().map(row=>[Number(row.id),String(row.created_at)]));
 return feedbackRules().map(rule=>({...rule,createdAt:created.get(rule.id)!}));
}
const ruleLine=(rule:GuideRule)=>oneLine(`[כלל #${rule.id} · ${rule.createdAt.slice(0,10)}] ${rule.guidance} · יעד: ${targetLabels[rule.target]}`);

const artifactOrder=['any','slides','homework','game','chat'] as const;
/** General, then mathematics, then each track with its topics; artifact headings inside each. */
export function renderGuidelines(rules:readonly GuideRule[]=guideRules()):GuideParagraph[]{
 const out:GuideParagraph[]=[{style:'TITLE',text:GUIDE_TITLE},{style:'NORMAL_TEXT',text:'המסמך נוצר אוטומטית מהכללים שאושרו, ועריכה ישירה בו תוחלף. כדי לבקש שינוי או ביטול של כלל, סמנו את שורת הכלל והוסיפו הערה. שום כלל לא משתנה בלי אישור בגיליון.'}];
 const active=rules.filter(rule=>!rule.revokedAt).sort((a,b)=>a.id-b.id),placed=new Set<number>();
 const heading=(style:GuideParagraph['style'],text:string)=>out.push({style,text:oneLine(text)});
 function section(matching:GuideRule[]){
  for(const artifact of artifactOrder){
   const rows=matching.filter(rule=>rule.artifactType===artifact);if(!rows.length)continue;
   heading('HEADING_3',artifactLabels[artifact]);
   for(const rule of rows){placed.add(rule.id);out.push({style:'NORMAL_TEXT',text:ruleLine(rule)});}
  }
 }
 for(const [level,title]of [[5,'כללי'],[4,'מתמטיקה']] as const){
  const rows=active.filter(rule=>rule.level===level);if(rows.length){heading('HEADING_1',title);section(rows);}
 }
 for(const template of loadTemplates()){
  const track=active.filter(rule=>rule.level===3&&rule.scopeKey===template.id);
  const topics=template.topics.flatMap(topic=>[{key:topic.key,title:topic.title},...topic.branches.flatMap(branch=>[{key:branch.key,title:`${topic.title} · ${branch.title}`},...branch.skills.map(skill=>({key:skill.key,title:`${topic.title} · ${branch.title} · ${skill.title}`}))])])
   .map(topic=>({title:topic.title,rows:active.filter(rule=>rule.level===2&&rule.scopeKey===`${template.id}:${topic.key}`)})).filter(topic=>topic.rows.length);
  if(!track.length&&!topics.length)continue;
  heading('HEADING_1',trackTitle(template));section(track);
  for(const topic of topics){heading('HEADING_2',topic.title);section(topic.rows);}
 }
 // A rule whose curriculum key was since renamed is still active, so it stays visible.
 const rest=active.filter(rule=>!placed.has(rule.id));
 if(rest.length){
  heading('HEADING_1','תחולות נוספות');
  for(const scope of [...new Set(rest.map(rule=>rule.scopeKey??''))].sort()){heading('HEADING_2',scope);section(rest.filter(rule=>(rule.scopeKey??'')===scope));}
 }
 if(!active.length)out.push({style:'NORMAL_TEXT',text:'אין כרגע כללים פעילים.'});
 return out;
}

const entities:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",nbsp:' '};
const quoted=(text:string)=>oneLine(text.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g,(_,name)=>entities[name]));
/** Only the highlighted text identifies a rule. Anything ambiguous stays a general comment. */
export function commentRuleId(comment:{quotedText?:string},rules:readonly GuideRule[]=guideRules()):number|null {
 if(!comment.quotedText)return null;
 const text=quoted(comment.quotedText);
 const marked=new Set([...text.matchAll(/כלל #(\d{1,9})(?!\d)/g)].map(match=>Number(match[1])));
 if(marked.size)return marked.size===1&&rules.some(rule=>marked.has(rule.id))?[...marked][0]:null;
 if(text.length<6)return null;
 const matches=rules.filter(rule=>ruleLine(rule).includes(text));
 return matches.length===1?matches[0].id:null;
}

export const guideFileId=(ruleId:number,documentId:string)=>`guide-rule-${ruleId}-${documentId}`;
export function parseGuideFileId(fileId:string):{ruleId:number;documentId:string}|null {
 const match=/^guide-rule-([1-9]\d{0,8})-([\w-]{10,150})$/.exec(fileId);
 return match?{ruleId:Number(match[1]),documentId:match[2]}:null;
}
/** The Drive file behind a feedback source. Several rule requests share one guidelines Doc. */
export const feedbackDriveId=(fileId:string)=>parseGuideFileId(fileId)?.documentId??fileId;
export function guideComments<T extends {quotedText?:string}>(fileId:string,comments:readonly T[]):T[]{
 const guide=parseGuideFileId(fileId);if(!guide)throw Error('conflict');
 const rules=guideRules();return comments.filter(comment=>commentRuleId(comment,rules)===guide.ruleId);
}
export function guideSources(input:{docId:string;parentId:string;comments:ReadonlyArray<{quotedText?:string;deleted?:boolean}>;bundle:VisualLesson;model:string}):FeedbackSource[]{
 const rules=guideRules(),ids=new Set<number>();
 for(const comment of input.comments){const id=comment.deleted?null:commentRuleId(comment,rules);if(id!==null)ids.add(id);}
 for(const artifact of listFeedbackArtifacts()){const guide=parseGuideFileId(artifact.fileId);if(guide?.documentId===input.docId&&rules.some(rule=>rule.id===guide.ruleId))ids.add(guide.ruleId);}
 return [...ids].sort((a,b)=>a-b).map(id=>({fileId:guideFileId(id,input.docId),title:`${GUIDE_TITLE} · כלל #${id}`,mimeType:FEEDBACK_DOC,kind:'guide' as const,parentId:input.parentId,bookingId:null,
  // Rules are immutable, so regenerating the Doc never invalidates a request in flight.
  version:hash(['teaching-guide',input.docId,id]),model:input.model,bundle:input.bundle}));
}
/** The rule under request, from the database. It is never an editable target. */
export function guideSnapshot(fileId:string):FeedbackSnapshot {
 const guide=parseGuideFileId(fileId),rule=guide&&guideRules().find(r=>r.id===guide.ruleId);if(!rule)throw Error('conflict');
 const {id,guidance,level,scopeKey,target,artifactType}=rule;
 const targets=[{id:`rule:${id}`,text:ruleLine(rule),kind:'doc' as const,editable:false}],version=hash(targets);
 return {fileId,mimeType:FEEDBACK_DOC,revision:version,contentHash:version,targets,rule:{id,guidance,level,scopeKey,target,artifactType}};
}
export function guideReaders():string[]{
 return handle().prepare("SELECT email FROM teachers WHERE active=1 AND email IS NOT NULL AND email<>'' ORDER BY email").all().map(row=>String(row.email));
}
export type GuideApi=Pick<FeedbackGoogleApi,'scope'|'json'>&{native:(key:string,name:string,type:string,parent:string)=>Promise<{file:{id:string}}>};
/** Folder readers, then the Doc (created on first use), then the Doc's own readers. */
export async function openGuideDoc(api:GuideApi,input:{folderId:string;parentId:string;ownerEmail:string;tutorEmails:readonly string[]}):Promise<string>{
 await verifyGuideFolder(api,input.folderId,input.parentId,input.ownerEmail,input.tutorEmails);
 const{file}=await api.native('teaching-guidelines',GUIDE_TITLE,FEEDBACK_DOC,input.folderId);
 await verifyGuideDoc(api,file.id,input.folderId,input.ownerEmail,input.tutorEmails);
 return file.id;
}
