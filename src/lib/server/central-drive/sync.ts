/** One process-wide worker. Drive holds content; this file keeps only retry state. */
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync,unlinkSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {learningService} from '../learning-google.ts';
import {centralDriveApi,artifactCategory,centralFileUrl,type CentralAccess,type UploadCheckpoint} from './api.ts';
import {writeCentralIndex,type IndexCell} from './index.ts';
import type {LearningInventory} from './source.ts';
import {prepareNativeArchive} from './archive.ts';
import {settleHeldFiles} from '../booking-files/store.ts';
import {beginArchive,nativeWorkspace,sourceRevision,completeArchive,type ArchiveJob,type NativeWorkspace} from '../learning-archive.ts';

export const SYNC_ERRORS:Record<string,string>={
 authorization:'ההרשאה ב־Google דורשת חיבור מחדש.',permissions:'אין הרשאה לאחד הקבצים. בדקו את הגישה בחשבון האישי.',
 ownership:'החשבון או מיקום התיקייה השתנו. בדקו את החיבור.',privacy:'לתיקיית הלמידה יש גישה ציבורית. הסנכרון נעצר כדי להגן על המידע.',
 conflict:'קובץ או לשונית מנוהלים הועברו, נערכו או שוכפלו ב־Drive. הסנכרון נעצר כדי לשמור על השינויים.',
 api_setup:'צריך להפעיל את Drive API ואת Sheets API בפרויקט Google של החיבור.',quota:'Google מגביל כרגע את הקצב או האחסון. אפשר לנסות שוב בהמשך.',
 source_changed:'החומרים השתנו בזמן הקריאה. אפשר לנסות שוב.',source_schema:'מבנה נתוני הלמידה דורש בדיקה בשרת.',source_path:'לא הצלחנו לקרוא בבטחה את אחד מנתיבי החומרים.',
 source_limit:'כמות הנתונים חורגת ממגבלות הסנכרון. נדרשת בדיקה בשרת.',storage:'לא הצלחנו לשמור את מצב הסנכרון בצורה מאובטחת.',
 setup:'חיבור האחסון עדיין לא הוגדר בשרת.',disconnected:'חשבון האחסון האישי עוד לא מחובר. מחברים אותו פעם אחת.',
 google:'הסנכרון מול Google לא הושלם. חומרים שכבר נשמרו יישמרו לניסיון הבא.',
 files_missing:'קובץ שמשפחה צירפה להזמנה לא נמצא יותר ב־Drive. הוא מופיע בדף התלמיד בלי קישור. אפשר לבקש מהמשפחה לשלוח אותו שוב.',
 files:'קבצים שמשפחות צירפו להזמנה לא עברו לתיקיית התלמיד, או לא נמחקו מהתיקייה הזמנית ב־Drive. בדקו אותם שם: ייתכן שמישהו שיתף אותם, העביר או מחק. הסנכרון ינסה שוב בפעם הבאה.',
};
type Phase='idle'|'running'|'complete'|'failed'|'paused';
interface State {version:1;selected:boolean;archiveRequested?:boolean;scope?:string;runId?:string|null;phase:Phase;stage:string;startedAt?:string;lastSuccess?:string;done:number;total:number;uploaded:number;reused:number;students:number;error?:string|null;indexUrl?:string;fingerprint?:string;pending?:UploadCheckpoint|null}
interface Service {status:()=>{state:string;account:string;folderUrl?:string;automaticSyncEnabled:boolean};syncAccess:()=>CentralAccess;setAutomaticSync:(enabled:boolean)=>Promise<unknown>}
const empty=():State=>({version:1,selected:false,phase:'idle',stage:'',done:0,total:0,uploaded:0,reused:0,students:0});
function load(path:string):State{
 try{const raw=readFileSync(path,'utf8');if(raw.length>65536)throw Error();const value=JSON.parse(raw);if(value.version!==1||!['idle','running','complete','failed','paused'].includes(value.phase)||typeof value.selected!=='boolean')throw Error();return value;}
 catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return empty();throw Error('storage');}
}
function persist(path:string,state:State){
 const temporary=`${path}.${randomUUID()}.tmp`;
 try{mkdirSync(dirname(path),{recursive:true,mode:0o700});writeFileSync(temporary,JSON.stringify(state),{mode:0o600,flag:'wx'});renameSync(temporary,path);}
 catch{try{unlinkSync(temporary);}catch{}throw Error('storage');}
}
interface ArchiveStore {current:()=>NativeWorkspace|null;begin:(inventory:LearningInventory)=>ArchiveJob;revision:()=>string;complete:(receipt:NativeWorkspace,revision:string)=>void}
export function centralSyncController(options:{path:string;service:()=>Service;inventory:()=>Promise<LearningInventory>;fetch?:typeof fetch;archive?:ArchiveStore}){
 let active:Promise<void>|null=null,activeEpoch:string|null=null,requeue=false;
 function view(){
  let state:State;try{state=load(options.path);}catch{return{...empty(),phase:'failed' as Phase,configured:true,connected:false,enabled:false,account:null,folderUrl:null,error:'storage',message:SYNC_ERRORS.storage};}
  const{pending,scope,runId,fingerprint,selected,version,...publicState}=state;
  try{
   const connection=options.service().status(),access=connection.automaticSyncEnabled?options.service().syncAccess():null;
   // Folder identity is public configuration; tokens and upload URLs never leave the server.
   const config=access?.config;
   return{...publicState,configured:true,connected:connection.state!=='disconnected',enabled:connection.automaticSyncEnabled,account:connection.account,folderUrl:connection.folderUrl??(config?`https://drive.google.com/drive/folders/${config.learningFolderId}`:null),message:state.error?SYNC_ERRORS[state.error]??SYNC_ERRORS.google:null};
  }catch(e){const reason=e instanceof Error&&SYNC_ERRORS[e.message]?e.message:'setup';return{...publicState,configured:reason!=='setup',connected:false,enabled:false,account:null,folderUrl:null,error:reason,message:SYNC_ERRORS[reason]};}
 }
 async function work(access:CentralAccess,id:string,shouldArchive:boolean){
  const check=()=>{access.assertCurrent();if(load(options.path).runId!==id)throw Error('paused');};
  function update(patch:Partial<State>){check();persist(options.path,{...load(options.path),...patch});}
  try{
   const api=centralDriveApi({access,fetch:options.fetch,checkpoint:{read:()=>load(options.path).pending??null,write:value=>update({pending:value})}});
   const previous=load(options.path);update({scope:api.scope,...(previous.scope&&previous.scope!==api.scope?{pending:null,indexUrl:undefined,lastSuccess:undefined}:{}),stage:'connecting'});
   // Families' booking files: claimed ones into their student's folder, expired unclaimed ones deleted.
   // This runs first and on its own: only the owner's private root is checked before it. Nothing later in the sync
   // (prepare()'s full read, which a malformed managed key or an incomplete listing can fail; a failed read; a Drive
   // conflict on another file) may stop the deletion. A pause still stops it; any other failure is kept and reported at the end.
   await api.checkRoot();check();
   const housekeeping=await settleHeldFiles(api);check();
   if(housekeeping.failure)console.error('[central-sync] booking files not settled:',housekeeping.failure);
   await api.prepare();check();
   update({stage:'reading'});
   const inventory=await options.inventory();check();const archive=shouldArchive&&options.archive&&!options.archive.current()?options.archive.begin(inventory):null;
   if(archive&&archive.fingerprint!==inventory.fingerprint)throw Error('source_changed');
   update({total:inventory.artifacts.length,stage:'uploading'});
   const root=await api.folder('site','02 תלמידים ומעקב',access.config.learningFolderId);
   const library=await api.folder('library','90 גיבוי האתר',root.id),studentsFolder=await api.folder('students','02 תיקי תלמידים',root.id);
   const index=await api.register(root.id),materials:IndexCell[][]=[],students:IndexCell[][]=[];
   const artifacts=[...inventory.artifacts],pending=load(options.path).pending;
   // Finish the persisted media upload before a new folder can claim the checkpoint.
   artifacts.sort((a,b)=>Number(api.artifactCheckpointKey(b)===pending?.key)-Number(api.artifactCheckpointKey(a)===pending?.key));
   const categories=new Map<string,string>();
   for(const artifact of artifacts){
    check();const category=artifactCategory(artifact);
    if(!categories.has(category))categories.set(category,(await api.folder(`category:${category}`,category,library.id)).id);
    const saved=await api.blob(artifact,categories.get(category)!);
    materials.push([artifact.key,artifact.role,artifact.lesson,artifact.version,artifact.name,[...artifact.folders,artifact.name].join('/'),artifact.sha256,artifact.size,{text:'פתיחת הקובץ',url:centralFileUrl(saved.file)},artifact.mimeType,saved.file.id]);
    const s=load(options.path);update({done:s.done+1,reused:s.reused+Number(saved.reused),uploaded:s.uploaded+Number(!saved.reused)});
   }
   update({stage:'profiles'});
   for(const student of inventory.students){
    check();const folder=await api.folder(`student:${student.id}`,student.name,studentsFolder.id),profile=await api.profile(student,folder.id,index.file.id);
    students.push([student.id,student.name,student.subjects,student.goals,student.progress,student.progress_note,{text:'פרופיל לעריכה',url:centralFileUrl(profile.file)},{text:'תיקיית תלמיד/ה',url:centralFileUrl(folder)}]);
    update({students:load(options.path).students+1});
   }
   update({stage:'index'});
   materials.sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
   const views={students,materials,progress:inventory.progress};
   await writeCentralIndex(api,index.file.id,views);
   if(archive){
    update({stage:'archiving'});
    const receipt=await prepareNativeArchive(api,archive,inventory,views,{studentsId:studentsFolder.id,indexId:index.file.id,learningFolderId:access.config.learningFolderId});
    check();const revision=options.archive!.revision(),fresh=await options.inventory();check();
    if(fresh.fingerprint!==archive.fingerprint||options.archive!.revision()!==revision)throw Error('source_changed');
    options.archive!.complete(receipt,revision);
   }
   update({...(shouldArchive?{archiveRequested:false}:{}),phase:'complete',stage:'',lastSuccess:new Date().toISOString(),error:housekeeping.failure==='files_missing'?'files_missing':housekeeping.failure?'files':null,runId:null,indexUrl:centralFileUrl(index.file),fingerprint:inventory.fingerprint,pending:null});
  }catch(e){
   const state=load(options.path);if(state.runId!==id)return;
   const reason=e instanceof Error?e.message:'google';
   persist(options.path,{...state,phase:reason==='paused'?'paused':'failed',stage:'',runId:null,error:reason==='paused'?null:SYNC_ERRORS[reason]?reason:'google'});
  }
 }
 function queue(){
  const connection=options.service().status();if(!connection.automaticSyncEnabled)return view();
  const access=options.service().syncAccess();
  if(active){if(activeEpoch!==access.epoch)requeue=true;return view();}
  const state=load(options.path),id=randomUUID();
  persist(options.path,{...state,selected:true,runId:id,phase:'running',stage:'connecting',startedAt:new Date().toISOString(),done:0,total:0,students:0,uploaded:0,reused:0,error:null});
  activeEpoch=access.epoch;
  active=work(access,id,Boolean(state.archiveRequested)).catch(()=>{/* No provider details or learner data in logs. */}).finally(()=>{active=null;activeEpoch=null;if(requeue){requeue=false;try{queue();}catch{}}});
  return view();
 }
 async function setEnabled(enabled:boolean){
  await options.service().setAutomaticSync(enabled);
  const state=load(options.path);persist(options.path,{...state,selected:true,runId:null,phase:enabled?'idle':'paused',stage:'',error:null});
  if(enabled)queue();return view();
 }
 function archive(){
  if(!options.archive)throw Error('setup');if(options.archive.current())return view();
  const connection=options.service().status();if(!connection.automaticSyncEnabled)throw Error('disconnected');
  const state=load(options.path);persist(options.path,{...state,archiveRequested:true});
  if(active){requeue=true;return view();}return queue();
 }
 return{view,queue,archive,setEnabled,async settled(){while(active)await active;}};
}

let controller:ReturnType<typeof centralSyncController>|undefined;
const statePath=()=>join(process.env.DATA_DIR??'./data','.credentials','central-learning-sync.json');
export function centralLearningSync(){return controller??=centralSyncController({path:statePath(),service:learningService,archive:{current:nativeWorkspace,begin:inv=>beginArchive({fingerprint:inv.fingerprint,slugs:inv.lessonSlugs}),revision:sourceRevision,complete:completeArchive},inventory:async()=>{const{learningInventory}=await import('./source.ts');return learningInventory();}});}
export function queueCentralSync(){try{return centralLearningSync().queue();}catch{return centralLearningSync().view();}}
