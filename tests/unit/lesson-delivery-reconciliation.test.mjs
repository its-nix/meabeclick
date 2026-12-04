import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confirmedCoverage, sha, D, H, cell, fileManual, handle, lesson, setCell, visible} from './lesson-delivery-fixture.mjs';

test('a pending material grant follows the booking tutor when another tutor teaches the enrollment', () => {
  const db = handle();
  const addTeacher = db.prepare('INSERT INTO teachers (name, active) VALUES (?, 1)');
  const bookingTutor = Number(addTeacher.run('Booking tutor').lastInsertRowid);
  const enrollmentTutor = Number(addTeacher.run('Enrollment tutor').lastInsertRowid);
  const f = lesson('', { bookingTutor, enrollmentTutor });
  D.recordDeliveryIntent({bookingId:f.bookingId, reportId:fileManual(f.bookingId), materialIds:[f.prefix+'-homework']});
  const pending = teacher => D.deliveriesAwaitingRetry(teacher, f.student.id).map(row => row.bookingId);
  assert.deepEqual(pending(bookingTutor), [f.bookingId]);
  assert.deepEqual(pending(enrollmentTutor), []);
  db.prepare('UPDATE bookings_v2 SET teacher_id=NULL WHERE id=?').run(f.bookingId);
  assert.deepEqual(pending(enrollmentTutor), [f.bookingId]);
  assert.deepEqual(pending(bookingTutor), []);
});

test('the owner gate is checked again after the Sheet read before persisting authorization',async()=>{
 const f=lesson();let enabled=true;
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[f.prefix+'-homework']});
 f.sheet.afterRead=()=>{enabled=false;};
 const result=await D.deliverLesson(f.bookingId,{enabled:()=>enabled,context:f.context});
 assert.equal(result.status,'disabled');
 assert.equal(handle().prepare('SELECT count(*) n FROM report_material_authorizations WHERE booking_id=?').get(f.bookingId).n,0);
 assert.deepEqual(visible(f),{games:0,homework:0});
});

test('timer after restart cannot consume persisted report grants with the owner gate off', async () => {
 const f = lesson();
 const homework = f.prefix+'-homework';
 const games = f.prefix+'-games-file';
 D.recordDeliveryIntent({bookingId:f.bookingId, reportId:fileManual(f.bookingId), materialIds:[homework,games]});
 const failed = await D.deliverLesson(f.bookingId, {context:async () => ({
  ...await f.context(), sync:async () => { throw Error('drive_unavailable'); },
 })});
 assert.equal(failed.status,'failed');
 assert.equal(handle().prepare('SELECT count(*) n FROM report_material_authorizations WHERE booking_id=? AND revoked=0').get(f.bookingId).n,2);

 process.env.NATIVE_STUDENT_DELIVERY_ENABLED = 'false';
 await f.sync();
 assert.deepEqual(visible(f),{games:0,homework:0});
 assert.equal(f.hw.created,0);

 // A withdrawal observed while disabled must still take effect when delivery resumes.
 setCell(f.sheet,'Assignments',homework+'-assignment','status','cancelled');
 await f.sync();
 setCell(f.sheet,'Assignments',homework+'-assignment','status','draft');
 process.env.NATIVE_STUDENT_DELIVERY_ENABLED = 'true';
 await f.sync();
 assert.deepEqual(visible(f),{games:2,homework:0});
});

for (const [table, field, withdrawn] of [['Assignments','status','cancelled'], ['Materials','review_status','retired']]) {
  test(`a combined ${table} withdrawal and reassignment permanently revokes the report grant`, async () => {
    const f = lesson();
    const material = f.prefix + '-homework';
    const row = table === 'Assignments' ? material + '-assignment' : material;
    D.recordDeliveryIntent({bookingId:f.bookingId,reportId:fileManual(f.bookingId),materialIds:[material]});
    const failed = await D.deliverLesson(f.bookingId, {context:async () => ({
      ...await f.context(), sync:async () => { throw Error('interrupted'); },
    })});
    assert.equal(failed.status, 'failed');
    const prior = cell(f.sheet, table, row, field);
    setCell(f.sheet, table, row, field, withdrawn);
    setCell(f.sheet, table, row, 'student_id', 'student-other');
    await f.sync();
    assert.equal(handle().prepare('SELECT revoked FROM report_material_authorizations WHERE booking_id=?').get(f.bookingId).revoked, 1);
    setCell(f.sheet, table, row, 'student_id', 'student-' + f.student.id);
    setCell(f.sheet, table, row, field, prior);
    await f.sync();
    assert.equal(f.hw.created, 0);
    assert.equal(visible(f).homework, 0);
  });
}

test('correcting a failed delivery cancels pending grants and preserves individually delivered materials', async t => {
 for (const partial of [false,true]) await t.test(partial?'homework already delivered':'nothing delivered',async()=>{
  const f=lesson(), reportId=fileManual(f.bookingId);
  const save=materialIds=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds});
  const homework=f.prefix+'-homework', games=f.prefix+'-games-file';
  save([homework,games]);
  const failed=await D.deliverLesson(f.bookingId,{context:async()=>({
   ...await f.context(),sync:async()=>{
    if(partial) await H.syncHomeworkShares({sheet:D.reportApprovalSheet(f.sheet,'fixture-'+f.bookingId),api:f.hw});
    throw Error('interrupted');
   },
  })});
  assert.equal(failed.status,'failed');
  assert.deepEqual(visible(f),{games:0,homework:Number(partial)});
  save([]);
  assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
  await f.sync();
  assert.deepEqual(visible(f),{games:0,homework:Number(partial)});
  save([games]);
  assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
  assert.deepEqual(visible(f),{games:2,homework:Number(partial)});
 });
});

test('deselecting partially delivered practice preserves the published games and their publication check', async () => {
  const f = lesson();
  const reportId = fileManual(f.bookingId);
  const games = f.prefix + '-games-file';
  const save = materialIds => D.recordDeliveryIntent({ bookingId: f.bookingId, reportId, materialIds });
  save([games, f.prefix + '-homework']);
  f.hw.ensure = async () => { throw Error('drive_unavailable'); };
  assert.equal((await D.deliverLesson(f.bookingId, { context: f.context })).status, 'failed');
  assert.deepEqual(visible(f), { games: 2, homework: 0 });

  save([]);
  const sheet = D.reportApprovalSheet(f.sheet, 'fixture-' + f.bookingId);
  const snapshot = await sheet.read();
  // An unchanged game normally skips the download. Exercise the write guard as well.
  assert.equal(typeof snapshot.beforeMaterialPublish, 'function');
  assert.doesNotThrow(() => snapshot.beforeMaterialPublish(games));
  const result = await f.sync();
  assert.equal(result.approved, 1);
  assert.deepEqual(result.rejections, []);
  assert.deepEqual(visible(f), { games: 2, homework: 0 });
});

test('a correction during a scheduled games download fences the pending publication',async()=>{
 const f=lesson(),reportId=fileManual(f.bookingId),id=f.prefix+'-games-file';
 D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[id]});
 await D.deliverLesson(f.bookingId,{context:async()=>({...await f.context(),sync:async()=>{throw Error('interrupted');}})});
 const read=f.drive.read;
 f.drive.read=async fileId=>{
  D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[]});
  return read(fileId);
 };
 const result=await f.sync();
 assert.deepEqual(result.rejections,[{materialId:id,code:'delivery_changed'}]);
 assert.equal(visible(f).games,0);
});

for (const refile of [false,true]) {
 test(`replacing the receipt during a scheduled game download prevents publication (refile=${refile})`,async()=>{
  const f=lesson(),reportId=fileManual(f.bookingId),id=f.prefix+'-games-file';
  const save=()=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[id]});
  const original=save();
  const failed=await D.deliverLesson(f.bookingId,{context:async()=>({...await f.context(),sync:async()=>{throw Error('interrupted');}})});
  assert.equal(failed.status,'failed');
  const read=f.drive.read;
  f.drive.read=async fileId=>{
   handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?')
    .run(JSON.stringify({...f.receipt,slides:{...f.receipt.slides,id:'replacementSlides'}}),f.job.id);
   if(refile){fileManual(f.bookingId);assert.notEqual(save().releaseId,original.releaseId);}
   return read(fileId);
  };
  const result=await f.sync();
  assert.deepEqual(result.rejections,[{materialId:id,code:'delivery_changed'}]);
  assert.equal(visible(f).games,0);
  f.drive.read=read;
  if(!refile){fileManual(f.bookingId);save();}
  assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
  assert.equal(visible(f).games,2);
 });
}

for (const change of ['deselect','disable','replace receipt']) {
 test(`scheduled homework rechecks authorization immediately before granting access: ${change}`,async()=>{
  const f=lesson(),reportId=fileManual(f.bookingId),id=f.prefix+'-homework';
  const save=materialIds=>D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds});
  save([id]);
  const failed=await D.deliverLesson(f.bookingId,{context:async()=>({...await f.context(),sync:async()=>{throw Error('interrupted');}})});
  assert.equal(failed.status,'failed');
  const ensure=f.hw.ensure;
  f.hw.ensure=(doc,parent,grantee,role,prior,checkCurrent,beforeWrite)=>
   ensure(doc,parent,grantee,role,prior,async()=>{
    await checkCurrent();
    if(change==='deselect')save([]);
    if(change==='disable')process.env.NATIVE_STUDENT_DELIVERY_ENABLED='false';
    if(change==='replace receipt'){
     handle().prepare('UPDATE native_lesson_jobs SET bundle=? WHERE id=?')
      .run(JSON.stringify({...f.receipt,slides:{...f.receipt.slides,id:'replacementSlides'}}),f.job.id);
     save([id]);
    }
   },beforeWrite);
  const result=await f.sync();
  assert.equal(f.hw.created,0);
  assert.equal(result.homework.failed,1);
  assert.equal(visible(f).homework,0);
 });
}

test('a pre-upgrade approval retains only its already released artifacts', async () => {
 const f=lesson(), reportId=fileManual(f.bookingId), homework=f.prefix+'-homework', games=f.prefix+'-games-file';
 const intent=D.recordDeliveryIntent({bookingId:f.bookingId,reportId,materialIds:[homework,games]});
 assert.equal((await D.deliverLesson(f.bookingId,{context:f.context})).status,'applied');
 const bundle=confirmedCoverage(f.bookingId).verifiedNative;
 for(const [id,assignment] of [[homework,homework+'-assignment'],[games,f.prefix+'-games-assignment']]){
  const doc=cell(f.sheet,'Materials',id,'url').split('/d/')[1].split('/')[0];
  const fingerprint=cell(f.sheet,'Materials',id,'content_sha256');
  const signature=sha(JSON.stringify([bundle.binding,`student-${f.student.id}`,`booking-${f.bookingId}`,id,assignment,doc,fingerprint,'review','draft','','draft']));
  handle().prepare('UPDATE report_material_authorizations SET signature=?,material=?,receipt_release=? WHERE material_id=?')
   .run(signature,JSON.stringify({materialId:id,kind:id===homework?'homework':'games',title:'test'}),intent.releaseId,id);
 }
 process.env.NATIVE_STUDENT_DELIVERY_ENABLED='false';
 await f.sync();
 assert.deepEqual(visible(f),{games:2,homework:1});
});
