/** Narrow Google boundary for private, human-reviewed learning corrections. */
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,writeFile,chmod,readdir} from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import sharp from 'sharp';

export interface FeedbackGoogleApi {scope:string;json:(url:string,init?:RequestInit,beforeSend?:()=>void|Promise<void>)=>Promise<any>;privateFolder:(id:string,parent:string)=>Promise<unknown>;request?:(url:string,init?:RequestInit,allowed?:number[],beforeSend?:()=>void|Promise<void>)=>Promise<Response>}
export interface FeedbackReply {id:string;content:string;author?:string;authorEmail?:string;authorPermissionId?:string;createdTime?:string;me:boolean;deleted:boolean;agent:boolean}
export interface FeedbackGoogleComment {id:string;content:string;quotedText?:string;location?:string;author?:string;me?:boolean;resolved:boolean;deleted:boolean;replies:FeedbackReply[]}
export interface FeedbackTarget {id:string;text:string;kind:'slide'|'notes'|'doc'|'cell';slideNumber?:number;pageId?:string;objectId?:string;startIndex?:number;endIndex?:number;tabId?:string;editable:boolean}
/** Present only on a request about an approved rule, raised from the guidelines Doc. */
export interface FeedbackRuleSubject {id:number;guidance:string;level:number;scopeKey:string|null;target:string;artifactType:string}
export interface FeedbackSnapshot {fileId:string;mimeType:string;revision:string;contentHash:string;targets:FeedbackTarget[];pageCount?:number;rule?:FeedbackRuleSubject}
export interface FeedbackPatch {targetId:string;oldText:string;newText:string}
export interface FeedbackArtifactRow {fileId:string;title:string;url?:string;kind:string;sourceVersion:string;state:string;summary?:string;runId?:string|number|null;updatedAt?:string;retryReplay?:boolean}
export interface FeedbackItemRow {id:string|number;fileId:string;location?:string;content:string;state:string;proposal?:string;verification?:string}
export type FeedbackCommand='ready'|'accept'|'changes'|'accept-policy'|'retry-replay'|'revoke-policy';
export interface FeedbackSheetCommand {fileId:string;command:FeedbackCommand;value:string;reviewToken:string;row:number;sheetId:number}
const DRIVE='https://www.googleapis.com/drive/v3/files';
export const FEEDBACK_SLIDES='application/vnd.google-apps.presentation',FEEDBACK_DOC='application/vnd.google-apps.document',FEEDBACK_SHEET='application/vnd.google-apps.spreadsheet';
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id=(value:string)=>{if(typeof value!=='string'||!/^[-\w]{10,200}$/.test(value))throw Error('conflict');return value;};
const threadId=(value:string)=>{if(typeof value!=='string'||value.length>200||!/^[-\w]+(?:\.[-\w]+)*$/.test(value))throw Error('conflict');return value;};
function bounded(value:unknown,max=12000):string {if(typeof value!=='string')return '';if(value.length>max)throw Error('source_limit');return value;}
function privateFile(file:any,ownerEmail:string){
 if(!file||file.trashed)throw Error('conflict');
 if(!file.owners?.some((o:any)=>typeof o.emailAddress==='string'&&o.emailAddress.toLowerCase()===ownerEmail.toLowerCase()))throw Error('ownership');
 if(!Array.isArray(file.permissions)||file.permissions.some((p:any)=>!['user','group'].includes(p.type)))throw Error('privacy');
}
export async function verifyFeedbackFile(api:FeedbackGoogleApi,fileId:string,parentId:string,ownerEmail:string,options:{ownerOnlyWrites?:boolean;staff?:ReadonlySet<string>}={}){
 const file=await api.json(`${DRIVE}/${id(fileId)}?fields=id,name,mimeType,parents,owners(emailAddress,me),permissions(type,role),trashed,appProperties`);
 privateFile(file,ownerEmail);
 if(options.ownerOnlyWrites&&(file.owners.length!==1||file.owners[0].me!==true||
  !file.permissions.some((p:{type:string;role:string})=>p.type==='user'&&p.role==='owner')||
  file.permissions.some((p:{type:string;role:string})=>
   p.role==='owner'?p.type!=='user':!['reader','commenter'].includes(p.role))))throw Error('feedback_policy_owner');
 if(file.id!==fileId||!file.parents?.includes(id(parentId))||![FEEDBACK_SLIDES,FEEDBACK_DOC,FEEDBACK_SHEET].includes(file.mimeType)||file.appProperties?.meaCentralScope&&file.appProperties.meaCentralScope!==api.scope)throw Error('conflict');
 const {staff}=options;
 if(staff){
  const owner=ownerEmail.toLowerCase();
  if(file.mimeType!==FEEDBACK_SLIDES||file.parents.length!==1||file.owners.length!==1||file.owners[0].me!==true)throw Error('privacy');
  // The permissions collection includes effective inherited grants. Include the published view too.
  const permissions=await paged(api,`${DRIVE}/${fileId}/permissions?pageSize=100&includePermissionsForView=published&fields=nextPageToken,permissions(type,emailAddress,role,view,permissionDetails(inherited))`,'permissions',1000);
  if(!permissions.some(p=>p?.type==='user'&&p.role==='owner'&&p.emailAddress?.toLowerCase()===owner)||
     permissions.some(p=>p?.type!=='user'||p.view||typeof p.emailAddress!=='string'||!p.emailAddress.trim()||
      p.emailAddress.toLowerCase()!==owner&&!staff.has(p.emailAddress.toLowerCase())))throw Error('privacy');
 }
 return {id:file.id as string,name:bounded(file.name,300),mimeType:file.mimeType as string};
}
export function verifyStaffDeck(api:FeedbackGoogleApi,fileId:string,parentId:string,ownerEmail:string,tutors:ReadonlySet<string>){
 return verifyFeedbackFile(api,fileId,parentId,ownerEmail,{staff:tutors});
}
async function paged(api:FeedbackGoogleApi,base:string,key:string,max:number,include:(row:any)=>boolean=()=>true){
 let token='';const seen=new Set<string>(),rows:any[]=[];
 do{const url=new URL(base);if(token)url.searchParams.set('pageToken',token);const result=await api.json(String(url));if(!Array.isArray(result?.[key]))throw Error('google_response');rows.push(...result[key].filter(include));if(rows.length>max||seen.size>=100)throw Error('source_limit');const next=result.nextPageToken??'';if(typeof next!=='string'||next.length>4096||next&&seen.has(next))throw Error('google_response');if(next)seen.add(next);token=next;}while(token);
 return rows;
}
export const isPolicyApprovalComment=(content:unknown)=>typeof content==='string'&&content.trim().startsWith('accept-policy ');
export function listPolicyApprovalComments(api:FeedbackGoogleApi,indexId:string,expected:string):Promise<Array<{
 content:string;author?:{me?:boolean};deleted?:boolean;resolved?:boolean;
}>>{
 return paged(api,`${DRIVE}/${id(indexId)}/comments?includeDeleted=false&pageSize=100&fields=nextPageToken,comments(content,author(me),deleted,resolved)`,
  'comments',500,c=>typeof c?.content==='string'&&c.content.trim()===expected);
}
const commentFields='id,content,quotedFileContent,anchor,author(displayName,emailAddress,me),resolved,deleted';
async function readComment(api:FeedbackGoogleApi,fileId:string,c:any,knownAgentReplyIds:ReadonlySet<string>):Promise<FeedbackGoogleComment>{
 threadId(c.id);
 const replies=c.deleted?[]:await paged(api,`${DRIVE}/${fileId}/comments/${c.id}/replies?includeDeleted=true&pageSize=100&fields=nextPageToken,replies(id,content,createdTime,author(displayName,emailAddress,permissionId,me),deleted,action)`, 'replies',500);
 return {
  id:c.id,content:bounded(c.content),
  ...(c.quotedFileContent?.value?{quotedText:bounded(c.quotedFileContent.value,4000)}:{}),
  ...(c.anchor?{location:bounded(c.anchor,4000)}:{}),
  author:bounded(c.author?.emailAddress??c.author?.displayName,300),
  me:c.author?.me===true,resolved:c.resolved===true,deleted:c.deleted===true,
  replies:replies.map(r=>({
   id:threadId(r.id),content:bounded(r.content),
   author:bounded(r.author?.emailAddress??r.author?.displayName,300),
   authorEmail:bounded(r.author?.emailAddress,300)||undefined,
   authorPermissionId:bounded(r.author?.permissionId,300)||undefined,
   createdTime:bounded(r.createdTime,100)||undefined,me:r.author?.me===true,deleted:r.deleted===true,
   agent:knownAgentReplyIds.has(r.id)||r.author?.me===true&&/^\[MeaBeclick agent [\w:.-]+\]/.test(r.content??''),
  })),
 };
}
export async function listFeedbackComments(api:FeedbackGoogleApi,fileId:string,knownAgentReplyIds:ReadonlySet<string>=new Set(),include?:(row:{id:string;content?:string})=>boolean):Promise<FeedbackGoogleComment[]>{
 id(fileId);const rows=await paged(api,`${DRIVE}/${fileId}/comments?includeDeleted=true&pageSize=100&fields=nextPageToken,comments(${commentFields})`, 'comments',500,include);
 let replyCount=0;
 const result:FeedbackGoogleComment[]=[];
 for(let start=0;start<rows.length;start+=4){
  const batch=await Promise.all(rows.slice(start,start+4).map(c=>readComment(api,fileId,c,knownAgentReplyIds)));
  replyCount+=batch.reduce((total,c)=>total+c.replies.length,0);if(replyCount>5000)throw Error('source_limit');
  result.push(...batch);
 }
 return result;
}
export async function readFindingThread(api:FeedbackGoogleApi,fileId:string,commentId:string):Promise<FeedbackGoogleComment|null>{
 const url=`${DRIVE}/${id(fileId)}/comments/${threadId(commentId)}?includeDeleted=true&fields=${commentFields}`;
 if(!api.request)throw Error('api_setup');
 const response=await api.request(url,{},[404,410]);
 if(response.status===404||response.status===410)return null;
 const comment=await response.json();
 if(comment?.id!==commentId)throw Error('google_response');
 return readComment(api,fileId,comment,new Set());
}
function ensureSnapshot(fileId:string,mimeType:string,revision:unknown,targets:FeedbackTarget[]):FeedbackSnapshot{
 if(typeof revision!=='string'||!revision||revision.length>1000||targets.length>10000||JSON.stringify(targets).length>1500000)throw Error('source_limit');
 if(new Set(targets.map(t=>t.id)).size!==targets.length)throw Error('google_response');
 return{fileId,mimeType,revision,contentHash:sha(targets),targets};
}
function collectShapeTargets(elements:any[],out:FeedbackTarget[],slideNumber:number,pageId:string,kind:'slide'|'notes',speakerNotesObjectId?:string){
 for(const element of elements??[]){
  if(element.elementGroup?.children)collectShapeTargets(element.elementGroup.children,out,slideNumber,pageId,kind,speakerNotesObjectId);
  if(!element.shape?.text?.textElements)continue;
  const text=element.shape.text.textElements.map((e:any)=>e.textRun?.content??'').join('');if(!text)continue;
  if(typeof element.objectId!=='string'||element.objectId.length>200)throw Error('google_response');
  out.push({id:`${kind}:${element.objectId}`,text:bounded(text,20000),kind,slideNumber,pageId,objectId:element.objectId,editable:kind==='slide'||element.objectId===speakerNotesObjectId});
 }
}
function collectDocTargets(content:any[],out:FeedbackTarget[],tabId?:string,counter={n:0}){
 for(const node of content??[]){
  if(node.paragraph){
   const start=Number(node.startIndex),end=Number(node.endIndex);if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start)continue;if(end-start>20000)throw Error('source_limit');
   let text='',position=start;for(const run of node.paragraph.elements??[]){const at=Number(run.startIndex);if(!Number.isSafeInteger(at)||at<position||!Number.isSafeInteger(run.endIndex)||run.endIndex<at||run.endIndex>end)throw Error('google_response');text+='\uFFFC'.repeat(Math.min(20000,at-position));const body=run.textRun?.content??'\uFFFC'.repeat(Math.max(0,Number(run.endIndex)-at));text+=body;position=Number(run.endIndex);}
   out.push({id:`doc:${tabId??'body'}:${counter.n++}`,text:bounded(text,20000),kind:'doc',startIndex:start,endIndex:end,...(tabId?{tabId}:{}),editable:true});
  }
  for(const row of node.table?.tableRows??[])for(const cell of row.tableCells??[])collectDocTargets(cell.content,out,tabId,counter);
  if(node.tableOfContents?.content)collectDocTargets(node.tableOfContents.content,out,tabId,counter);
 }
}
export async function readFeedbackSnapshot(api:FeedbackGoogleApi,fileId:string,mimeType:string):Promise<FeedbackSnapshot>{
 id(fileId);const targets:FeedbackTarget[]=[];
 if(mimeType===FEEDBACK_SLIDES){
  const value=await api.json(`https://slides.googleapis.com/v1/presentations/${fileId}?fields=presentationId,revisionId,slides(objectId,pageElements(objectId,shape(text(textElements(textRun(content)))),elementGroup),slideProperties(notesPage(objectId,pageElements(objectId,shape(text(textElements(textRun(content))))),notesProperties(speakerNotesObjectId))))`);
  if(value.presentationId!==fileId||!Array.isArray(value.slides))throw Error('google_response');
  value.slides.forEach((slide:any,i:number)=>{collectShapeTargets(slide.pageElements,targets,i+1,slide.objectId,'slide');const notes=slide.slideProperties?.notesPage;collectShapeTargets(notes?.pageElements,targets,i+1,notes?.objectId,'notes',slide.slideProperties?.notesProperties?.speakerNotesObjectId??notes?.notesProperties?.speakerNotesObjectId);});
  return {...ensureSnapshot(fileId,mimeType,value.revisionId,targets),pageCount:value.slides.length};
 }
 if(mimeType===FEEDBACK_DOC){
  const value=await api.json(`https://docs.googleapis.com/v1/documents/${fileId}?includeTabsContent=true`);if(value.documentId!==fileId)throw Error('google_response');
  const tabs=(items:any[])=>{for(const tab of items){const tabId=tab.tabProperties?.tabId;if(typeof tabId!=='string')throw Error('google_response');collectDocTargets(tab.documentTab?.body?.content,targets,tabId);tabs(tab.childTabs??[]);}};
  if(value.tabs?.length)tabs(value.tabs);else collectDocTargets(value.body?.content,targets);
  return ensureSnapshot(fileId,mimeType,value.revisionId,targets);
 }
 if(mimeType===FEEDBACK_SHEET){
  const value=await api.json(`https://sheets.googleapis.com/v4/spreadsheets/${fileId}?fields=spreadsheetId,sheets(properties(sheetId,title))`);if(value.spreadsheetId!==fileId||!Array.isArray(value.sheets)||value.sheets.length>30)throw Error('source_limit');
  for(const sheet of value.sheets){const title=bounded(sheet.properties?.title,200);const range=`'${title.replace(/'/g,"''")}'!A1:Z100`;const values=await api.json(`https://sheets.googleapis.com/v4/spreadsheets/${fileId}/values/${encodeURIComponent(range)}`);for(const[row,cells]of (values.values??[]).entries())for(const[col,text]of cells.entries())if(text!==''&&text!=null)targets.push({id:`cell:${sheet.properties.sheetId}:${row}:${col}`,text:bounded(String(text),4000),kind:'cell',editable:false});}
  return ensureSnapshot(fileId,mimeType,sha(targets),targets);
 }
 throw Error('unsupported_context');
}
// Check the whole target so a substring edit cannot split a decimal or rename part of a formula.
export function preservesFeedbackMath(before:string,after:string):boolean {
 const tokenPatterns=[
  /\\[A-Za-z]+/, /\p{Nd}+(?:[.,]\p{Nd}+)?%?/u,
  /[A-Z]{2,}/, /[A-Za-z]+(?=\s*[\p{Sm}\d(+*/^_-])/u,
  /(?<=[\d({\p{Sm}])[A-Za-z]+/u, /(?<![A-Za-z])[A-Za-z](?![A-Za-z])/,
  /(?<=[\dA-Za-z])\s*[:,;]\s*(?=[\dA-Za-z])/,
  /[\p{Script=Greek}\p{Sm}\p{No}+*/^_%()[\]{}−×÷°·′″-]/u
 ];
 const notation=new RegExp(tokenPatterns.map(pattern=>pattern.source).join('|'),'gu');
 const tokens=(text:string)=>(text.match(notation)??[]).map(token=>token.trim());
 return JSON.stringify(tokens(before))===JSON.stringify(tokens(after));
}
function replacement(text:string,patch:FeedbackPatch,offset?:number){
 if(!patch.oldText||patch.oldText===patch.newText||patch.oldText.length>2000||!patch.newText||patch.newText.length>2000||/[\r\n\u0000-\u001f\uFFFC]/.test(patch.oldText+patch.newText))throw Error('feedback_patch');
 const at=offset??text.indexOf(patch.oldText);
 if(at<0||(offset===undefined?text.indexOf(patch.oldText,at+1)>=0:text.slice(at,at+patch.oldText.length)!==patch.oldText))throw Error('conflict');
 const revised=text.slice(0,at)+patch.newText+text.slice(at+patch.oldText.length);
 if(!preservesFeedbackMath(text,revised))throw Error('feedback_patch');
 return{at,text:revised};
}
function patchEdits(snapshot:FeedbackSnapshot,patches:FeedbackPatch[],restoreFrom?:FeedbackSnapshot){
 if(!Array.isArray(patches)||!patches.length||patches.length>20||new Set(patches.map(p=>p.targetId)).size!==patches.length||snapshot.mimeType===FEEDBACK_SHEET)throw Error('feedback_patch');
 const expected=new Map(snapshot.targets.map(t=>[t.id,t.text]));
 const edits=patches.map(patch=>{
  const target=snapshot.targets.find(t=>t.id===patch.targetId);if(!target?.editable)throw Error('feedback_patch');
  const original=restoreFrom?.targets.find(t=>t.id===patch.targetId);
  if(restoreFrom&&!original)throw Error('feedback_patch');
  const at=original?replacement(original.text,{...patch,oldText:patch.newText,newText:patch.oldText}).at:undefined;
  const edit=replacement(target.text,patch,at);
  expected.set(patch.targetId,edit.text);
  return {patch,target,at:edit.at};
 });
 return {expected,edits};
}
function matchesPatchText(snapshot:FeedbackSnapshot,expected:Map<string,string>){
 return snapshot.targets.length===expected.size&&snapshot.targets.every(t=>t.text===expected.get(t.id));
}
export function feedbackPatchState(before:FeedbackSnapshot,current:FeedbackSnapshot,patches:FeedbackPatch[]){
 if(current.fileId!==before.fileId||current.mimeType!==before.mimeType)return 'conflict';
 if(current.revision===before.revision&&current.contentHash===before.contentHash)return 'original';
 return matchesPatchText(current,patchEdits(before,patches).expected)?'applied':'conflict';
}
export async function applyFeedbackPatches(api:FeedbackGoogleApi,snapshot:FeedbackSnapshot,patches:FeedbackPatch[],beforeWrite?:()=>void,restoreFrom?:FeedbackSnapshot):Promise<FeedbackSnapshot>{
 const {expected,edits}=patchEdits(snapshot,patches,restoreFrom);
 const current=await readFeedbackSnapshot(api,snapshot.fileId,snapshot.mimeType);
 // The worker reconciles forward edits against its durable journal before asking to write.
 if((!beforeWrite||restoreFrom)&&current.contentHash!==snapshot.contentHash&&matchesPatchText(current,expected))return current;
 if(current.revision!==snapshot.revision||current.contentHash!==snapshot.contentHash)throw Error('conflict');
 const requests:object[]=[];
 const ordered=edits.sort((a,b)=>(b.target.startIndex??0)-(a.target.startIndex??0));
 for(const {patch,target,at}of ordered){
  if(snapshot.mimeType===FEEDBACK_SLIDES){requests.push({deleteText:{objectId:target.objectId,textRange:{type:'FIXED_RANGE',startIndex:at,endIndex:at+patch.oldText.length}}},{insertText:{objectId:target.objectId,text:patch.newText,insertionIndex:at}});}
  else {const start=target.startIndex!+at,tab=target.tabId?{tabId:target.tabId}:{};requests.push({deleteContentRange:{range:{startIndex:start,endIndex:start+patch.oldText.length,...tab}}},{insertText:{location:{index:start,...tab},text:patch.newText}});}
 }
 const base=snapshot.mimeType===FEEDBACK_SLIDES?'https://slides.googleapis.com/v1/presentations/':'https://docs.googleapis.com/v1/documents/';
 beforeWrite?.();
 await api.json(`${base}${snapshot.fileId}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({writeControl:{requiredRevisionId:snapshot.revision},requests})});
 const after=await readFeedbackSnapshot(api,snapshot.fileId,snapshot.mimeType);
 if(!matchesPatchText(after,expected))throw Error('conflict');
 return after;
}
const reviewTitle='Learning Reviews',feedbackTitle='Learning Feedback';
const reviewHeaders=['file_id','קובץ','סוג','גרסה','מצב','סיכום','בדיקה','עודכן','פעולה'];
const feedbackHeaders=['feedback_id','קובץ','מיקום','משוב','מצב','הצעת תיקון','אימות'];
const commands:Record<string,FeedbackCommand>={ready:'ready',accept:'accept',changes:'changes','accept-policy':'accept-policy','retry-replay':'retry-replay','בדיקה חוזרת':'retry-replay','מוכן לסוכן':'ready','אישור':'accept','לתקן שוב':'changes','אישור כלל להמשך':'accept-policy','revoke-policy':'revoke-policy','ביטול כלל להמשך':'revoke-policy'};
const reviewTokenPattern='[1-9]\\d*\\.[1-9]\\d*(?:\\.(?:r[a-f0-9]{16}|pending|p[1-9]\\d*))?';
const reviewTokenFormat=new RegExp(`^${reviewTokenPattern}$`);
const reviewCommandFormat=new RegExp(`^(.*?) · בדיקה (${reviewTokenPattern})$`);
function commandFor(raw:string):{command:FeedbackCommand;reviewToken:string}|undefined{
 const value=raw.trim();if(value==='ready'||value==='מוכן לסוכן')return{command:'ready',reviewToken:''};
 const match=value.match(reviewCommandFormat);if(!match||!Object.hasOwn(commands,match[1]))return;
 const command=commands[match[1]];if(command==='ready')return;return{command,reviewToken:match[2]};
}
function commandChoices(token:unknown,kind?:string,retryReplay=false){
 const value=String(token??''),valid=reviewTokenFormat.test(value);
 if(kind==='policy'){if(!valid)throw Error('conflict');return[`ביטול כלל להמשך · בדיקה ${value}`];}
 if(!valid)return ['מוכן לסוכן'];
 const pending=/\.(?:pending|p[1-9]\d*)$/.test(value);
 const actions=['אישור','לתקן שוב',...(!pending?['אישור כלל להמשך']:[]),...(retryReplay?['בדיקה חוזרת']:[]),'ביטול כלל להמשך'];
 return ['מוכן לסוכן',...actions.map(command=>`${command} · בדיקה ${value}`)];
}
function validationRequest(sheetId:number,startRowIndex:number,endRowIndex:number,choices:string[]){return{setDataValidation:{range:{sheetId,startRowIndex,endRowIndex,startColumnIndex:8,endColumnIndex:9},rule:{condition:{type:'ONE_OF_LIST',values:choices.map(userEnteredValue=>({userEnteredValue}))},strict:true,showCustomUi:true}}};}

function stringCell(value:unknown){const text=String(value??'');if(text.length>49000)throw Error('source_limit');return{userEnteredValue:{stringValue:text}};}
function indexUrl(indexId:string){return `https://sheets.googleapis.com/v4/spreadsheets/${id(indexId)}`;}
export async function syncFeedbackSheet(api:FeedbackGoogleApi,indexId:string,artifacts:FeedbackArtifactRow[],feedback:FeedbackItemRow[]):Promise<{commands:FeedbackSheetCommand[];sheetId:number}>{
 if(artifacts.length>10000||feedback.length>30000||new Set(artifacts.map(a=>a.fileId)).size!==artifacts.length||new Set(feedback.map(f=>String(f.id))).size!==feedback.length)throw Error('source_limit');
 const base=indexUrl(indexId);const metadata=await api.json(`${base}?fields=spreadsheetId,sheets(properties,developerMetadata)`);if(!Array.isArray(metadata.sheets))throw Error('google_response');
 const used=new Set<number>(metadata.sheets.map((s:any)=>s.properties.sheetId));let next=1;const selected:any[]=[];
 for(const [role,title,headers]of [['reviews',reviewTitle,reviewHeaders],['feedback',feedbackTitle,feedbackHeaders]] as const){
  const mark=`${api.scope}:learning-feedback:${role}`;const owned=metadata.sheets.filter((s:any)=>s.developerMetadata?.some((d:any)=>d.metadataKey==='meaLearningFeedback'&&d.metadataValue===mark));if(owned.length>1)throw Error('conflict');
  let sheet=owned[0];if(!sheet){if(metadata.sheets.some((s:any)=>s.properties.title===title))throw Error('conflict');while(used.has(next))next++;used.add(next);sheet={properties:{sheetId:next,title,gridProperties:{rowCount:1000,columnCount:15}}};
   const requests:object[]=[{addSheet:{properties:{...sheet.properties,rightToLeft:true,gridProperties:{rowCount:1000,columnCount:15,frozenRowCount:1}}}},{createDeveloperMetadata:{developerMetadata:{metadataKey:'meaLearningFeedback',metadataValue:mark,visibility:'DOCUMENT',location:{sheetId:next}}}},{updateCells:{start:{sheetId:next,rowIndex:0,columnIndex:0},rows:[{values:headers.map(stringCell)}],fields:'userEnteredValue'}}];
   requests.push({updateDimensionProperties:{range:{sheetId:next,dimension:'COLUMNS',startIndex:0,endIndex:1},properties:{hiddenByUser:true},fields:'hiddenByUser'}},{repeatCell:{range:{sheetId:next,startRowIndex:0,endRowIndex:1},cell:{userEnteredFormat:{backgroundColor:{red:.04,green:.18,blue:.32},textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}}},fields:'userEnteredFormat'}},{updateDimensionProperties:{range:{sheetId:next,dimension:'COLUMNS',startIndex:1,endIndex:2},properties:{pixelSize:240},fields:'pixelSize'}});
   if(role==='reviews')requests.push(validationRequest(next,1,1000,commandChoices(null)));
   await api.json(`${base}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests})});
  }
  if(sheet.properties.title!==title)throw Error('conflict');selected.push(sheet);
 }
 const output:FeedbackSheetCommand[]=[];
 const byArtifact=new Map(artifacts.map(a=>[a.fileId,a]));const byFeedback=new Map(feedback.map(f=>[String(f.id),f]));
 const stateLabel=(value:string)=>({'collecting':'איסוף משוב','queued':'ממתין לסוכן','working':'בבדיקה','awaiting-review':'ממתין לאישור','awaiting_human':'ממתין לאישור','accepted':'אושר','blocked':'נדרש טיפול','new':'חדש','applied':'יושם','failed':'נכשל','revoked':'בוטל'} as Record<string,string>)[value]??value;
 for(const [n,rows,columns]of [[0,artifacts.map(a=>[a.fileId,a.title,a.kind,a.sourceVersion,stateLabel(a.state),a.summary??'',a.runId??'',a.updatedAt??'']),8],[1,feedback.map(f=>[String(f.id),byArtifact.get(f.fileId)?.title??f.fileId,f.location??'',f.content,stateLabel(f.state),f.proposal??'',f.verification??'']),7]] as const){
  const sheet=selected[n],title=n===0?reviewTitle:feedbackTitle;const value=await api.json(`${base}/values/${encodeURIComponent(`'${title}'!A:O`)}?valueRenderOption=UNFORMATTED_VALUE`);const existing:any[][]=value.values??[];if(!Array.isArray(existing)||existing.length>40000)throw Error('source_limit');
  const byId=new Map<string,number>();existing.slice(1).forEach((r,i)=>{if(r[0]!=null&&r[0]!==''){const key=String(r[0]);if(byId.has(key))throw Error('conflict');byId.set(key,i+1);}});
  const updates:object[]=[];let appendAt=Math.max(1,existing.length);
  for(const row of rows){const key=String(row[0]);const at=byId.get(key)??appendAt++;byId.set(key,at);if(n===0&&commandFor(String(existing[at]?.[8]??''))&&commandFor(String(existing[at]?.[8]??''))?.command!=='ready')continue;if(row.every((v,i)=>String(existing[at]?.[i]??'')===String(v??'')))continue;if(n===0)updates.push(validationRequest(sheet.properties.sheetId,at,at+1,commandChoices(row[6],byArtifact.get(key)?.kind,byArtifact.get(key)?.retryReplay)));const cells:any[]=row.map(stringCell);const linked=n===0?byArtifact.get(key):byArtifact.get(byFeedback.get(key)!.fileId);if(linked){const link=linked.url??`https://drive.google.com/file/d/${id(linked.fileId)}/view`;const parsed=new URL(link);if(parsed.protocol!=='https:'||!['docs.google.com','drive.google.com'].includes(parsed.hostname)||parsed.username||parsed.password)throw Error('conflict');cells[1].userEnteredFormat={textFormat:{link:{uri:link}}};}updates.push({updateCells:{start:{sheetId:sheet.properties.sheetId,rowIndex:at,columnIndex:0},rows:[{values:cells}],fields:'userEnteredValue,userEnteredFormat.textFormat.link'}});}
  const needed=Math.max(sheet.properties.gridProperties?.rowCount??1000,appendAt+1);if(needed>(sheet.properties.gridProperties?.rowCount??1000))updates.unshift({updateSheetProperties:{properties:{sheetId:sheet.properties.sheetId,gridProperties:{rowCount:needed}},fields:'gridProperties.rowCount'}});
  // A pending action freezes its displayed proposal token; never retarget an old approval.
  // Other updates stop before the human command column and never clear omitted rows.
  if(updates.length){if(JSON.stringify(updates).length>1800000)throw Error('source_limit');await api.json(`${base}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests:updates})});}
  if(n===0){const known=new Set(artifacts.map(a=>a.fileId));for(const [row,values]of existing.entries()){if(!row||!known.has(String(values[0])))continue;const raw=String(values[8]??'');const parsed=commandFor(raw);if(parsed)output.push({fileId:String(values[0]),command:parsed.command,value:raw,reviewToken:parsed.reviewToken,row,sheetId:sheet.properties.sheetId});}}
  void columns;
 }
 return{commands:output,sheetId:selected[0].properties.sheetId};
}
export interface RuleSheetRow {runId:number;sourceFileId:string;text:string;level:string;scope:string;target:string;artifactType:string;evidence:number;replay:string;status:string;command?:{command:'accept-policy'|'revoke-policy';token:string}}
export interface QualitySheetRow {scope:string;title:string;reviewed:number;firstPass:{passed:number;of:number}|null;findings:number|null;ruleSet:string|null}
// The command stays in column I, where validation and compare-and-clear acknowledgements expect it.
const ruleTitle='כללים מוצעים',qualityTitle='איכות';
const ruleHeaders=['מזהה','כלל','רמה','תחולה','יעד','סוג חומר','ראיות','בדיקת שחזור','פעולה','מצב'];
const qualityHeaders=['תחולה','נושא','שיעורים שנבדקו','אישור בבדיקה ראשונה','ממצאי בדיקה','סט כללים פעיל'];
const ruleChoiceLabels={'accept-policy':'אישור כלל להמשך','revoke-policy':'ביטול כלל להמשך'} as const;
const post=(body:unknown)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
async function managedTab(api:FeedbackGoogleApi,base:string,sheets:any[],role:string,title:string,headers:string[],setup:(sheetId:number)=>object[]){
 const mark=`${api.scope}:learning-feedback:${role}`;
 const owned=sheets.filter((s:any)=>s.developerMetadata?.some((d:any)=>d.metadataKey==='meaLearningFeedback'&&d.metadataValue===mark));
 if(owned.length>1)throw Error('conflict');
 if(owned[0]){if(owned[0].properties.title!==title)throw Error('conflict');return owned[0];}
 if(sheets.some((s:any)=>s.properties.title===title))throw Error('conflict');
 const used=new Set(sheets.map((s:any)=>s.properties.sheetId));let sheetId=1;while(used.has(sheetId))sheetId++;
 const sheet={properties:{sheetId,title,rightToLeft:true,gridProperties:{rowCount:1000,columnCount:15,frozenRowCount:1}}};
 await api.json(`${base}:batchUpdate`,post({requests:[{addSheet:{properties:sheet.properties}},{createDeveloperMetadata:{developerMetadata:{metadataKey:'meaLearningFeedback',metadataValue:mark,visibility:'DOCUMENT',location:{sheetId}}}},{updateCells:{start:{sheetId,rowIndex:0,columnIndex:0},rows:[{values:headers.map(stringCell)}],fields:'userEnteredValue'}},{repeatCell:{range:{sheetId,startRowIndex:0,endRowIndex:1},cell:{userEnteredFormat:{backgroundColor:{red:.04,green:.18,blue:.32},textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}}}},fields:'userEnteredFormat'}},{updateDimensionProperties:{range:{sheetId,dimension:'COLUMNS',startIndex:1,endIndex:2},properties:{pixelSize:360},fields:'pixelSize'}},...setup(sheetId)]}));
 sheets.push(sheet);return sheet;
}
async function tabValues(api:FeedbackGoogleApi,base:string,title:string):Promise<any[][]>{
 const value=await api.json(`${base}/values/${encodeURIComponent(`'${title}'!A:O`)}?valueRenderOption=UNFORMATTED_VALUE`);
 const rows=value.values??[];if(!Array.isArray(rows)||rows.length>40000)throw Error('source_limit');return rows;
}
const cellsMatch=(actual:any[]|undefined,expected:Array<string|undefined>)=>expected.every((v,i)=>v===undefined||String(actual?.[i]??'')===v);
async function writeVerified(api:FeedbackGoogleApi,base:string,sheet:any,title:string,needed:number,requests:object[],expected:Map<number,Array<string|undefined>>){
 if(!requests.length)return;
 if(needed>(sheet.properties.gridProperties?.rowCount??1000))requests.unshift({updateSheetProperties:{properties:{sheetId:sheet.properties.sheetId,gridProperties:{rowCount:needed}},fields:'gridProperties.rowCount'}});
 if(JSON.stringify(requests).length>1800000)throw Error('source_limit');
 await api.json(`${base}:batchUpdate`,post({requests}));
 const after=await tabValues(api,base,title);
 for(const[row,cells]of expected)if(!cellsMatch(after[row],cells))throw Error('conflict');
}
/** Proposed, active and revoked rules, with only the existing owner commands in the action cell. */
async function syncRuleTab(api:FeedbackGoogleApi,base:string,sheet:any,rules:RuleSheetRow[]):Promise<FeedbackSheetCommand[]>{
 const sheetId=sheet.properties.sheetId,existing=await tabValues(api,base,ruleTitle);
 const byKey=new Map<string,number>();existing.forEach((r,i)=>{if(i&&r[0]){if(byKey.has(String(r[0])))throw Error('conflict');byKey.set(String(r[0]),i);}});
 const requests:object[]=[],expected=new Map<number,Array<string|undefined>>(),commands:FeedbackSheetCommand[]=[],listed=new Set<string>();
 let appendAt=Math.max(1,existing.length);
 const cells=(row:number,column:number,values:string[])=>({updateCells:{start:{sheetId,rowIndex:row,columnIndex:column},rows:[{values:values.map(stringCell)}],fields:'userEnteredValue'}});
 const choose=(row:number,action?:RuleSheetRow['command'])=>{
  const range={sheetId,startRowIndex:row,endRowIndex:row+1,startColumnIndex:8,endColumnIndex:9};
  if(!action)return {setDataValidation:{range}};
  const value=`${ruleChoiceLabels[action.command]} · בדיקה ${action.token}`;
  if(action.command==='revoke-policy')return validationRequest(sheetId,row,row+1,[value]);
  return {setDataValidation:{range,rule:{
   condition:{type:'BOOLEAN',values:[{userEnteredValue:value}]},strict:true,showCustomUi:true,
   inputMessage:`לאישור יש להוסיף הערת בעלים בגיליון: accept-policy ${action.token}`,
  }}};
 };
 for(const rule of rules){
  const key=`rule:${rule.runId}`;listed.add(key);
  const at=byKey.get(key)??appendAt++,old=existing[at],raw=String(old?.[8]??''),pending=commandFor(raw);
  if(pending&&pending.command!=='ready'){
   // Both rule commands are routed by what was typed, so a row that has moved on still gets acknowledged.
   if(pending.command==='accept-policy'||pending.command==='revoke-policy')commands.push({fileId:pending.command==='accept-policy'?rule.sourceFileId:`policy:${rule.runId}`,command:pending.command,value:raw,reviewToken:pending.reviewToken,row:at,sheetId});
   continue;
  }
  const before=[key,rule.text,rule.level,rule.scope,rule.target,rule.artifactType,String(rule.evidence),rule.replay];
  if(cellsMatch(old,[...before,undefined,rule.status]))continue;
  requests.push(cells(at,0,before),cells(at,9,[rule.status]),choose(at,rule.command));
  expected.set(at,[...before,undefined,rule.status]);
 }
 const inactive='ההצעה אינה בתוקף';
 for(const[key,at]of byKey)if(!listed.has(key)&&String(existing[at][9]??'')!==inactive){
  requests.push(cells(at,9,[inactive]),choose(at));expected.set(at,[key,...Array(8).fill(undefined),inactive]);
 }
 await writeVerified(api,base,sheet,ruleTitle,appendAt+1,requests,expected);
 return commands;
}
/** Server-owned: every sync replaces the whole table, and unknown values stay visibly unknown. */
async function syncQualityTab(api:FeedbackGoogleApi,base:string,sheet:any,quality:QualitySheetRow[]){
 const existing=await tabValues(api,base,qualityTitle),width=qualityHeaders.length;
 const rows=[qualityHeaders,...quality.map(q=>[q.scope,q.title,String(q.reviewed),q.firstPass?`${Math.round(q.firstPass.passed*100/q.firstPass.of)}% (${q.firstPass.passed}/${q.firstPass.of})`:'—',q.findings===null?'—':String(q.findings),q.ruleSet??'—'])];
 const total=Math.max(rows.length,existing.length),expected=new Map<number,string[]>();
 for(let i=0;i<total;i++)expected.set(i,rows[i]??Array(width).fill(''));
 if([...expected].every(([i,cells])=>cellsMatch(existing[i],cells)))return;
 const sheetId=sheet.properties.sheetId,gridRows=Math.max(total,sheet.properties.gridProperties?.rowCount??1000);
 await writeVerified(api,base,sheet,qualityTitle,total,[{updateCells:{range:{sheetId,startRowIndex:0,endRowIndex:gridRows,startColumnIndex:0,endColumnIndex:width},rows:rows.map(row=>({values:row.map(stringCell)})),fields:'userEnteredValue'}}],expected);
}
export async function syncControlSheet(api:FeedbackGoogleApi,indexId:string,rules:RuleSheetRow[],quality:QualitySheetRow[]):Promise<{commands:FeedbackSheetCommand[]}>{
 if(rules.length>5000||quality.length>2000||new Set(rules.map(r=>r.runId)).size!==rules.length)throw Error('source_limit');
 const base=indexUrl(indexId),metadata=await api.json(`${base}?fields=spreadsheetId,sheets(properties,developerMetadata)`);if(!Array.isArray(metadata.sheets))throw Error('google_response');
 const ruleSheet=await managedTab(api,base,metadata.sheets,'rules',ruleTitle,ruleHeaders,sheetId=>[{updateDimensionProperties:{range:{sheetId,dimension:'COLUMNS',startIndex:0,endIndex:1},properties:{hiddenByUser:true},fields:'hiddenByUser'}}]);
 const qualitySheet=await managedTab(api,base,metadata.sheets,'quality',qualityTitle,qualityHeaders,sheetId=>[{addProtectedRange:{protectedRange:{range:{sheetId},warningOnly:false,editors:{domainUsersCanEdit:false},description:'מתעדכן אוטומטית'}}}]);
 const commands=await syncRuleTab(api,base,ruleSheet,rules);
 // A readback problem on the metrics must not discard owner commands already observed.
 try{await syncQualityTab(api,base,qualitySheet,quality);}catch(e){if(!commands.length)throw e;}
 return{commands};
}
export interface GuideParagraph {text:string;style:'TITLE'|'HEADING_1'|'HEADING_2'|'HEADING_3'|'NORMAL_TEXT'}
/** Stricter than other review files: every reader must be the owner or a named active tutor. */
export async function verifyGuideSharing(api:FeedbackGoogleApi,fileId:string,ownerEmail:string,tutorEmails:readonly string[]){
 const owner=ownerEmail.toLowerCase(),allowed=new Set([owner,...tutorEmails.map(email=>email.toLowerCase())]);
 const permissions=await paged(api,`${DRIVE}/${id(fileId)}/permissions?pageSize=100&includePermissionsForView=published&fields=nextPageToken,permissions(type,emailAddress,role,view)`,'permissions',1000);
 if(!permissions.some(p=>p?.type==='user'&&p.role==='owner'&&p.emailAddress?.toLowerCase()===owner)||
    permissions.some(p=>p?.type!=='user'||p.view||typeof p.emailAddress!=='string'||!allowed.has(p.emailAddress.toLowerCase())))throw Error('privacy');
}
export async function verifyGuideDoc(api:FeedbackGoogleApi,fileId:string,parentId:string,ownerEmail:string,tutorEmails:readonly string[]){
 const file=await api.json(`${DRIVE}/${id(fileId)}?fields=id,mimeType,parents,owners(emailAddress),permissions(type,emailAddress),trashed,appProperties`);
 privateFile(file,ownerEmail);
 const allowed=new Set([ownerEmail,...tutorEmails].map(email=>email.toLowerCase()));
 if(file.permissions.some((p:any)=>p.type!=='user'||typeof p.emailAddress!=='string'||!allowed.has(p.emailAddress.toLowerCase())))throw Error('privacy');
 if(file.id!==fileId||file.mimeType!==FEEDBACK_DOC||!file.parents?.includes(id(parentId))||file.appProperties?.meaCentralScope!==api.scope)throw Error('conflict');
 await verifyGuideSharing(api,fileId,ownerEmail,tutorEmails);
}
async function readGuide(api:FeedbackGoogleApi,fileId:string){
 const value=await api.json(`https://docs.googleapis.com/v1/documents/${id(fileId)}?fields=documentId,revisionId,body(content(startIndex,endIndex,sectionBreak,table(rows),tableOfContents(content(startIndex)),paragraph(paragraphStyle(namedStyleType),elements(textRun(content)))))`);
 if(value.documentId!==fileId||typeof value.revisionId!=='string'||!value.revisionId||!Array.isArray(value.body?.content)||value.body.content.length>5000)throw Error('google_response');
 const content=value.body.content.filter((node:any,i:number)=>!(i===0&&node.sectionBreak));
 const paragraphs=content.map((node:any)=>({start:Number(node.startIndex),end:Number(node.endIndex),style:node.paragraph?.paragraphStyle?.namedStyleType??'NORMAL_TEXT',text:node.paragraph?String((node.paragraph.elements??[]).map((e:any)=>e.textRun?.content??'\uFFFC').join('')).replace(/\n$/,''):'\uFFFC',plain:Boolean(node.paragraph)}));
 if(!paragraphs.length||paragraphs.some((p:any)=>!Number.isSafeInteger(p.start)||!Number.isSafeInteger(p.end)||p.end<=p.start))throw Error('google_response');
 return{revision:value.revisionId as string,paragraphs:paragraphs as Array<GuideParagraph&{start:number;end:number;plain:boolean}>};
}
const sameParagraph=(a:GuideParagraph,b:GuideParagraph)=>a.text===b.text&&a.style===b.style;
/**
 * One-way regeneration. Only the changed middle is replaced, so comments on unchanged rules keep
 * their anchors; the write is bound to the revision that was read, then read back.
 */
export async function syncGuideDoc(api:FeedbackGoogleApi,fileId:string,paragraphs:GuideParagraph[],verify:()=>Promise<unknown>):Promise<{changed:boolean}>{
 if(!paragraphs.length||paragraphs.length>2000||JSON.stringify(paragraphs).length>400000||paragraphs.some(p=>!p.text||/[\r\n]/.test(p.text)))throw Error('source_limit');
 // The Doc's final newline cannot be removed, so the rendering ends with an empty paragraph.
 const desired:GuideParagraph[]=[...paragraphs,{text:'',style:'NORMAL_TEXT'}];
 const matches=(actual:GuideParagraph[])=>actual.length===desired.length&&actual.every((p,i)=>sameParagraph(p,desired[i]));
 await verify();
 const current=await readGuide(api,fileId),old=current.paragraphs;
 if(matches(old))return{changed:false};
 const plain=old.every(p=>p.plain),limit=plain?Math.min(old.length,desired.length):0;
 let head=0,tail=0;
 while(head<limit&&sameParagraph(old[head],desired[head]))head++;
 while(tail<limit-head&&sameParagraph(old[old.length-1-tail],desired[desired.length-1-tail]))tail++;
 const added=desired.slice(head,desired.length-tail),final=old.at(-1)!.end-1;
 let start:number,end:number,text:string,first:number;
 if(tail){start=old[head]?.start??final;end=old[old.length-tail].start;text=added.map(p=>p.text+'\n').join('');first=start;}
 else if(head<old.length&&added.length){start=old[head].start;end=final;text=added.map(p=>p.text).join('\n');first=start;}
 else if(head){start=old[head-1].end-1;end=final;text=added.map(p=>'\n'+p.text).join('');first=start+1;}
 else{start=old[0].start;end=final;text=added.map(p=>p.text).join('\n');first=start;}
 const requests:object[]=[];
 if(end>start)requests.push({deleteContentRange:{range:{startIndex:start,endIndex:end}}});
 if(text)requests.push({insertText:{location:{index:start},text}});
 if(head&&!tail&&!added.length&&end>start){
  requests.push({updateParagraphStyle:{range:{startIndex:old[head-1].start,endIndex:start+1},paragraphStyle:{namedStyleType:desired[head-1].style,direction:'RIGHT_TO_LEFT'},fields:'namedStyleType,direction'}});
 }
 for(const p of added){requests.push({updateParagraphStyle:{range:{startIndex:first,endIndex:first+p.text.length+1},paragraphStyle:{namedStyleType:p.style,direction:'RIGHT_TO_LEFT'},fields:'namedStyleType,direction'}});first+=p.text.length+1;}
 await verify();
 await api.json(`https://docs.googleapis.com/v1/documents/${fileId}:batchUpdate`,post({writeControl:{requiredRevisionId:current.revision},requests}));
 if(!matches((await readGuide(api,fileId)).paragraphs))throw Error('conflict');
 return{changed:true};
}
/** Compare-and-clear on Google's server, so a different newly entered action survives. */
export async function ackFeedbackCommand(api:FeedbackGoogleApi,indexId:string,observed:{sheetId:number;row:number;value:string}){
 if(!Number.isSafeInteger(observed.sheetId)||observed.sheetId<0||!Number.isSafeInteger(observed.row)||observed.row<1||!commandFor(observed.value))throw Error('conflict');
 await api.json(`${indexUrl(indexId)}:batchUpdate`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requests:[{findReplace:{range:{sheetId:observed.sheetId,startRowIndex:observed.row,endRowIndex:observed.row+1,startColumnIndex:8,endColumnIndex:9},find:observed.value,replacement:'',matchEntireCell:true,matchCase:true,searchByRegex:false,includeFormulas:false}}]})});
}
export async function appendReplyOnce(api:FeedbackGoogleApi,fileId:string,commentId:string,runId:string,content:string,options:{resolve?:boolean;beforeSend?:()=>Promise<void>}={}):Promise<string>{
 id(fileId);threadId(commentId);if(!/^[\w.-]{1,120}$/.test(runId)||!content||content.length>6000)throw Error('feedback_reply');
 const marker=`[MeaBeclick agent ${runId}]`;
 const base=`${DRIVE}/${fileId}/comments/${commentId}/replies`;
 const existing=await paged(api,`${base}?includeDeleted=true&pageSize=100&fields=nextPageToken,replies(id,content,author(me),deleted,action)`,'replies',500);
 const same=existing.find(r=>!r.deleted&&r.author?.me===true&&r.content?.startsWith(marker));if(same)return threadId(same.id);
 const result=await api.json(`${base}?fields=id`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:marker+'\n'+content,...(options.resolve?{action:'resolve'}:{})})},options.beforeSend);
 return threadId(result.id);
}

export interface FeedbackEvidenceImage {name:string;path:string;sha256:string}
export interface FeedbackEvidenceDependencies {fetch?:typeof fetch;renderPdf?:(pdf:Buffer,directory:string)=>Promise<{pages:number;images:Buffer[]}>}
async function binary(response:Response,limit:number):Promise<Buffer>{
 if(!response.ok||!response.body)throw Error('review_evidence');
 const length=Number(response.headers.get('content-length'));if(length>limit)throw Error('source_limit');
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>limit){await reader.cancel();throw Error('source_limit');}chunks.push(part.value);}}finally{reader.releaseLock();}
 return Buffer.concat(chunks);
}
async function renderNativePdf(pdf:Buffer,directory:string):Promise<{pages:number;images:Buffer[]}>{
 const file=path.join(directory,'native.pdf');await writeFile(file,pdf,{mode:0o600,flag:'wx'});
 const run=promisify(execFile);let info:string;
 try{info=(await run('pdfinfo',[file],{timeout:15000,maxBuffer:128000})).stdout;}catch{throw Error('review_evidence');}
 const pages=Number(info.match(/^Pages:\s+(\d+)\s*$/m)?.[1]);if(!Number.isSafeInteger(pages)||pages<1||pages>12)throw Error('source_limit');
 try{await run('pdftoppm',['-png','-scale-to','1600','-f','1','-l',String(pages),file,path.join(directory,'render')],{timeout:90000,maxBuffer:128000});}catch{throw Error('review_evidence');}
 const files=(await readdir(directory)).filter(n=>/^render-\d+\.png$/.test(n)).sort((a,b)=>Number(a.match(/\d+/)![0])-Number(b.match(/\d+/)![0]));
 if(files.length!==pages)throw Error('review_evidence');
 return{pages,images:await Promise.all(files.map(async name=>{const file=path.join(directory,name);await chmod(file,0o600);return readFile(file);} ))};
}
/** Actual native output, with a revision fence around capture rather than a recreated storyboard. */
export async function feedbackVisualEvidence(api:FeedbackGoogleApi,snapshot:FeedbackSnapshot,directory:string,targetIds?:string[],deps:FeedbackEvidenceDependencies={}):Promise<FeedbackEvidenceImage[]>{
 if(!path.isAbsolute(directory))throw Error('review_evidence');
 const current=await readFeedbackSnapshot(api,snapshot.fileId,snapshot.mimeType);
 if(current.revision!==snapshot.revision||current.contentHash!==snapshot.contentHash)throw Error('conflict');
 await mkdir(directory,{recursive:true,mode:0o700});await chmod(directory,0o700);
 const output=await mkdtemp(path.join(directory,'native-evidence-'));await chmod(output,0o700);
 const images:FeedbackEvidenceImage[]=[];
 async function save(name:string,bytes:Buffer){
  if(bytes.length>15*1024*1024)throw Error('source_limit');let png:Buffer;
  try{png=await sharp(bytes,{limitInputPixels:40000000}).resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).png().toBuffer();}catch{throw Error('review_evidence');}
  const target=path.join(output,name+'.png');await writeFile(target,png,{mode:0o600,flag:'wx'});images.push({name,path:target,sha256:createHash('sha256').update(png).digest('hex')});
 }
 if(snapshot.mimeType===FEEDBACK_SLIDES){
  const pages=new Map<number,string>();for(const t of snapshot.targets)if(t.kind==='slide'&&t.slideNumber&&t.pageId)pages.set(t.slideNumber,t.pageId);
  if(!pages.size)throw Error('review_evidence');let selected:Array<[number,string]>;
  if(targetIds?.length){const numbers=new Set<number>();for(const targetId of targetIds){const t=snapshot.targets.find(t=>t.id===targetId);if(!t?.slideNumber)throw Error('feedback_patch');numbers.add(t.slideNumber);}selected=[...pages].filter(([n])=>numbers.has(n));if(selected.length!==numbers.size||selected.length>20)throw Error('source_limit');}
  else selected=[...pages].slice(0,20);
  for(const[number,pageId]of selected){
   const thumbnail=await api.json(`https://slides.googleapis.com/v1/presentations/${id(snapshot.fileId)}/pages/${encodeURIComponent(pageId)}/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE`);
   let url:URL;try{url=new URL(thumbnail.contentUrl);}catch{throw Error('review_evidence');}
   if(url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||!(url.hostname==='googleusercontent.com'||url.hostname.endsWith('.googleusercontent.com')))throw Error('review_evidence');
   let response:Response;try{response=await(deps.fetch??fetch)(url,{redirect:'error',signal:AbortSignal.timeout(30000)});}catch{throw Error('review_evidence');}
   const total=snapshot.pageCount??Math.max(...snapshot.targets.map(t=>t.slideNumber??0));
   await save(`slide-${String(number).padStart(3,'0')}-of-${String(total).padStart(3,'0')}`,await binary(response,15*1024*1024));
  }
 }else if(snapshot.mimeType===FEEDBACK_DOC){
  if(!api.request)throw Error('api_setup');
  const response=await api.request(`${DRIVE}/${id(snapshot.fileId)}/export?mimeType=application%2Fpdf`);
  const pdf=await binary(response,10*1024*1024);const rendered=await(deps.renderPdf??renderNativePdf)(pdf,output);
  if(!Number.isSafeInteger(rendered.pages)||rendered.pages<1||rendered.pages>12||rendered.images.length!==rendered.pages)throw Error('source_limit');
  for(const[i,bytes]of rendered.images.entries())await save(`page-${String(i+1).padStart(3,'0')}-of-${String(rendered.pages).padStart(3,'0')}`,bytes);
 }else throw Error('unsupported_context');
 const after=await readFeedbackSnapshot(api,snapshot.fileId,snapshot.mimeType);
 if(after.revision!==snapshot.revision||after.contentHash!==snapshot.contentHash)throw Error('conflict');
 if(!images.length)throw Error('review_evidence');return images;
}
