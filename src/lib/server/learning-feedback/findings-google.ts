/** Drive boundary for reviewer-finding comments on the tutor-private native deck. */
import type {FeedbackGoogleApi} from './google.ts';
import type {FindingAnchor} from './findings.ts';

const DRIVE='https://www.googleapis.com/drive/v3/files';
const fileId=(value:string)=>{if(typeof value!=='string'||!/^[-\w]{10,200}$/.test(value))throw Error('conflict');return value;};
const commentId=(value:unknown)=>{if(typeof value!=='string'||value.length>200||!/^[-\w]+(?:\.[-\w]+)*$/.test(value))throw Error('google_response');return value;};
export interface AgentFindingComment {id:string;content:string;me:boolean;deleted:boolean}

/** Every thread with its author flag, so a marker can be trusted only on the owner's own comments. */
export async function listAgentFindingComments(api:FeedbackGoogleApi,file:string):Promise<AgentFindingComment[]>{
 fileId(file);let token='';const seen=new Set<string>(),rows:any[]=[];
 do{
  const url=new URL(`${DRIVE}/${file}/comments`);url.searchParams.set('includeDeleted','true');url.searchParams.set('pageSize','100');url.searchParams.set('fields','nextPageToken,comments(id,content,author(me),deleted)');
  if(token)url.searchParams.set('pageToken',token);
  const result=await api.json(String(url));if(!Array.isArray(result?.comments))throw Error('google_response');
  rows.push(...result.comments);if(rows.length>1000)throw Error('source_limit');
  const next=result.nextPageToken??'';if(typeof next!=='string'||next.length>4096||next&&seen.has(next))throw Error('google_response');if(next)seen.add(next);token=next;
 }while(token);
 return rows.map(c=>({id:commentId(c.id),content:typeof c.content==='string'?c.content.slice(0,12000):'',me:c.author?.me===true,deleted:c.deleted===true}));
}

/** Slides editors may show API anchors as unanchored, so the body always names the slide too. */
export async function createFindingComment(api:FeedbackGoogleApi,file:string,content:string,anchor:FindingAnchor):Promise<string>{
 fileId(file);if(typeof content!=='string'||!content.trim()||content.length>6000)throw Error('feedback_reply');
 const body:Record<string,unknown>={content};
 if(anchor.kind==='slide'&&Number.isSafeInteger(anchor.slideNumber)&&anchor.slideNumber!>0){
  const page:Record<string,number>={p:anchor.slideNumber!-1};if(Number.isSafeInteger(anchor.pageCount)&&anchor.pageCount!>=anchor.slideNumber!)page.mp=anchor.pageCount!;
  body.anchor=JSON.stringify({r:'head',a:[{page}]});
 }
 if(anchor.quote)body.quotedFileContent={mimeType:'text/plain',value:anchor.quote.slice(0,300)};
 const result=await api.json(`${DRIVE}/${file}/comments?fields=id`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 return commentId(result?.id);
}
