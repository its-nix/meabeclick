import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {config,provider} from '../central-drive-fixture.mjs';
process.env.DB_PATH=join(mkdtempSync(join(tmpdir(),'native-games-publish-')),'db.sqlite');
const E=await import('../../src/lib/server/entities.ts');
const J=await import('../../src/lib/server/native-learning/jobs.ts');
const R=await import('../../src/lib/server/native-learning/register.ts');
const {getPilot}=await import('../../src/lib/server/visual-pilot.ts');
const {handle}=await import('../../src/lib/server/db.ts');
const {centralDriveApi}=await import('../../src/lib/server/central-drive/api.ts');
const receipt={version:1,state:'draft',sourceHash:'a'.repeat(64),reviewFolderId:'review-folder-id',slides:{id:'slides-native-id',url:'https://docs.google.com/presentation/d/slides-native-id/edit',mimeType:'x'},homework:{id:'homework-native-id',url:'https://docs.google.com/document/d/homework-native-id/edit',mimeType:'x'},activities:[],provenance:{kind:'fresh-booking-generation',bundleVersion:'v',sourceIds:['s']}};
let n=0;
function job(){n++;
 const account=E.createAccount({name:'S',credential:`pub-${n}`});const student=E.createStudent({code:`pub-${n}`,name:'S',accountId:account.id,credential:`pub-${n}`});
 const enrollment=E.upsertEnrollment({studentId:student.id,subject:'מתמטיקה',level:'כיתה יא · 3 יחידות',teacherId:null});
 const bookingId=E.reserveBooking({studentId:student.id,enrollmentId:enrollment.id,start:`2028-08-0${n}T10:00:00.000Z`,end:`2028-08-0${n}T11:30:00.000Z`,durationMin:90});
 J.enqueueNativeLesson({bookingId,studentId:student.id});return J.getNativeLessonJob(bookingId);
}
const PRACTICE='תרגול אחרי השיעור';
/** The site's real Drive client over a fake Drive: a workspace with the games folder and one review folder. */
async function workspace(){
 const p=provider(),open=async()=>{const api=centralDriveApi({access:p.access,fetch:p.fetch,checkpoint:{read:()=>null,write:()=>{}}});await api.prepare();return api;};
 const api=await open(),root=await api.folder('native-workspace','w',config.learningFolderId);
 const folders={gamesId:(await api.folder('native-games','games',root.id)).id,reviewFolderId:(await api.folder('review:1','review',root.id)).id};
 for(const f of p.files.values())f.permissions=[{id:'owner',type:'user',role:'owner'}];
 const json=()=>[...p.files.values()].filter(f=>f.mimeType==='application/json');
 const practice=()=>[...p.files.values()].find(f=>f.name===PRACTICE);
 return {p,open,api,folders,json,practice};
}
test('a games file is saved in the shared games folder and registered as a draft game Material with an Assignment',async()=>{
 const j=job(),bundle=getPilot().bundle,w=await workspace();
 const written=await R.writeNativeGamesFile(w.api,w.folders,bundle,j.bookingId);
 assert.equal(w.json().length,1);const [saved]=w.json();
 assert.deepEqual(w.practice().parents,[w.folders.gamesId]);assert.deepEqual(saved.parents,[w.practice().id]);
 const file=JSON.parse(saved.bytes.toString('utf8'));
 assert.equal(file.lessonRef,`booking-${j.bookingId}`);assert.ok(file.games.length>0);
 assert.equal(written.url,`https://drive.google.com/file/d/${saved.id}/view`);
 assert.deepEqual(await R.writeNativeGamesFile(await w.open(),w.folders,bundle,j.bookingId),written,'a retry writes nothing new');
 assert.equal(w.json().length,1);
 const records=R.nativeDraftRecords(j,receipt,'S',undefined,written);
 const m=records.Materials.find(x=>x.kind==='game'&&x.material_id.endsWith('-games-file'));
 assert.ok(m);assert.equal(m.review_status,'review');assert.equal(m.publication_status,'draft');assert.equal(m.release_id,'');assert.equal(m.content_sha256,written.sha256);assert.equal(m.audience,'student');
 assert.ok(records.Assignments.some(a=>a.material_id===m.material_id&&a.lesson_id===`booking-${j.bookingId}`&&a.status==='draft'));
});
test('a file saved earlier in the review folder is moved, not written again, and only between folders with the same access',async()=>{
 const j=job(),bundle=getPilot().bundle,w=await workspace();
 const first=await R.writeNativeGamesFile(w.api,w.folders,bundle,j.bookingId),[saved]=w.json();
 w.practice().permissions=[{id:'owner',type:'user',role:'owner'}];
 saved.parents=[w.folders.reviewFolderId];
 const shared=w.p.files.get(w.folders.reviewFolderId);shared.permissions=[...shared.permissions,{id:'tutor',type:'user',role:'reader'}];
 await R.writeNativeGamesFile(await w.open(),w.folders,bundle,j.bookingId);
 assert.deepEqual(saved.parents,[w.folders.reviewFolderId],'a tutor who can read the review folder keeps the file');
 shared.permissions=shared.permissions.slice(0,1);
 assert.deepEqual(await R.writeNativeGamesFile(await w.open(),w.folders,bundle,j.bookingId),first);
 assert.deepEqual(saved.parents,[w.practice().id]);assert.equal(w.json().length,1);
});
test('a retry keeps the edit a person made and the folder they chose',async()=>{
 const j=job(),bundle=getPilot().bundle,w=await workspace();
 const first=await R.writeNativeGamesFile(w.api,w.folders,bundle,j.bookingId),[saved]=w.json();
 const edited=Buffer.from('{"edited":true}');Object.assign(saved,{bytes:edited,size:String(edited.length),md5Checksum:'f'.repeat(32),parents:['chosenByTutor1']});
 assert.deepEqual(await R.writeNativeGamesFile(await w.open(),w.folders,bundle,j.bookingId),first);
 assert.equal(w.json().length,1);assert.equal(saved.bytes,edited);assert.deepEqual(saved.parents,['chosenByTutor1']);
});
test('a deleted or publicly shared file stops the save instead of being written again',async()=>{
 for(const [change,reason] of [[{trashed:true},/conflict/],[{permissions:[{type:'anyone'}]},/privacy/]]){
  const j=job(),bundle=getPilot().bundle,w=await workspace();
  await R.writeNativeGamesFile(w.api,w.folders,bundle,j.bookingId);Object.assign(w.json()[0],change);
  await assert.rejects(R.writeNativeGamesFile(await w.open(),w.folders,bundle,j.bookingId),reason);
  assert.equal(w.json().length,1);
 }
});
test('no games means no file and no Materials row; old call shape unchanged',async()=>{
 const j=job();const api={async folder(){throw Error('must not write');}};
 assert.equal(await R.writeNativeGamesFile(api,{gamesId:'g',reviewFolderId:'f'},{...getPilot().bundle,games:[]},j.bookingId),null);
 assert.ok(!R.nativeDraftRecords(j,receipt,'S').Materials.some(m=>m.material_id.endsWith('-games-file')));
});
test('the games-file Material is a google_drive file, not a website',async()=>{
 const j=job();
 const written={url:'https://drive.google.com/file/d/games-file-id-123/view',sha256:'a'.repeat(64)};
 const records=R.nativeDraftRecords(j,receipt,'S',undefined,written);
 assert.equal(records.Materials.find(x=>x.material_id.endsWith('-games-file')).provider,'google_drive');
});
