/**
 * Every practice game a tutor may see, read from the JSON files in Drive.
 *
 * The file in Drive is the game. This module finds each lesson's file, keeps
 * the version it read (game-versions.ts) and says where it stands: what the
 * student plays, and whether the file now holds something nobody approved yet.
 * It never writes to Drive, and nothing here reaches a student without
 * approveGameEdit and the lesson's own approval.
 */
import {createHash} from 'node:crypto';
import type {TutorIdentity} from '../auth.ts';
import {BOOKING_TEACHER_SCOPE} from '../booking-scope.ts';
import {blobMarker} from '../central-drive/api.ts';
import {handle} from '../db.ts';
import {canAccessBooking,teacherFilter} from '../tutor-scope.ts';
import type {VisualLesson} from '../../learning/deck/model.ts';
import type {GameFileStatus,LessonGames} from '../../frontend-tutor-contract.ts';
import {googleGamesDrive,MAX_GAMES_BYTES,type GoogleApi} from './approval-google.ts';
import type {CoveragePractice} from './coverage-practice.ts';
import {lessonDelivery} from './delivery-materials.ts';
import {exportGamesFile,gamesFileText} from './games-file.ts';
import {approveGameVersion,approvedGameSha,driveGamePath,gameVersion,gameVersionAt,gameVersionFile,lastGameVersion,recordGameVersion,type GameVersion} from './game-versions.ts';

const FILES='https://www.googleapis.com/drive/v3/files',JSON_TYPE='application/json';
export const gameFileUrl=(fileId:string)=>`https://drive.google.com/file/d/${fileId}/view`;

interface DriveGameFile {id:string;marker:string;revision:string;trashed:boolean;isPublic:boolean;tooLarge:boolean}
/** All game files the site created, in one listing. */
async function driveGameFiles(api:GoogleApi):Promise<DriveGameFile[]>{
 const found:DriveGameFile[]=[],seen=new Set<string>();let pageToken='';
 do{
  const url=new URL(FILES);
  url.searchParams.set('q',`mimeType='${JSON_TYPE}' and appProperties has { key='meaCentralScope' and value='${api.scope}' }`);
  url.searchParams.set('pageSize','1000');url.searchParams.set('spaces','drive');
  url.searchParams.set('fields','nextPageToken,incompleteSearch,files(id,mimeType,headRevisionId,version,size,trashed,permissions(type),appProperties)');
  if(pageToken)url.searchParams.set('pageToken',pageToken);
  const page=await api.json(String(url));
  if(!Array.isArray(page.files)||page.incompleteSearch)throw Error('google_response');
  for(const f of page.files)if(f.appProperties?.meaCentralScope===api.scope)found.push({id:String(f.id),marker:String(f.appProperties.meaCentralKey??''),
   revision:String(f.headRevisionId||f.version||''),trashed:f.trashed===true,tooLarge:Number(f.size)>MAX_GAMES_BYTES,isPublic:!Array.isArray(f.permissions)||f.permissions.some((p:{type?:string})=>!['user','group'].includes(p.type??''))});
  pageToken=page.nextPageToken??'';
  if(typeof pageToken!=='string'||pageToken&&seen.has(pageToken))throw Error('google_response');
  seen.add(pageToken);
 }while(pageToken);
 return found;
}

/** A game file of a lesson: the one written with it, the one prepared after its report, or an earlier one the student still plays.
 * `fromCopy` is a file known only from the student's copy; it may be the lesson's own file after an edit.
 * `newest` is the file the current report would release; before a report that is the one written with the lesson. */
interface Expected {marker:string|null;fileId:string|null;original:string;games:VisualLesson['games'];newest:boolean;fromCopy?:true}
interface Lesson {bookingId:number;student:string;topic:string;start:string;live:{fileId:string;sha256:string}|null;files:Expected[]}

function lessons(tutor:TutorIdentity,only?:number):Lesson[]{
 const teacher=teacherFilter(tutor),db=handle();
 const rows=db.prepare(`SELECT b.id,b.start,s.name,j.snapshot FROM native_lesson_jobs j
  JOIN bookings_v2 b ON b.id=j.booking_id AND b.student_id=j.student_id JOIN students_v2 s ON s.id=b.student_id
  WHERE j.state='review' AND (? IS NULL OR b.id=?) AND ${BOOKING_TEACHER_SCOPE} ORDER BY b.start DESC,b.id DESC`).all(only??null,only??null,teacher,teacher);
 const out:Lesson[]=[];
 for(const row of rows){
  const bookingId=Number(row.id),bundle=(JSON.parse(String(row.snapshot)) as {authored?:{bundle:VisualLesson}}).authored?.bundle;
  if(!bundle)continue;
  const copy=db.prepare('SELECT source_file_id,content_sha256 FROM native_games WHERE booking_id=? ORDER BY id DESC LIMIT 1').get(bookingId);
  const live=copy?{fileId:String(copy.source_file_id),sha256:String(copy.content_sha256)}:null;
  const files:Expected[]=[];
  // A corrected report starts another release. Practice prepared for an earlier one is kept but no longer sent.
  const release=lessonDelivery(bookingId)?.releaseId;
  const practice=db.prepare("SELECT release_id,candidate FROM native_practice_candidates WHERE booking_id=? AND candidate IS NOT NULL AND state IN ('review','approved') ORDER BY release_id=? DESC,rowid DESC").all(bookingId,release??'')
   .map(r=>({release:String(r.release_id),c:JSON.parse(String(r.candidate)) as CoveragePractice})).filter(({c})=>c.replaceGames&&c.games);
  // Practice this report already gave the student keeps being sent, even when a later one was prepared (publishedPractice).
  const given=practice.find(p=>release&&p.release.startsWith(`${release}~`)&&p.c.games!.id===live?.fileId)?.c.games!.id;
  for(const {release:from,c} of practice)if(!files.some(f=>f.fileId===c.games!.id))
   files.push({marker:null,fileId:c.games!.id,original:c.games!.sha256,games:c.bundle.games,newest:given?c.games!.id===given:from===release});
  if(bundle.games?.length){
   const original=createHash('sha256').update(gamesFileText(exportGamesFile(bundle,`booking-${bookingId}`))).digest('hex');
   files.push({marker:blobMarker({role:'game',mimeType:JSON_TYPE,sha256:original}),fileId:live?.sha256===original?live.fileId:null,original,games:bundle.games,newest:!files.some(f=>f.newest)});
  }
  if(live&&!files.some(f=>f.fileId===live.fileId)){
   const games=db.prepare('SELECT content_json FROM native_games WHERE booking_id=? AND source_file_id=? ORDER BY id').all(bookingId,live.fileId).map(r=>JSON.parse(String(r.content_json)));
   files.push({marker:null,fileId:live.fileId,original:live.sha256,games,newest:false,fromCopy:true});
  }
  if(files.length)out.push({bookingId,student:String(row.name),topic:bundle.title,start:String(row.start),live,files});
 }
 return out;
}

interface Current {fileId:string|null;version:GameVersion|null;problem:'missing'|'public'|'duplicate'|'large'|'unread'|null}
/** The file as it is in Drive now. Content is downloaded only when its Drive revision was not read before. */
async function current(file:Expected,lesson:Lesson,drive:DriveGameFile[]|null,api:GoogleApi|null):Promise<Current>{
 const {bookingId,live}=lesson;
 // What was read before: the lesson's own file is whichever stored file is not one of its other files.
 const remembered=()=>{
  const others=lesson.files.flatMap(f=>f!==file&&f.fileId&&!f.fromCopy?[f.fileId]:[]);
  const id=file.fileId??handle().prepare('SELECT file_id FROM game_file_versions WHERE booking_id=? ORDER BY seen_at DESC,rowid DESC').all(bookingId).map(r=>String(r.file_id)).find(id=>!others.includes(id))??null;
  return {fileId:id,version:id?lastGameVersion(id):null};
 };
 if(!drive||!api)return {...remembered(),problem:null};
 const all=drive.filter(d=>file.fileId?d.id===file.fileId:d.marker===file.marker);
 const usable=all.filter(d=>!d.trashed),match=usable.find(d=>d.id===live?.fileId)??usable[0];
 if(!match)return {...remembered(),problem:'missing'};
 if(usable.length>1&&match.id!==live?.fileId)return {fileId:match.id,version:lastGameVersion(match.id),problem:'duplicate'};
 if(match.tooLarge)return {fileId:match.id,version:lastGameVersion(match.id),problem:'large'};
 if(match.isPublic)return {fileId:match.id,version:lastGameVersion(match.id),problem:'public'};
 const seen=match.revision?gameVersionAt(match.id,match.revision):null;
 if(seen)return {fileId:match.id,version:seen,problem:null};
 try{
  const read=await googleGamesDrive(api).read(match.id);
  return {fileId:match.id,version:recordGameVersion({fileId:match.id,bookingId,revision:read.revisionId,text:read.text}),problem:null};
 }catch{return {fileId:match.id,version:lastGameVersion(match.id),problem:'unread'};}
}

/** Learning goals an edit added. Which goals were taught is checked on the file the site wrote, so an edit may not bring in others. */
function newObjectives(file:Expected,version:GameVersion):string[]{
 const goals=(games:VisualLesson['games'])=>new Set(games.flatMap(g=>g.rounds.map(r=>r.objectiveId))),known=goals(file.games);
 return [...goals(gameVersionFile(version.fileId,version.sha256)?.games??[])].filter(id=>!known.has(id));
}
function status(file:Expected,now:Current,live:Lesson['live']):GameFileStatus{
 if(now.problem)return now.problem==='missing'?'missing':now.problem==='unread'?'unread':'broken';
 if(!now.version)return 'unread';
 if(now.version.error)return 'broken';
 if(!file.newest&&live?.fileId!==now.fileId)return 'replaced';
 const accepted=approvedGameSha(now.fileId!)??file.original,playing=live?.fileId===now.fileId?live!.sha256:null;
 if(now.version.sha256!==accepted)return newObjectives(file,now.version).length?'broken':'changed';
 if(playing===accepted)return 'live';
 return playing?'updating':'waiting';
}

const PROBLEM={missing:'הקובץ לא נמצא ב־Drive. אולי הוא נמחק.',public:'הקובץ פתוח לכל מי שיש לו קישור. צריך להחזיר אותו להרשאה פרטית.',
 large:'הקובץ גדול מדי.',duplicate:'יש ב־Drive שני עותקים של הקובץ. צריך להשאיר אחד.',unread:'לא הצלחנו לקרוא את הקובץ מ־Drive.'} as const;
/** The site's own checks are written for developers; a tutor gets the place in the file that needs fixing. */
function explain(error:string):string{
 const detail=error.replace(/^games_file_invalid: /,'');
 if(detail==='json')return 'הקובץ אינו JSON תקין. כדאי לבדוק פסיק או סוגר חסר.';
 if(detail==='lesson')return 'הקובץ שייך לשיעור אחר, או שהשדות version או lessonRef השתנו.';
 return `צריך לתקן בקובץ: ${detail}`;
}

async function entries(tutor:TutorIdentity,api:GoogleApi|null,only?:number):Promise<{drive:'ok'|'unavailable';lessons:LessonGames[]}>{
 const found=lessons(tutor,only);
 let drive:DriveGameFile[]|null=null;
 if(api)try{drive=await driveGameFiles(api);}catch{drive=null;}
 const work=found.flatMap(lesson=>lesson.files.map(file=>({lesson,file})));
 const out=new Array<LessonGames>(work.length);let next=0;
 // A few files at a time: the first visit reads every file, later ones only what changed.
 await Promise.all(Array.from({length:4},async()=>{
  while(next<work.length){
   const at=next++,{lesson,file}=work[at],now=await current(file,lesson,drive,api);
   const state=status(file,now,lesson.live),playing=now.fileId!==null&&lesson.live?.fileId===now.fileId?lesson.live!.sha256:null;
   // A file that cannot be played still shows the games it last held.
   const shown=[now.version&&!now.version.error?now.version.sha256:null,playing,file.original].find(sha=>sha&&now.fileId&&gameVersion(now.fileId,sha)&&!gameVersion(now.fileId,sha)!.error)??null;
   const games=shown?gameVersionFile(now.fileId!,shown)!.games:file.games;
   out[at]={bookingId:lesson.bookingId,student:lesson.student,topic:lesson.topic,start:lesson.start,fileId:now.fileId,sha256:now.version?.sha256??null,
    driveUrl:now.fileId?gameFileUrl(now.fileId):null,status:state,studentHasGame:playing!==null,
    problem:now.problem?PROBLEM[now.problem]:now.version?.error?explain(now.version.error):state==='broken'?`הסבבים צריכים להישאר על מטרות הלימוד של השיעור. צריך להחזיר את objectiveId במקום: ${newObjectives(file,now.version!).join(', ')}`:null,
    games:games.map(g=>({id:g.id,title:g.title,rounds:g.rounds.length,href:shown?`${driveGamePath(lesson.bookingId,now.fileId!,shown)}?view=game&game=${encodeURIComponent(g.id)}`:null}))};
  }
 }));
 // The file the student plays may also be the lesson's own edited file, found by its marker: one row is enough.
 const listed=out.filter((l,i)=>l.fileId===null||out.findIndex(o=>o.bookingId===l.bookingId&&o.fileId===l.fileId)===i);
 return {drive:drive?'ok':'unavailable',lessons:listed};
}

/** `api` is null when Google cannot be used now; the last versions read are listed instead. */
export function practiceGames(tutor:TutorIdentity,api:GoogleApi|null){return entries(tutor,api);}

/**
 * Approve the edit of one lesson's game file. `sha256` is what the tutor saw: if Drive holds anything else by now, nothing is approved.
 * Approving the same version twice is harmless.
 */
export async function approveGameEdit(tutor:TutorIdentity,input:{bookingId:number;fileId:string;sha256:string},api:GoogleApi):Promise<void>{
 if(!canAccessBooking(tutor,input.bookingId))throw Error('game_not_found');
 const result=await entries(tutor,api,input.bookingId);
 if(result.drive!=='ok')throw Error('drive_unavailable');
 const entry=result.lessons.find(l=>l.fileId===input.fileId);
 if(!entry)throw Error('game_not_found');
 if(entry.status==='unread')throw Error('drive_unavailable');
 if(entry.sha256!==input.sha256||['broken','missing','replaced'].includes(entry.status))throw Error('game_version_changed');
 if(entry.status!=='changed')return;
 // The list above may know this revision from an earlier visit. An approval rests on what the file holds at this moment.
 const now=await googleGamesDrive(api).read(input.fileId).catch(()=>{throw Error('drive_unavailable');});
 if(createHash('sha256').update(now.text).digest('hex')!==input.sha256)throw Error('game_version_changed');
 if(!canAccessBooking(tutor,input.bookingId))throw Error('game_not_found');
 approveGameVersion(input.fileId,input.sha256,tutor.teacherId);
}
