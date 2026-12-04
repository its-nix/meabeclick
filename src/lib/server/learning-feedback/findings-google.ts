/** Drive boundary for reviewer-finding comments on the tutor-private native deck. */
import type {FeedbackGoogleApi} from './google.ts';
import {findingIdFromContent,type FindingAnchor} from './findings.ts';

const DRIVE='https://www.googleapis.com/drive/v3/files';
const fileId=(value:string)=>{if(typeof value!=='string'||!/^[-\w]{10,200}$/.test(value))throw Error('conflict');return value;};
const commentId=(value:unknown)=>{if(typeof value!=='string'||value.length>200||!/^[-\w]+(?:\.[-\w]+)*$/.test(value))throw Error('google_response');return value;};
export interface AgentFindingComment {id:string;content:string;me:boolean;deleted:boolean}

/** Only live markers written by the connected owner can reconcile a pending write. */
export async function listAgentFindingComments(api:FeedbackGoogleApi,file:string):Promise<AgentFindingComment[]>{
 fileId(file);let token='';const seen=new Set<string>(),rows:any[]=[];
 do{
  const url=new URL(`${DRIVE}/${file}/comments`);url.searchParams.set('includeDeleted','true');url.searchParams.set('pageSize','100');url.searchParams.set('fields','nextPageToken,comments(id,content,author(me),deleted)');
  if(token)url.searchParams.set('pageToken',token);
  const result=await api.json(String(url));if(!Array.isArray(result?.comments))throw Error('google_response');
  rows.push(...result.comments.filter((c:any)=>c.author?.me===true&&!c.deleted&&findingIdFromContent(c.content)));if(rows.length>1000||seen.size>=100)throw Error('source_limit');
  const next=result.nextPageToken??'';if(typeof next!=='string'||next.length>4096||next&&seen.has(next))throw Error('google_response');if(next)seen.add(next);token=next;
 }while(token);
 return rows.map(c=>({id:commentId(c.id),content:typeof c.content==='string'?c.content.slice(0,12000):'',me:c.author?.me===true,deleted:c.deleted===true}));
}

export class FindingWriteRejected extends Error {
 constructor(){super('feedback_comment_rejected');}
}
/** Slides editors may show API anchors as unanchored, so the body always names the slide too. */
export async function createFindingComment(api:FeedbackGoogleApi,file:string,content:string,anchor:FindingAnchor,beforeSend?:()=>Promise<void>):Promise<string>{
 fileId(file);if(typeof content!=='string'||!content.trim()||content.length>6000)throw Error('feedback_reply');
 const lines=[
  `https://docs.google.com/presentation/d/${file}/edit${anchor.kind==='slide'&&anchor.pageId?'#slide=id.'+encodeURIComponent(anchor.pageId):''}`,
  ...(anchor.quote?[`״${anchor.quote.slice(0,300)}״`]:[]),
 ];
 const body:Record<string,unknown>={content:lines.length?content.replace(/\n(?=\[MeaBeclick finding )|$/u,match=>'\n'+lines.join('\n')+match):content};
 if(anchor.kind==='slide'&&Number.isSafeInteger(anchor.slideNumber)&&anchor.slideNumber!>0){
  const page:Record<string,number>={p:anchor.slideNumber!-1};if(Number.isSafeInteger(anchor.pageCount)&&anchor.pageCount!>=anchor.slideNumber!)page.mp=anchor.pageCount!;
  body.anchor=JSON.stringify({r:'head',a:[{page}]});
 }
 if(anchor.quote)body.quotedFileContent={mimeType:'text/plain',value:anchor.quote.slice(0,300)};
 const url=`${DRIVE}/${file}/comments?fields=id`,init={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
 if(!api.request)return commentId((await api.json(url,init))?.id);
 let send=false;
 const response=await api.request(url,init,[400,401,403,404,429],async()=>{
  await beforeSend?.();send=true;
 }).catch(e=>{if(!send)throw new FindingWriteRejected();throw e;});
 if(!response.ok)throw new FindingWriteRejected();
 return commentId((await response.json())?.id);

}
