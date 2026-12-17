// A practice game is based on its JSON in Drive. These pin who decides what a
// student plays: an edit in Drive reaches nobody until a person approves that
// exact version, and approving it never takes the old copy away first.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {D, FID, G, handle, lesson, setCell, sha, fileManual, visible} from './lesson-delivery-fixture.mjs';
const V=await import('../../src/lib/server/native-learning/game-versions.ts');

const edited=(f,title)=>{const file=JSON.parse(f.text);file.games[0].title=title;return JSON.stringify(file,null,1);};
function live(suffix){
 const f=lesson(suffix);f.fid=FID+suffix;f.material=f.prefix+'-games-file';
 f.text=G.gamesFileText(G.exportGamesFile(JSON.parse(handle().prepare('SELECT snapshot FROM native_lesson_jobs WHERE booking_id=?').get(f.bookingId).snapshot).authored.bundle,`booking-${f.bookingId}`));
 f.now=f.text;f.rev=1;
 f.drive.read=async id=>{if(id!==f.fid||f.now===null)throw Error('games_file_invalid: file');return {revisionId:`rev${f.rev}`,text:f.now};};
 f.edit=text=>{f.now=text;f.rev++;return V.recordGameVersion({fileId:f.fid,bookingId:f.bookingId,revision:`rev${f.rev}`,text});};
 f.deliver=async()=>{D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[f.material]});return D.deliverLesson(f.bookingId,{context:f.context});};
 f.titles=()=>G.approvedGamesForStudent(f.student.id,f.bookingId).map(g=>g.title);
 return f;
}

test('every version read from Drive is kept once; a broken one is kept with its error and can never be approved',()=>{
 const f=live('-keep');
 const first=f.edit(f.text),again=V.recordGameVersion({fileId:f.fid,bookingId:f.bookingId,revision:'later',text:f.text});
 assert.equal(first.sha256,sha(f.text));assert.equal(first.error,null);assert.deepEqual({...again,revision:first.revision,seenAt:first.seenAt},first);
 const broken=f.edit('{"version":1');
 assert.match(broken.error,/^games_file_invalid: json/);
 assert.throws(()=>V.approveGameVersion(f.fid,broken.sha256,null),/game_version_invalid/);
 assert.throws(()=>V.approveGameVersion(f.fid,'0'.repeat(64),null),/game_version_unknown/);
 const other=f.edit(f.text.replace(`booking-${f.bookingId}`,'booking-999999'));
 assert.match(other.error,/lesson/);
 assert.equal(V.approvedGameSha(f.fid),null);
 assert.equal(handle().prepare('SELECT count(*) n FROM game_file_versions WHERE file_id=?').get(f.fid).n,3);
});

test('the newest approval is the approved version, also when it goes back to an older one',()=>{
 const f=live('-order'),a=f.edit(f.text),b=f.edit(edited(f,'שינוי'));
 V.approveGameVersion(f.fid,a.sha256,null);V.approveGameVersion(f.fid,b.sha256,null);
 assert.equal(V.approvedGameSha(f.fid),b.sha256);
 V.approveGameVersion(f.fid,a.sha256,null);
 assert.equal(V.approvedGameSha(f.fid),a.sha256);
});

test('a live lesson keeps its approved copy while Drive changes or breaks, and switches only after approval',async()=>{
 const f=live('-live'),before=(await f.deliver(),f.titles());
 assert.equal(before.length,2);
 const change=f.edit(edited(f,'כותרת חדשה'));
 await f.sync();assert.deepEqual(f.titles(),before);
 V.approveGameVersion(f.fid,change.sha256,null);
 const result=await f.sync();
 assert.equal(result.rejected,0);assert.deepEqual(result.withdrawn,[]);
 assert.equal(f.titles()[0],'כותרת חדשה');
 await f.sync();assert.equal(f.titles()[0],'כותרת חדשה','a later pass keeps the approved edit');
 f.edit('not json');
 await f.sync();assert.equal(f.titles()[0],'כותרת חדשה');
 f.now=null;
 await f.sync();assert.equal(f.titles()[0],'כותרת חדשה','a file missing in Drive takes nothing away');
});

test('an approved edit that could not be copied yet never withdraws the live copy',async()=>{
 const f=live('-gap');await f.deliver();const original=f.titles();
 const one=f.edit(edited(f,'ראשון'));V.approveGameVersion(f.fid,one.sha256,null);await f.sync();
 assert.equal(f.titles()[0],'ראשון');
 // The second edit is approved, Drive fails, and new releases are switched off: the first edit must survive all of it.
 const two=f.edit(edited(f,'שני'));V.approveGameVersion(f.fid,two.sha256,null);
 const text=f.now;f.now=null;process.env.NATIVE_STUDENT_DELIVERY_ENABLED='false';
 const failed=await f.sync();
 assert.equal(failed.rejected,1);assert.deepEqual(failed.withdrawn,[]);assert.equal(f.titles()[0],'ראשון');
 process.env.NATIVE_STUDENT_DELIVERY_ENABLED='true';f.now=text;
 await f.sync();assert.equal(f.titles()[0],'שני');
 assert.notDeepEqual(f.titles(),original);
});

test('an edit made before the lesson is approved blocks release until that edit is approved',async()=>{
 const f=live('-early'),change=f.edit(edited(f,'לפני אישור'));
 const refused=await f.deliver();
 assert.equal(refused.status,'failed');assert.equal(visible(f).games,0);
 V.approveGameVersion(f.fid,change.sha256,null);
 const done=await D.deliverLesson(f.bookingId,{context:f.context,force:true});
 assert.equal(done.status,'applied');assert.equal(f.titles()[0],'לפני אישור');
});

test('a newer draft in Drive does not hold back the edit that was approved',async()=>{
 const f=live('-draft'),approved=f.edit(edited(f,'אושר'));
 V.approveGameVersion(f.fid,approved.sha256,null);
 f.edit(edited(f,'טיוטה'));
 assert.equal((await f.deliver()).status,'applied');
 assert.equal(f.titles()[0],'אושר');
 const row=handle().prepare('SELECT DISTINCT content_sha256 s,source_revision r FROM native_games WHERE booking_id=?').get(f.bookingId);
 assert.deepEqual({...row},{s:approved.sha256,r:approved.revision});
});

test('approving an edit releases nothing by itself, and a withdrawal still withdraws an approved edit',async()=>{
 const f=live('-withdraw'),change=f.edit(edited(f,'ערוך'));
 V.approveGameVersion(f.fid,change.sha256,null);
 await f.sync();assert.equal(visible(f).games,0);
 await f.deliver();assert.equal(visible(f).games,2);
 setCell(f.sheet,'Materials',f.material,'publication_status','retired');
 await f.sync();assert.equal(visible(f).games,0);
});
