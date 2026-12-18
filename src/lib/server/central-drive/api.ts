import {createHash,randomBytes} from 'node:crypto';
import {accessToken} from '../../../../server/drive/client.mjs';
import type {LearningGoogleConfig} from '../learning-google.ts';
import type {CentralArtifact,CentralStudent} from './source.ts';

export interface CentralAccess {config:LearningGoogleConfig['workspace'];credentials:{clientId:string;clientSecret:string;refreshToken:string};epoch:string;assertCurrent:()=>void;signal?:AbortSignal}
export interface CentralFile {id:string;name:string;mimeType:string;parents?:string[];owners?:Array<{emailAddress:string}>;permissions?:Array<{type:string}>;trashed?:boolean;appProperties?:Record<string,string>;md5Checksum?:string;size?:string}
export interface UploadCheckpoint {key:string;id:string;url?:string}
export interface CheckpointStore {read:()=>UploadCheckpoint|null;write:(value:UploadCheckpoint|null)=>void}
const API='https://www.googleapis.com/drive/v3/files',UPLOAD='https://www.googleapis.com/upload/drive/v3/files';
export const FOLDER='application/vnd.google-apps.folder',DOC='application/vnd.google-apps.document',SHEET='application/vnd.google-apps.spreadsheet',SLIDES='application/vnd.google-apps.presentation';
const FIELDS='id,name,mimeType,parents,owners(emailAddress),permissions(type),trashed,appProperties,md5Checksum,size';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const validId=(s:unknown):s is string=>typeof s==='string'&&/^[\w-]{10,}$/.test(s);
const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export const centralFileUrl=(file:CentralFile)=>file.mimeType===FOLDER?`https://drive.google.com/drive/folders/${file.id}`:file.mimeType===DOC?`https://docs.google.com/document/d/${file.id}/edit`:file.mimeType===SHEET?`https://docs.google.com/spreadsheets/d/${file.id}/edit`:file.mimeType===SLIDES?`https://docs.google.com/presentation/d/${file.id}/edit`:`https://drive.google.com/file/d/${file.id}/view`;
export function artifactCategory(a:CentralArtifact){return ['slides','presentation'].includes(a.role)?'Presentations':a.role==='teacher-notes'?'Teacher notes':a.role==='game'?'Games':a.role==='resource'?'Resources':a.role==='curriculum'?'Curriculum':a.role==='plan'?'Lesson plans':'Records';}

/** How one uploaded file is found again: its content, not its name or folder. */
type BlobIdentity=Pick<CentralArtifact,'role'|'mimeType'|'sha256'>;
const blobKey=(a:BlobIdentity)=>`blob:${artifactCategory(a as CentralArtifact)}:${a.mimeType}:${a.sha256}`;
export const blobMarker=(a:BlobIdentity)=>hash(blobKey(a));

/** One process-wide queue: folders that two requests could both create are created one at a time. */
let folderQueue:Promise<unknown>=Promise.resolve();
const serial=<T>(job:()=>Promise<T>):Promise<T>=>{const run=folderQueue.then(job,job);folderQueue=run.catch(()=>{});return run;};
/**
 * Folders made by this process, by scope, key and parent. Drive's search can lag behind a create by
 * seconds, so a second request (a booking, the sync loop) would not find a folder just made and
 * would make a twin; the id is asked for directly instead, which Drive answers at once. A folder
 * that is gone, trashed or moved is forgotten and searched for as usual.
 */
const madeFolders=new Map<string,{id:string;at:number}>();
const MADE_FOLDER_MS=15*60_000;

export class CentralDriveError extends Error {code:string;constructor(code:string){super(code);this.code=code;}}
function fail(code:string):never{throw new CentralDriveError(code);}

/**
 * One token exchange before a lesson is generated, so a revoked or expired grant is found in seconds
 * instead of after a full generation and review. Google refuses a dead grant with 400 (invalid_grant)
 * or 401 (invalid_client); anything else, such as a network failure, stays a transient `google` failure.
 */
export async function verifyCentralAccess(access:CentralAccess,fetchImpl:typeof fetch=fetch):Promise<void>{
 let status=0;
 try{
  const value=await accessToken(access.credentials,async(input,body)=>{
   access.assertCurrent();
   const limit=AbortSignal.timeout(20000);
   const response=await fetchImpl(input,{...body,redirect:'manual',signal:access.signal?AbortSignal.any([access.signal,limit]):limit});
   status=response.status;return response;
  });
  if(typeof value!=='string'||!value)fail('authorization');
 }catch(e){
  // A stopped job keeps its own reason (ownership change, lease loss, cancellation).
  if(e instanceof CentralDriveError||e instanceof Error&&e.message==='paused'||access.signal?.aborted)throw e;
  // 400 also covers a malformed request or client; both need the owner at the connection page, like a dead grant.
  fail(status===400||status===401?'authorization':'google');
 }
}

export function centralDriveApi(options:{access:CentralAccess;fetch?:typeof fetch;checkpoint:CheckpointStore}){
 const {access,checkpoint}=options,fetchImpl=options.fetch??fetch;
 const scope=hash(JSON.stringify(['meabeclick-central-v1',access.config.ownerEmail,access.config.learningFolderId]));
 const files=new Map<string,CentralFile[]>();let prepared=false,token:{value:string;until:number}|null=null;
 const marker=(key:string)=>hash(key),props=(key:string)=>({meaCentralScope:scope,meaCentralKey:marker(key)});
 const requestSignal=(timeout:number)=>{
  const limit=AbortSignal.timeout(timeout);
  return access.signal?AbortSignal.any([access.signal,limit]):limit;
 };
 async function parse(response:Response){
  const text=await response.text();if(text.length>2*1024*1024)fail('google_response');
  try{return JSON.parse(text);}catch{fail('google_response');}
 }
 async function request(url:string,init:RequestInit={},allowed:number[]=[],beforeSend?:()=>void|Promise<void>):Promise<Response>{
  let target:URL;try{target=new URL(url);}catch{fail('google_response');}
  if(target.username||target.password||!['https://www.googleapis.com','https://sheets.googleapis.com','https://slides.googleapis.com','https://docs.googleapis.com'].includes(target.origin)||target.origin==='https://www.googleapis.com'&&!/^\/(drive\/v3\/|upload\/drive\/v3\/files)/.test(target.pathname)||target.origin==='https://sheets.googleapis.com'&&!target.pathname.startsWith('/v4/spreadsheets/')||target.origin==='https://slides.googleapis.com'&&!/^\/v1\/presentations\/[\w-]+(?:$|\/|:)/.test(target.pathname)||target.origin==='https://docs.googleapis.com'&&!/^\/v1\/documents\/[\w-]+(?:$|\/|:)/.test(target.pathname))fail('google_response');
  access.assertCurrent();
  if(!token||token.until<Date.now()){
   try{const value=await accessToken(access.credentials,(input,body)=>{access.assertCurrent();return fetchImpl(input,{...body,redirect:'manual',signal:requestSignal(20000)});});if(typeof value!=='string'||!value||value.length>8192)fail('authorization');token={value,until:Date.now()+45*60*1000};}
   catch(e){if(e instanceof Error&&e.message==='paused')throw e;fail('authorization');}
  }
  access.assertCurrent(); // Consent/policy may change while token renewal is awaited.
  const pending = beforeSend?.();
  if (pending) {
   await pending;
   access.assertCurrent();
  }
  let response:Response;
  try{response=await fetchImpl(url,{...init,redirect:'manual',headers:{...Object.fromEntries(new Headers(init.headers)),Authorization:`Bearer ${token.value}`},signal:requestSignal(45000)});}catch{fail('google');}
  if(!response.ok&&!allowed.includes(response.status)){
   if(response.status===401)fail('authorization');if(response.status===429)fail('quota');
   if(response.status===403){const body=await parse(response);if(body.error?.details?.some((d:{reason?:string})=>d.reason==='SERVICE_DISABLED'))fail('api_setup');fail('permissions');}
   fail('google');
  }
  return response;
 }
 async function json(url:string,init:RequestInit={},beforeSend?:()=>void|Promise<void>){return parse(await request(url,init,[],beforeSend));}
 function ready(){access.assertCurrent();if(!prepared)fail('not_ready');}
 function validate(file:CentralFile,type:string,parent:string,key:string){
  if(!validId(file?.id)||file.mimeType!==type||file.trashed||!file.parents?.includes(parent)||file.appProperties?.meaCentralScope!==scope||file.appProperties?.meaCentralKey!==marker(key))fail('conflict');
  if(!file.owners?.some(o=>o.emailAddress?.toLowerCase()===access.config.ownerEmail.toLowerCase()))fail('ownership');
  if(!Array.isArray(file.permissions)||file.permissions.some(p=>!['user','group'].includes(p.type)))fail('privacy');
  return file;
 }
 function known(key:string,type:string,parent:string){
  const list=files.get(marker(key))??[];if(list.length>1)fail('conflict');return list.length?validate(list[0],type,parent,key):null;
 }
 function remember(file:CentralFile){files.set(file.appProperties!.meaCentralKey,[file]);return file;}
 async function metadata(id:string){if(!validId(id))fail('google_response');const response=await request(`${API}/${id}?fields=${FIELDS}`,{},[404]);return response.status===404?null:await parse(response) as CentralFile;}
 function pending(key:string){const p=checkpoint.read();return p?.key===`${scope}:${marker(key)}`&&validId(p.id)?p:null;}
 function save(key:string,id:string,url?:string){checkpoint.write({key:`${scope}:${marker(key)}`,id,...(url?{url}:{})});}
 function clear(key:string){if(pending(key))checkpoint.write(null);}
 async function reserve(key:string){const p=pending(key);if(p)return p.id;const out=await json(`${API}/generateIds?count=1&space=drive&type=files`);if(!validId(out.ids?.[0]))fail('google_response');save(key,out.ids[0]);return out.ids[0] as string;}
 function multipart(metadata:object,content:Buffer,type:string){const boundary=`mea${randomBytes(16).toString('hex')}`;return{headers:{'Content-Type':`multipart/related; boundary=${boundary}`},body:Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`),content,Buffer.from(`\r\n--${boundary}--`)])};}
 async function prepare(){
  prepared=false;files.clear();
  const account=await json('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
  if(account.user?.emailAddress?.toLowerCase()!==access.config.ownerEmail.toLowerCase())fail('ownership');
  const root=await json(`${API}/${access.config.learningFolderId}?fields=id,mimeType,parents,owners(emailAddress),permissions(type),trashed`);
  if(root.id!==access.config.learningFolderId||root.mimeType!==FOLDER||root.trashed||!root.parents?.includes(access.config.projectFolderId)||!root.owners?.some((o:{emailAddress?:string})=>o.emailAddress?.toLowerCase()===access.config.ownerEmail.toLowerCase()))fail('ownership');
  if(!Array.isArray(root.permissions)||root.permissions.some((p:{type?:string})=>!['user','group'].includes(p.type??'')))fail('privacy');
  let pageToken='',count=0;const seen=new Set<string>();
  do{
   const url=new URL(API);url.searchParams.set('q',`appProperties has { key='meaCentralScope' and value='${scope}' }`);url.searchParams.set('pageSize','1000');url.searchParams.set('spaces','drive');url.searchParams.set('fields',`nextPageToken,incompleteSearch,files(${FIELDS})`);if(pageToken)url.searchParams.set('pageToken',pageToken);
   const page=await json(String(url));if(!Array.isArray(page.files)||page.incompleteSearch)fail('google_response');
   for(const file of page.files as CentralFile[]){if(++count>100000)fail('source_limit');if(file.appProperties?.meaCentralScope!==scope)continue;const key=file.appProperties.meaCentralKey;if(!/^[a-f0-9]{64}$/.test(key??''))fail('conflict');files.set(key,[...(files.get(key)??[]),file]);}
   pageToken=page.nextPageToken??'';if(typeof pageToken!=='string'||pageToken.length>4096||pageToken&&seen.has(pageToken))fail('google_response');seen.add(pageToken);
  }while(pageToken);
  prepared=true;
 }
 function existingFolder(key:string,parent:string){
  ready();
  return known(`folder:${key}`,FOLDER,parent)??fail('conflict');
 }
 /** A folder this process made a moment ago, checked by id (never by search). */
 async function made(logical:string,parent:string){
  const at=`${scope}:${marker(logical)}:${parent}`,seen=madeFolders.get(at);
  if(!seen)return null;
  if(Date.now()-seen.at>MADE_FOLDER_MS){madeFolders.delete(at);return null;}
  const file=await metadata(seen.id);
  // Anything but the very folder remembered is simply forgotten; only a real folder of ours is then checked for ownership and privacy.
  if(!file||file.trashed||file.mimeType!==FOLDER||!file.parents?.includes(parent)||file.appProperties?.meaCentralScope!==scope||file.appProperties.meaCentralKey!==marker(logical)){madeFolders.delete(at);return null;}
  return validate(file,FOLDER,parent,logical);
 }
 function madeNow(logical:string,parent:string,file:CentralFile){madeFolders.set(`${scope}:${marker(logical)}:${parent}`,{id:file.id,at:Date.now()});return file;}
 async function folder(key:string,name:string,parent:string){
  ready();const old=known(`folder:${key}`,FOLDER,parent);if(old){clear(`folder:${key}`);return old;}
  // Find-or-create runs through the same queue as ensureFolder: a booking and the sync loop may want the same folder at once.
  return serial(async()=>{
   const logical=`folder:${key}`,again=known(logical,FOLDER,parent);if(again){clear(logical);return again;}
   // A booking may have made this folder after this run listed Drive: adopt it instead of creating a twin.
   const adopted=await made(logical,parent)??await findFolder(key,parent);if(adopted){remember(adopted);madeNow(logical,parent,adopted);clear(logical);return adopted;}
   const id=await reserve(logical);
   const response=await request(`${API}?fields=${FIELDS}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,name,mimeType:FOLDER,parents:[parent],appProperties:props(logical)})},[409]);
   const file=response.status===409?await metadata(id):await parse(response);
   remember(validate(file,FOLDER,parent,logical));madeNow(logical,parent,file);clear(logical);return file as CentralFile;
  });
 }
 async function native(key:string,name:string,type:string,parent:string,html?:string){
  ready();const old=known(key,type,parent);if(old)return{file:old,reused:true};
  const meta={name,mimeType:type,parents:[parent],appProperties:props(key)};
  const out=html===undefined?await json(`${API}?fields=${FIELDS}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(meta)}):await parse(await request(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`,{method:'POST',...multipart(meta,Buffer.from(html),'text/html; charset=UTF-8')}));
  return{file:remember(validate(out,type,parent,key)),reused:false};
 }
 /** Atomic Office conversion: retries reuse the immutable source key, never edit native content. */
 async function nativeImport(key:string,name:string,type:string,parent:string,content:Buffer,sourceType:string){
  ready();if(![DOC,SLIDES].includes(type)||content.length>40*1024*1024)fail('source_schema');
  const old=known(key,type,parent);if(old)return {file:old,reused:true};
  const out=await parse(await request(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`,{method:'POST',...multipart({name,mimeType:type,parents:[parent],appProperties:props(key)},content,sourceType)}));
  return {file:remember(validate(out,type,parent,key)),reused:false};
 }
 async function privateFolder(id:string,parent:string){
  ready();const file=await metadata(id);
  if(!file||file.mimeType!==FOLDER||file.trashed||!file.parents?.includes(parent))fail('conflict');
  if(!file.owners?.some(o=>o.emailAddress?.toLowerCase()===access.config.ownerEmail.toLowerCase()))fail('ownership');
  if(!Array.isArray(file.permissions)||file.permissions.some(p=>!['user','group'].includes(p.type)))fail('privacy');
  return file;
 }
 function session(url:string){try{const parsed=new URL(url);if(parsed.origin!=='https://www.googleapis.com'||!parsed.pathname.startsWith('/upload/drive/v3/files')||parsed.username||parsed.password)fail('google_response');return String(parsed);}catch{fail('google_response');}}
 async function blob(a:CentralArtifact,parent:string){
  ready();const key=blobKey(a);let old=known(key,a.mimeType,parent);
  const good=(f:CentralFile)=>f.md5Checksum?.toLowerCase()===a.md5&&Number(f.size)===a.size;
  if(old&&good(old)){clear(key);return{file:old,reused:true};}
  if(old?.md5Checksum)fail('conflict');
  const id=old?.id??await reserve(key);save(key,id,pending(key)?.url);
  if(!old&&pending(key)){const actual=await metadata(id);if(actual){old=validate(actual,a.mimeType,parent,key);if(good(old)){remember(old);clear(key);return{file:old,reused:true};}if(old.md5Checksum)fail('conflict');}}
  const meta={name:`${a.lesson?`${a.lesson} — `:''}${a.name} [${a.sha256.slice(0,8)}]`.slice(0,240),mimeType:a.mimeType,appProperties:props(key)};
  if(a.size===0){
   const out=await parse(await request(`${UPLOAD}${old?`/${id}`:''}?uploadType=multipart&fields=${FIELDS}`,{method:old?'PATCH':'POST',...multipart({...meta,...(!old?{id,parents:[parent]}:{})},Buffer.alloc(0),a.mimeType)}));
   validate(out,a.mimeType,parent,key);if(!good(out))fail('google_response');remember(out);clear(key);return{file:out as CentralFile,reused:false};
  }
  let url=pending(key)?.url,offset=0;
  if(url){
   const response=await request(session(url),{method:'PUT',headers:{'Content-Length':'0','Content-Range':`bytes */${a.size}`},body:Buffer.alloc(0)},[308,404,410]);
   if(response.ok){const file=await parse(response);validate(file,a.mimeType,parent,key);if(!good(file))fail('conflict');remember(file);clear(key);return{file:file as CentralFile,reused:true};}
   if(response.status===308)offset=response.headers.get('Range')?Number(response.headers.get('Range')!.match(/^bytes=0-(\d+)$/)?.[1])+1:0;else url=undefined;
  }
  if(!url){
   const init={method:old?'PATCH':'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':a.mimeType,'X-Upload-Content-Length':String(a.size)},body:JSON.stringify({...meta,...(!old?{id,parents:[parent]}:{})})};
   let response=await request(`${UPLOAD}${old?`/${id}`:''}?uploadType=resumable&fields=${FIELDS}`,init,[409]);
   if(response.status===409){
    old=validate(await metadata(id) as CentralFile,a.mimeType,parent,key);if(good(old)){remember(old);clear(key);return{file:old,reused:true};}if(old.md5Checksum)fail('conflict');
    response=await request(`${UPLOAD}/${id}?uploadType=resumable&fields=${FIELDS}`,{...init,method:'PATCH',body:JSON.stringify({appProperties:props(key)})});
   }
   url=session(response.headers.get('Location')??'');save(key,id,url);
  }
  if(!Number.isSafeInteger(offset)||offset<0||offset>=a.size)fail('google_response');
  while(offset<a.size){
   access.assertCurrent();const bytes=await a.read(offset,Math.min(8*1024*1024,a.size-offset));if(!bytes.length)fail('source_changed');
   const response=await request(session(url),{method:'PUT',headers:{'Content-Type':a.mimeType,'Content-Length':String(bytes.length),'Content-Range':`bytes ${offset}-${offset+bytes.length-1}/${a.size}`},body:Uint8Array.from(bytes)},[308]);
   if(response.ok){const file=await parse(response);validate(file,a.mimeType,parent,key);if(!good(file))fail('conflict');remember(file);clear(key);return{file:file as CentralFile,reused:false};}
   const next=Number(response.headers.get('Range')?.match(/^bytes=0-(\d+)$/)?.[1])+1;
   if(!Number.isSafeInteger(next)||next<=offset||next>a.size)fail('upload_stalled');offset=next;
  }
  fail('google_response');
 }
 /** A file this site uploaded with this content, wherever it is now and even if a person edited it since. Null when there is none. */
 function uploaded(a:CentralArtifact):CentralFile|null{
  ready();const list=files.get(blobMarker(a))??[];
  if(list.length>1)fail('conflict');
  return list.length?validate(list[0],a.mimeType,list[0].parents?.[0]??'',blobKey(a)):null;
 }
 async function profile(student:CentralStudent,parent:string,indexId:string){
  if(!validId(indexId))fail('google_response');
  const html=`<!doctype html><html lang="he" dir="rtl"><body dir="rtl"><h1>${esc(student.name)} — תיק תלמיד/ה</h1><p>מזהה: ${esc(student.code)} · ${esc(student.subjects)}</p><p><a href="https://docs.google.com/spreadsheets/d/${indexId}/edit">הרישום המרכזי — חומרים והתקדמות מהאתר</a></p><h2>מטרות הלמידה</h2><p>${esc(student.goals)}</p><h2>מה עוזר בלמידה</h2><p>${esc(student.style)}</p><h2>הערות למורה</h2><p>${esc(student.notes)}</p><p>זהו מסמך לעריכה חופשית. הסנכרון אינו מחליף את ההערות שלכם; נתונים שמתעדכנים אוטומטית נמצאים בגיליון הרישום.</p></body></html>`;
  return native(`profile:${student.id}`,`${student.name} — תיק תלמיד`,DOC,parent,html);
 }
 const owned=(f:CentralFile)=>Boolean(f.owners?.some(o=>o.emailAddress?.toLowerCase()===access.config.ownerEmail.toLowerCase()));
 const privateOnly=(f:CentralFile)=>Array.isArray(f.permissions)&&f.permissions.every(p=>['user','group'].includes(p.type));
 /** The learning root must still be the owner's private folder; the full prepare() does this and more. */
 async function checkRoot(){
  const root=await json(`${API}/${access.config.learningFolderId}?fields=id,mimeType,parents,owners(emailAddress),permissions(type),trashed`);
  if(root.id!==access.config.learningFolderId||root.mimeType!==FOLDER||root.trashed||!root.parents?.includes(access.config.projectFolderId)||!owned(root))fail('ownership');
  if(!privateOnly(root))fail('privacy');
 }
 /**
  * A managed folder by key, found in Drive itself (no full listing). Null when it does not exist yet.
  * Searched by scope and key alone, wherever the folder is and trashed or not: one a tutor moved or
  * trashed is a conflict for a person to settle, never a reason to make a twin, which would stop the whole sync.
  */
 async function findFolder(key:string,parent:string):Promise<CentralFile|null>{
  if(!validId(parent))fail('google_response');
  const logical=`folder:${key}`,url=new URL(API);
  url.searchParams.set('q',`appProperties has { key='meaCentralScope' and value='${scope}' } and appProperties has { key='meaCentralKey' and value='${marker(logical)}' }`);
  url.searchParams.set('pageSize','10');url.searchParams.set('spaces','drive');url.searchParams.set('fields',`incompleteSearch,files(${FIELDS})`);
  const page=await json(String(url));if(!Array.isArray(page.files)||page.incompleteSearch)fail('google_response');
  const matches=(page.files as CentralFile[]).filter(f=>f.appProperties?.meaCentralScope===scope&&f.appProperties.meaCentralKey===marker(logical));
  if(matches.length>1)fail('conflict');
  return matches.length?validate(matches[0],FOLDER,parent,logical):null;
 }
 /** Find or create a managed folder without a full listing. Uses the same keys as folder(), so the sync loop adopts it. */
 function ensureFolder(key:string,name:string,parent:string):Promise<CentralFile>{
  return serial(async()=>{
   access.assertCurrent();
   const logical=`folder:${key}`,old=await made(logical,parent)??await findFolder(key,parent);if(old)return madeNow(logical,parent,old);
   const out=await json(`${API}/generateIds?count=1&space=drive&type=files`);if(!validId(out.ids?.[0]))fail('google_response');
   const id=out.ids[0] as string;
   const response=await request(`${API}?fields=${FIELDS}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,name,mimeType:FOLDER,parents:[parent],appProperties:props(logical)})},[409]);
   return madeNow(logical,parent,validate(response.status===409?await metadata(id):await parse(response),FOLDER,parent,logical));
  });
 }
 // Uploads from families: marked with their own property, so the sync loop's listing of managed files never sees them.
 const HELD='meaUploadScope';
 function heldCheck(file:CentralFile,parent?:string){
  if(!validId(file?.id)||file.trashed||file.appProperties?.[HELD]!==scope)fail('conflict');
  if(!owned(file))fail('ownership');if(!privateOnly(file))fail('privacy');
  if(parent&&!file.parents?.includes(parent))fail('conflict');
  return file;
 }
 /** One whole file, in one request: multipart when small, a single-request resumable session above Drive's 5 MB multipart guidance. */
 async function putHeld(parent:string,name:string,mimeType:string,content:Buffer,appProperties:Record<string,string>){
  access.assertCurrent();if(!validId(parent))fail('google_response');
  const meta={name,mimeType,parents:[parent],appProperties:{...appProperties,[HELD]:scope}};
  if(content.length<=4*1024*1024)return heldCheck(await parse(await request(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`,{method:'POST',...multipart(meta,content,mimeType)})),parent);
  const ids=await json(`${API}/generateIds?count=1&space=drive&type=files`);if(!validId(ids.ids?.[0]))fail('google_response');
  const started=await request(`${UPLOAD}?uploadType=resumable&fields=${FIELDS}`,{method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':mimeType,'X-Upload-Content-Length':String(content.length)},body:JSON.stringify({...meta,id:ids.ids[0]})});
  const sent=await request(session(started.headers.get('Location')??''),{method:'PUT',headers:{'Content-Type':mimeType,'Content-Length':String(content.length),'Content-Range':`bytes 0-${content.length-1}/${content.length}`},body:Uint8Array.from(content)});
  return heldCheck(await parse(sent),parent);
 }
 /**
  * What waits in a holding folder. A file that fails the checks (not ours, shared, moved, trashed) is
  * skipped and counted, not thrown on: one odd file must not stop the others being listed or cleaned.
  */
 async function listHeld(parent:string){
  if(!validId(parent))fail('google_response');
  const found:CentralFile[]=[],seen=new Set<string>();let pageToken='',skipped=0;
  do{
   const url=new URL(API);url.searchParams.set('q',`'${parent}' in parents and trashed=false and appProperties has { key='${HELD}' and value='${scope}' }`);
   url.searchParams.set('pageSize','200');url.searchParams.set('spaces','drive');url.searchParams.set('fields',`nextPageToken,incompleteSearch,files(${FIELDS})`);if(pageToken)url.searchParams.set('pageToken',pageToken);
   const page=await json(String(url));if(!Array.isArray(page.files)||page.incompleteSearch)fail('google_response');
   for(const file of page.files as CentralFile[]){
    try{found.push(heldCheck(file,parent));}catch(e){if(!(e instanceof CentralDriveError))throw e;skipped++;}
   }
   pageToken=page.nextPageToken??'';if(typeof pageToken!=='string'||pageToken.length>4096||pageToken&&seen.has(pageToken)||seen.size>50)fail('google_response');seen.add(pageToken);
  }while(pageToken);
  return{files:found,skipped};
 }
 /** Move a held file between two folders of ours. Already there is success; a file Drive no longer has is 'missing'. */
 async function moveHeld(id:string,from:string,to:string){
  access.assertCurrent();if(!validId(from)||!validId(to))fail('google_response');
  const file=await metadata(id);if(!file)return fail('missing');
  heldCheck(file);
  if(file.parents?.length===1&&file.parents[0]===to)return file;
  if(file.parents?.length!==1||file.parents[0]!==from)fail('conflict');
  const moved=await json(`${API}/${id}?addParents=${to}&removeParents=${from}&fields=${FIELDS}`,{method:'PATCH'}) as CentralFile;
  if(moved.id!==id||moved.parents?.length!==1||moved.parents[0]!==to)fail('conflict');
  return moved;
 }
 async function removeHeld(id:string,from:string){
  access.assertCurrent();
  const file=await metadata(id);if(!file)return;
  heldCheck(file,from);
  await request(`${API}/${id}`,{method:'DELETE'},[404]);
 }

 return{scope,epoch:access.epoch,ownerEmail:access.config.ownerEmail,rootId:access.config.learningFolderId,prepare,folder,existingFolder,blob,uploaded,profile,native,nativeImport,privateFolder,artifactCheckpointKey:(a:CentralArtifact)=>`${scope}:${blobMarker(a)}`,register:(parent:string)=>native('register','01 רישום תלמידים והתקדמות',SHEET,parent),json,request,checkRoot,findFolder,ensureFolder,putHeld,listHeld,moveHeld,removeHeld};
}
