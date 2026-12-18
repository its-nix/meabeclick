// The page that lists every game reads the JSON files in Drive. These pin what
// it says about each file, who may see and approve it, and that a tutor can only
// approve the exact content that is still in Drive.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {D, FID, G, Store, handle, lesson, sha, fileManual} from './lesson-delivery-fixture.mjs';
const L=await import('../../src/lib/server/native-learning/game-library.ts');
const V=await import('../../src/lib/server/native-learning/game-versions.ts');
const A=await import('../../src/lib/server/native-learning/activity-source.ts');
const {blobMarker}=await import('../../src/lib/server/central-drive/api.ts');
const OWNER={teacherId:null,role:'owner'},SCOPE='scope-1',MAIL='owner@example.test';

const drive={files:[],down:false,downloads:0,lists:0};
const api={scope:SCOPE,ownerEmail:MAIL,
 async json(url){
  if(drive.down)throw Error('google');
  const u=new URL(url);
  if(u.pathname.endsWith('/files')){drive.lists++;return {files:drive.files.map(({text,...f})=>f)};}
  const {text,...file}=drive.files.find(f=>f.id===u.pathname.split('/').pop())??{};return file;
 },
 async request(url){drive.downloads++;return new Response(drive.files.find(f=>f.id===new URL(url).pathname.split('/').pop()).text);}};
function setup(suffix,options){
 const f=lesson(suffix,options);f.fid=FID+suffix;f.material=f.prefix+'-games-file';
 const bundle=JSON.parse(handle().prepare('SELECT snapshot FROM native_lesson_jobs WHERE booking_id=?').get(f.bookingId).snapshot).authored.bundle;
 f.text=G.gamesFileText(G.exportGamesFile(bundle,`booking-${f.bookingId}`));
 f.file={id:f.fid,mimeType:'application/json',headRevisionId:'r1',trashed:false,size:'100',permissions:[{type:'user'}],owners:[{emailAddress:MAIL}],
  appProperties:{meaCentralScope:SCOPE,meaCentralKey:blobMarker({role:'game',mimeType:'application/json',sha256:sha(f.text)})},text:f.text};
 drive.files.push(f.file);
 f.drive.read=async()=>({revisionId:f.file.headRevisionId,text:f.file.text});
 f.edit=text=>{f.file.text=text;f.file.headRevisionId+='+';};
 f.retitle=title=>{const file=JSON.parse(f.text);file.games[0].title=title;f.edit(JSON.stringify(file));};
 f.rows=async(tutor=OWNER,with_=api)=>(await L.practiceGames(tutor,with_)).lessons.filter(l=>l.bookingId===f.bookingId);
 f.row=async(...a)=>{const rows=await f.rows(...a);assert.equal(rows.length,1);return rows[0];};
 f.approve=(sha256,tutor=OWNER)=>L.approveGameEdit(tutor,{bookingId:f.bookingId,fileId:f.fid,sha256},api);
 f.release=()=>{D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[f.material]});return D.deliverLesson(f.bookingId,{context:f.context});};
 return f;
}

test('a lesson\'s game is listed from its Drive file and moves from waiting to live to changed to live',async()=>{
 const f=setup('-flow');
 let row=await f.row();
 assert.equal(row.status,'waiting');assert.equal(row.studentHasGame,false);assert.equal(row.sha256,sha(f.text));
 assert.equal(row.driveUrl,`https://drive.google.com/file/d/${f.fid}/view`);assert.equal(row.student,'Learner');assert.equal(row.topic,'התפלגות נורמלית');
 assert.equal(row.games.length,2);assert.ok(row.games.every(g=>g.rounds>0&&g.title));
 await f.release();
 assert.equal((await f.row()).status,'live');
 f.retitle('כותרת מ־Drive');
 row=await f.row();
 assert.equal(row.status,'changed');assert.equal(row.studentHasGame,true);assert.equal(row.games[0].title,'כותרת מ־Drive','the page shows the file in Drive');
 await f.approve(row.sha256);
 assert.equal((await f.row()).status,'updating');
 await f.sync();
 assert.equal((await f.row()).status,'live');
 await f.approve(row.sha256);
 assert.equal((await f.row()).status,'live','approving twice is harmless');
 f.edit(f.text);
 assert.equal((await f.row()).status,'changed','going back to the first version is also an edit');
});

test('content is downloaded only when its Drive revision is new',async()=>{
 const f=setup('-cache');await f.row();
 const before=drive.downloads,lists=drive.lists;
 await f.row();
 assert.equal(drive.downloads,before);assert.equal(drive.lists,lists+1);
 f.edit(f.text);await f.row();assert.equal(drive.downloads,before+1);
 await f.row();assert.equal(drive.downloads,before+1);
});

test('the preview plays the exact version in Drive, only for its own lesson',async()=>{
 const f=setup('-preview'),other=setup('-preview2');f.retitle('לצפייה');
 const row=await f.row(),url=new URL(row.games[0].href,'http://x'),id=decodeURIComponent(url.pathname.split('/').pop());
 const source=A.staffActivity(id);
 assert.equal(source.bookingId,f.bookingId);
 assert.equal(source.read().version,row.sha256);assert.equal(source.read().bundle.games[0].title,'לצפייה');
 assert.equal(url.searchParams.get('game'),row.games[0].id);
 assert.equal(A.staffActivity(id.replace(/^\d+/,String(other.bookingId))).read(),null,'another lesson number does not open it');
 assert.equal(A.staffActivity(id.slice(0,-1)+(id.endsWith('0')?'1':'0')).read(),null);
 assert.equal(A.staffActivity('sample').bookingId,null);
});

test('a broken file says what to fix, keeps the student\'s copy and cannot be approved',async()=>{
 const f=setup('-broken');await f.release();await f.row();
 f.edit('{"version":1,');
 const row=await f.row();
 assert.equal(row.status,'broken');assert.equal(row.studentHasGame,true);assert.match(row.problem,/JSON/);assert.doesNotMatch(row.problem,/games_file_invalid/);
 assert.equal(row.games.length,2);assert.ok(row.games[0].href,'the version the student plays can still be opened');
 await assert.rejects(f.approve(row.sha256),/game_version_changed/);
 f.file.permissions=[{type:'anyone'}];f.edit(f.text);
 assert.equal((await f.row()).status,'broken');
 await assert.rejects(f.approve(sha(f.text)),/game_version_changed/);
});

test('a file edited again after the tutor opened it is not approved',async()=>{
 const f=setup('-race');f.retitle('ראשון');const seen=await f.row();
 f.retitle('שני');
 await assert.rejects(f.approve(seen.sha256),/game_version_changed/);
 assert.equal(V.approvedGameSha(f.fid),null);
 const now=await f.row();await f.approve(now.sha256);
 assert.equal(V.approvedGameSha(f.fid),now.sha256);
});

test('approval reads the file again even when the list still shows the revision the tutor saw',async()=>{
 const f=setup('-reread');f.retitle('נראה');const {sha256}=await f.row();
 f.file.text=f.text.replace('{','{ ');
 await assert.rejects(f.approve(sha256),/game_version_changed/);
 const request=api.request;api.request=async()=>{throw Error('google');};
 try{await assert.rejects(f.approve(sha256),/drive_unavailable/);}finally{api.request=request;}
 assert.equal(V.approvedGameSha(f.fid),null);
});

test('a deleted file is shown as missing and a second copy is refused',async()=>{
 const f=setup('-gone');await f.row();
 f.file.trashed=true;
 const row=await f.row();
 assert.equal(row.status,'missing');assert.equal(row.games.length,2);assert.match(row.problem,/Drive/);
 await assert.rejects(f.approve(sha(f.text)),/game_version_changed/);
 f.file.trashed=false;drive.files.push({...f.file,id:'copyOfGamesFile1'});
 assert.equal((await f.row()).status,'broken');
 drive.files.pop();
});

test('without Google the last versions read are listed and nothing can be approved',async()=>{
 const f=setup('-offline'),never=setup('-never');
 f.retitle('נקרא לאחרונה');await L.practiceGames(OWNER,{...api,json:async url=>{const r=await api.json(url);return r.files?{files:r.files.filter(x=>x.id!==never.fid)}:r;}});
 drive.down=true;
 try{
  for(const client of [api,null]){
   const page=await L.practiceGames(OWNER,client),row=page.lessons.find(l=>l.bookingId===f.bookingId);
   assert.equal(page.drive,'unavailable');
   assert.equal(row.status,'changed');assert.equal(row.games[0].title,'נקרא לאחרונה');
   const unread=page.lessons.find(l=>l.bookingId===never.bookingId);
   assert.equal(unread.status,'unread');assert.equal(unread.games.length,2);assert.equal(unread.games[0].href,null);
  }
  await assert.rejects(f.approve('0'.repeat(64)),/drive_unavailable/);
 }finally{drive.down=false;}
});

test('without Google a live edited game is listed once',async()=>{
 const f=setup('-offline-live');await f.release();
 f.retitle('ערוך וחי');const {sha256}=await f.row();await f.approve(sha256);await f.sync();
 drive.down=true;
 try{const row=await f.row();assert.equal(row.status,'live');assert.equal(row.fileId,f.fid);assert.equal(row.games[0].title,'ערוך וחי');}
 finally{drive.down=false;}
});

test('a tutor sees, previews and approves only the lessons they teach',async()=>{
 const add=handle().prepare("INSERT INTO teachers(name,active,role) VALUES(?,1,'tutor')");
 const mine={teacherId:Number(add.run('Mine').lastInsertRowid),role:'tutor'},other={teacherId:Number(add.run('Other').lastInsertRowid),role:'tutor'};
 const f=setup('-mine',{bookingTutor:mine.teacherId});f.retitle('שלי');
 const row=await f.row(mine);
 assert.deepEqual(await f.rows(other),[]);
 await assert.rejects(f.approve(row.sha256,other),/game_not_found/);
 const foreign=setup('-foreign',{bookingTutor:other.teacherId});await foreign.row();
 await assert.rejects(L.approveGameEdit(mine,{bookingId:f.bookingId,fileId:foreign.fid,sha256:sha(foreign.text)},api),/game_not_found/);
 await f.approve(row.sha256,mine);
 assert.equal(handle().prepare('SELECT approved_by FROM game_file_versions WHERE file_id=? AND approval IS NOT NULL').get(f.fid).approved_by,mine.teacherId);
});

const candidate=(f,release,{id,text,state='review'})=>handle().prepare('INSERT INTO native_practice_candidates(release_id,booking_id,state,candidate) VALUES(?,?,?,?)').run(release,f.bookingId,state,
 JSON.stringify({replaceGames:true,games:{id,url:'x',sha256:sha(text)},bundle:{games:JSON.parse(text).games}}));
test('the file the current report sends is the one to approve; practice from an earlier report is only kept',async()=>{
 const f=setup('-practice'),file=JSON.parse(f.text);file.games.forEach((g,i)=>{g.title=`אחרי הדוח ${i}`;});
 const text=JSON.stringify(file),id='practiceGamesFile1';
 drive.files.push({...f.file,id,text,appProperties:{...f.file.appProperties,meaCentralKey:'b'.repeat(64)}});
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[f.material]});
 const release=D.lessonDelivery(f.bookingId).releaseId;
 candidate(f,release,{id,text});
 let rows=await f.rows();
 assert.deepEqual(rows.map(r=>[r.fileId,r.status]),[[id,'waiting'],[f.fid,'replaced']]);
 assert.equal(rows[0].games[0].title,'אחרי הדוח 0');
 await assert.rejects(f.approve(sha(f.text)),/game_version_changed/);
 // The report is corrected: another release, which sends the lesson's own file again.
 handle().prepare('UPDATE native_practice_candidates SET release_id=? WHERE release_id=?').run('report-'+'a'.repeat(16),release);
 f.retitle('עריכה אחרי תיקון הדוח');
 rows=await f.rows();
 assert.deepEqual(rows.map(r=>[r.fileId,r.status]),[[id,'replaced'],[f.fid,'changed']]);
 await f.approve(sha(f.file.text));
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
 assert.equal(G.approvedGamesForStudent(f.student.id,f.bookingId)[0].title,'עריכה אחרי תיקון הדוח');
});

test('practice the student already has stays the one in use when a later one is prepared for the same report',async()=>{
 const f=setup('-given');await f.release();
 const {releaseId}=D.lessonDelivery(f.bookingId),text=f.text.replace('{','{ '),given='givenPracticeFile1',later='laterPracticeFile1';
 for(const [id,key] of [[given,'c'],[later,'d']])drive.files.push({...f.file,id,text,appProperties:{...f.file.appProperties,meaCentralKey:key.repeat(64)}});
 handle().prepare('UPDATE native_games SET source_file_id=?,content_sha256=? WHERE booking_id=?').run(given,sha(text),f.bookingId);
 candidate(f,`${releaseId}~${'e'.repeat(64)}`,{id:given,text,state:'approved'});
 candidate(f,releaseId,{id:later,text});
 assert.deepEqual((await f.rows()).map(r=>[r.fileId,r.status]),[[later,'replaced'],[given,'live'],[f.fid,'replaced']]);
});

test('an edit cannot bring in a learning goal the lesson did not have, and a file that is too large says so',async()=>{
 const f=setup('-goals');await f.release();
 const file=JSON.parse(f.text);file.objectives.push({id:'never-taught',title:'לא נלמד'});file.games[0].rounds[0].objectiveId='never-taught';
 f.edit(JSON.stringify(file));
 let row=await f.row();
 assert.equal(row.status,'broken');assert.match(row.problem,/never-taught/);
 await assert.rejects(f.approve(row.sha256),/game_version_changed/);
 f.edit(f.text);f.file.size=String(600*1024);
 row=await f.row();
 assert.equal(row.status,'broken');assert.match(row.problem,/גדול מדי/);assert.equal(row.studentHasGame,true);
});
