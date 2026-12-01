import {test} from 'node:test';
import assert from 'node:assert/strict';
import {D, N, cell, fileManual, handle, lesson, setCell, visible} from './lesson-delivery-fixture.mjs';

test('row movement after each final Sheet read cannot redirect a report confirmation',async()=>{
 const chosen=lesson('Chosen'),other=lesson('Other');
 for(const table of ['Students','Lessons','Materials','Assignments']){
  chosen.sheet.grids[table].push(...structuredClone(other.sheet.grids[table].slice(1)));
 }
 const select=suffix=>chosen.prefix+'-'+suffix;
 D.recordDeliveryIntent({bookingId:chosen.bookingId,reportId:fileManual(chosen.bookingId),materialIds:[select('games-file'),select('homework')]});
 let reads=0;
 chosen.sheet.afterRead=()=>{
  // read() has already cloned the response. Change which identities occupy the
  // positions it returned, including on the last read before reconciliation/grant.
  for(const table of ['Materials','Assignments']){
   const rows=chosen.sheet.grids[table];
   rows.splice(1,rows.length-1,...rows.slice(1).reverse());
  }
  reads++;
 };
 const delivered=await D.deliverLesson(chosen.bookingId,{enabled:()=>true,context:chosen.context});
 assert.equal(delivered.status,'applied',delivered.lastError);
 assert.ok(reads>=3,'reorder occurs at initial binding and again at the actual game and homework reads');
 assert.deepEqual(visible(chosen),{games:2,homework:1});
 assert.deepEqual(visible(other),{games:0,homework:0});
 for(const f of [chosen,other]){
  for(const suffix of ['games-file','homework'])assert.equal(cell(chosen.sheet,'Materials',f.prefix+'-'+suffix,'review_status'),'review');
  for(const suffix of ['games-assignment','homework-assignment'])assert.equal(cell(chosen.sheet,'Assignments',f.prefix+'-'+suffix,'status'),'draft');
 }
 assert.ok(chosen.sheet.writes.every(w=>w.key==='site_status'&&w.materialId.startsWith(chosen.prefix+'-')));
});

async function familyTasks(f){
 handle().prepare('UPDATE accounts SET email=? WHERE id=?').run(`receiver-${f.account.id}@example.test`,f.account.id);
 let tasks;
 assert.equal(await N.emailFamilyAfterReport(f.bookingId,{send:async email=>{tasks=email.tasks;return true;}}),'sent');
 return tasks;
}
function familyGoogleAccess(f){
 const insert=handle().prepare('INSERT INTO google_identities(subject,scope_kind,scope_id,email,created_at) VALUES(?,?,?,?,?)');
 for(const [kind,id] of [['student',f.student.id],['account',f.account.id]]){
  insert.run('fixture-'+kind+id,kind,id,kind+id+'@example.test',new Date().toISOString());
 }
}
test('a family notice includes directly Sheet-approved homework without a report delivery title',async()=>{
 delete process.env.NATIVE_STUDENT_DELIVERY_ENABLED;
 const f=lesson();familyGoogleAccess(f);
 const id=f.prefix+'-homework';
 setCell(f.sheet,'Materials',id,'review_status','approved');setCell(f.sheet,'Materials',id,'publication_status','published');
 setCell(f.sheet,'Materials',id,'release_id','manual');setCell(f.sheet,'Materials',id,'title','Manual worksheet');
 setCell(f.sheet,'Assignments',id+'-assignment','status','assigned');
 await f.sync();
 assert.deepEqual(await familyTasks(f),['Manual worksheet']);
});
test('a family notice names the accessible homework when games in the same report fail',async()=>{
 const f=lesson();familyGoogleAccess(f);
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[f.prefix+'-games-file',f.prefix+'-homework']});
 f.drive.read=async()=>{throw Error('games temporarily unavailable');};
 const delivery=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(delivery.status,'failed');assert.deepEqual(visible(f),{games:0,homework:1});
 assert.deepEqual(await familyTasks(f),[delivery.materials.find(m=>m.kind==='homework').title]);
});
test('withdrawal hides the homework from a family notice despite its historical applied receipt',async()=>{
 const f=lesson();familyGoogleAccess(f);
 const id=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[id]});
 assert.equal((await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context})).status,'applied');
 assert.deepEqual(visible(f),{games:0,homework:1});
 setCell(f.sheet,'Assignments',id+'-assignment','status','cancelled');await f.sync();
 setCell(f.sheet,'Assignments',id+'-assignment','status','draft');await f.sync();
 assert.deepEqual(visible(f),{games:0,homework:0});
 assert.equal(D.lessonDelivery(f.bookingId).status,'applied');
 assert.deepEqual(await familyTasks(f),[]);
});

test('a grant cannot follow an assignment rebound to another learner after the confirmation read',async()=>{
 const f=lesson(),other=lesson('Replacement'),id=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[id]});
 f.sheet.afterRead=()=>{
  delete f.sheet.afterRead;
  setCell(f.sheet,'Assignments',id+'-assignment','student_id','student-'+other.student.id);
  setCell(f.sheet,'Assignments',id+'-assignment','lesson_id','booking-'+other.bookingId);
 };
 const result=await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context});
 assert.equal(result.status,'failed');assert.equal(f.hw.created,0);
 assert.deepEqual(visible(f),{games:0,homework:0});assert.deepEqual(visible(other),{games:0,homework:0});
});

test('titles from a previous receipt cannot rename currently accessible homework',async()=>{
 const f=lesson();familyGoogleAccess(f);
 const id=f.prefix+'-homework';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[id]});
 assert.equal((await D.deliverLesson(f.bookingId,{enabled:()=>true,context:f.context})).status,'applied');
 handle().prepare('UPDATE lesson_deliveries SET release_id=? WHERE booking_id=?').run('stale-report',f.bookingId);
 const row=handle().prepare('SELECT h.task FROM homework h JOIN native_homework_delivery d ON d.homework_id=h.id WHERE d.material_id=?').get(id);
 assert.notEqual(row.task,D.lessonDelivery(f.bookingId).materials[0].title);
 assert.deepEqual(await familyTasks(f),[row.task]);
});
