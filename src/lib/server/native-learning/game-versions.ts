/** The versions of a practice-game file read from Drive, and which one a person approved. */
import {createHash} from 'node:crypto';
import {handle,inTransaction} from '../db.ts';
import {gamesShell,parseGamesFile,type GamesDrive} from './games.ts';
import type {GamesFile} from './games-file.ts';

export interface GameVersion {fileId:string;sha256:string;bookingId:number;revision:string;error:string|null;seenAt:string;approvedAt:string|null}
const COLUMNS='file_id,sha256,booking_id,revision,error,seen_at,approved_at';
const version=(r:Record<string,unknown>):GameVersion=>({fileId:String(r.file_id),sha256:String(r.sha256),bookingId:Number(r.booking_id),revision:String(r.revision),
 error:r.error===null?null:String(r.error),seenAt:String(r.seen_at),approvedAt:r.approved_at===null?null:String(r.approved_at)});

function problem(text:string,bookingId:number):string|null{
 try{parseGamesFile(text,`booking-${bookingId}`);return null;}catch(e){return String((e as Error).message).slice(0,500);}
}
/** Keep one version. Reading the same content again only notes when and at which Drive revision it was last seen. */
export function recordGameVersion(input:{fileId:string;bookingId:number;revision:string;text:string}):GameVersion{
 const sha256=createHash('sha256').update(input.text).digest('hex');
 handle().prepare(`INSERT INTO game_file_versions(file_id,sha256,booking_id,revision,content,error,seen_at) VALUES(?,?,?,?,?,?,?)
  ON CONFLICT(file_id,sha256) DO UPDATE SET revision=excluded.revision,seen_at=excluded.seen_at`).run(input.fileId,sha256,input.bookingId,input.revision,input.text,problem(input.text,input.bookingId),new Date().toISOString());
 return gameVersion(input.fileId,sha256)!;
}
export function gameVersion(fileId:string,sha256:string):GameVersion|null{
 const row=handle().prepare(`SELECT ${COLUMNS} FROM game_file_versions WHERE file_id=? AND sha256=?`).get(fileId,sha256);
 return row?version(row):null;
}
export function gameVersionAt(fileId:string,revision:string):GameVersion|null{
 const row=handle().prepare(`SELECT ${COLUMNS} FROM game_file_versions WHERE file_id=? AND revision=?`).get(fileId,revision);
 return row?version(row):null;
}
export function lastGameVersion(fileId:string):GameVersion|null{
 const row=handle().prepare(`SELECT ${COLUMNS} FROM game_file_versions WHERE file_id=? ORDER BY seen_at DESC,rowid DESC LIMIT 1`).get(fileId);
 return row?version(row):null;
}
/** The games of one stored version; null when it is unknown or the site could not use it. */
export function gameVersionFile(fileId:string,sha256:string):GamesFile|null{
 const row=handle().prepare('SELECT booking_id,content FROM game_file_versions WHERE file_id=? AND sha256=? AND error IS NULL').get(fileId,sha256);
 return row?parseGamesFile(String(row.content),`booking-${row.booking_id}`):null;
}
/** A person accepts this exact content. It replaces any earlier approval of the file, so going back to an older version works too. */
export function approveGameVersion(fileId:string,sha256:string,teacherId:number|null):void{
 inTransaction(()=>{
  const found=gameVersion(fileId,sha256);
  if(!found)throw Error('game_version_unknown');
  if(found.error)throw Error('game_version_invalid');
  handle().prepare(`UPDATE game_file_versions SET approved_by=?,approved_at=?,
   approval=(SELECT COALESCE(MAX(approval),0)+1 FROM game_file_versions WHERE file_id=?) WHERE file_id=? AND sha256=?`)
   .run(teacherId,new Date().toISOString(),fileId,fileId,sha256);
 });
}
export function approvedGameSha(fileId:string):string|null{
 const row=handle().prepare('SELECT sha256 FROM game_file_versions WHERE file_id=? AND approval IS NOT NULL ORDER BY approval DESC LIMIT 1').get(fileId);
 return row?String(row.sha256):null;
}
/** The file as Drive has it now, or the approved edit itself when Drive already holds a newer draft: saving a draft must not hold back what was approved. */
export function approvedGameDrive(drive:GamesDrive,expected:string):GamesDrive{
 return {async read(fileId){
  const file=await drive.read(fileId);
  if(createHash('sha256').update(file.text).digest('hex')===expected)return file;
  const row=handle().prepare('SELECT revision,content FROM game_file_versions WHERE file_id=? AND sha256=? AND approval IS NOT NULL').get(fileId,expected);
  return row?{revisionId:String(row.revision),text:String(row.content)}:file;
 }};
}
/** Whether a person ever approved this content. A live copy stays valid while a newer approval waits to be copied. */
export function wasGameVersionApproved(fileId:string,sha256:string):boolean{
 return !!handle().prepare('SELECT 1 FROM game_file_versions WHERE file_id=? AND sha256=? AND approval IS NOT NULL').get(fileId,sha256);
}

/** SQL: whether the live copy in `native_games` named `alias` holds a file the site wrote (bind its sha256) or an edit of it a person approved. */
export const acceptedCopy=(alias:string)=>`(${alias}.content_sha256=? OR EXISTS(SELECT 1 FROM game_file_versions v
 WHERE v.file_id=${alias}.source_file_id AND v.sha256=${alias}.content_sha256 AND v.approval IS NOT NULL))`;

/** Staff preview of one exact version read from Drive. */
export const driveGamePath=(bookingId:number,fileId:string,sha256:string)=>`/app/native-review-activities/${bookingId}~drive-${fileId}~${sha256}`;
export function driveGameRef(id:string){
 const match=/^([1-9]\d{0,14})~drive-([\w-]{10,200})~([a-f0-9]{64})$/.exec(id);
 return match?{bookingId:Number(match[1]),fileId:match[2],sha256:match[3]}:null;
}
export function driveGameSource(ref:{bookingId:number;fileId:string;sha256:string}){
 const file=gameVersion(ref.fileId,ref.sha256)?.bookingId===ref.bookingId?gameVersionFile(ref.fileId,ref.sha256):null;
 return file?{bundle:gamesShell(file.games),version:ref.sha256}:null;
}
