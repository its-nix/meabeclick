import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer,familySession} from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';
const booking={name:'Synthetic learner',subject:'מתמטיקה',level:'כיתה יא',phone:'0500000000',email:'synthetic-questionnaire@example.com',...bookableSlot({day:1,hour:10,minutes:90}),durationMin:90,mode:'online'};
test('Q1 HTTP booked family can use its owned questionnaire API; anonymous, child, foreign and CSRF requests cannot generate',async()=>{
 const {baseUrl,dbPath,stop}=await startServer({env:{CODEX_BIN:'/nonexistent/q1-no-real-model'}});
 try{
  const booked=await fetch(`${baseUrl}/api/book`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(booking)});
  assert.equal(booked.status,200);const body=await booked.json();
  const cookie=await familySession(body.portal.link);
  const upcoming=await fetch(`${baseUrl}/api/bookings`,{headers:{Cookie:cookie}});assert.equal(upcoming.status,200);
  const {bookings}=await upcoming.json();assert.equal(bookings.length,1);const bookingId=bookings[0].bookingId;assert.ok(bookingId);
  const url=`${baseUrl}/api/booking-questionnaire/${bookingId}`;
  assert.equal((await fetch(url)).status,401);
  const loaded=await fetch(url,{headers:{Cookie:cookie}});assert.equal(loaded.status,200);assert.equal(loaded.headers.get('cache-control'),'private, no-store');assert.equal((await loaded.json()).grade,'כיתה יא');
  const childLink=await fetch(`${baseUrl}/api/student-link`,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({code:body.portal.code})});
  const share=await childLink.json();assert.ok(share.link);const childCookie=await familySession(share.link);
  assert.equal((await fetch(url,{headers:{Cookie:childCookie}})).status,401);
  const otherBooked=await fetch(`${baseUrl}/api/book`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...booking,name:'Other learner',email:'other-questionnaire@example.com',...bookableSlot({day:2,hour:10,minutes:90})})});
  const otherBody=await otherBooked.json();const otherCookie=await familySession(otherBody.portal.link);
  assert.equal((await fetch(url,{headers:{Cookie:otherCookie}})).status,404);
  const headers={Cookie:cookie,'Content-Type':'application/json'};
  const post=data=>fetch(url,{method:'POST',headers,body:JSON.stringify(data)});
  const csrf=await fetch(url,{method:'POST',headers:{...headers,Origin:'https://foreign.example'},body:JSON.stringify({action:'generate'})});assert.equal(csrf.status,403);
  const tooLarge=await post({action:'generate',intake:{goals:'a'.repeat(17000)}});assert.equal(tooLarge.status,413);
  const generated=await post({action:'generate',intake:{bagrutUnits:5,schoolTopics:'משוואות'}});assert.equal(generated.status,200);
  const {questionnaire:q}=await generated.json();assert.equal(q.source,'fallback');assert.equal(q.failure,'engine-missing');assert.ok(q.receipt);
  const wrong=await post({action:'answer',receipt:'wrong',answers:{q1:'לא בטוח',q2:'לא בטוח'}});assert.equal(wrong.status,400);
  const saved=await post({action:'answer',receipt:q.receipt,answers:{q1:'לא בטוח',q2:'תרגול'}});assert.equal(saved.status,200);
  const db=new DatabaseSync(dbPath);try{
   const row=db.prepare('SELECT * FROM booking_questionnaires WHERE booking_id=?').get(bookingId);
   assert.equal(JSON.parse(row.answers_json).q2,'תרגול');assert.equal(JSON.parse(row.evidence_json).bagrutUnits,5);assert.equal(JSON.parse(row.result_json).failure,'engine-missing');
   db.prepare('UPDATE booking_questionnaires SET result_json=?,answers_json=NULL,answered_at=NULL WHERE booking_id=?')
    .run(JSON.stringify({version:2,source:'skipped',questions:[],model:null,failure:null}),bookingId);
  }finally{db.close();}
  const skipped=(await (await fetch(url,{headers:{Cookie:cookie}})).json()).questionnaire;
  assert.equal(skipped.source,'skipped');
  assert.equal((await post({action:'answer',receipt:skipped.receipt,answers:{}})).status,400);
  const foreign=await fetch(`${baseUrl}/api/booking-questionnaire/999999`,{headers});assert.equal(foreign.status,404);
 }finally{await stop();}
});

test('Q1 owned GET pins the interim receipt until and after generation finishes',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'questionnaire-stub-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const bin=join(dir,'stub.mjs'),release=join(dir,'release');
 await writeFile(bin,`#!/usr/bin/env node
import {existsSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
for await (const chunk of process.stdin) { /* drain the prompt */ }
const deadline=Date.now()+15_000;
while(!existsSync(${JSON.stringify(release)})&&Date.now()<deadline)await delay(20);
if(!existsSync(${JSON.stringify(release)}))process.exit(1);
writeFileSync(process.argv[process.argv.indexOf('-o')+1],JSON.stringify({questions:[{id:'q1',text:'מה תרצו לחזק באלגברה?',skillId:null,skillRef:null}]}));
`,{mode:0o755});
 const {baseUrl,dbPath,stop}=await startServer({env:{CODEX_BIN:bin}});
 const db=new DatabaseSync(dbPath,{timeout:5000});
 try{
  const booked=await fetch(`${baseUrl}/api/book`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(booking)});
  assert.equal(booked.status,200);
  const cookie=await familySession((await booked.json()).portal.link);
  const upcoming=await fetch(`${baseUrl}/api/bookings`,{headers:{Cookie:cookie}});
  assert.equal(upcoming.status,200);
  const [{bookingId}]=(await upcoming.json()).bookings;
  const url=`${baseUrl}/api/booking-questionnaire/${bookingId}`;
  const post=body=>fetch(url,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const record=db.prepare(`SELECT generation_started_at,generation_finished_at,generation_failure,fallback_presented_at
    FROM booking_questionnaires WHERE booking_id=?`);
  const generating=post({action:'generate',intake:{}});
  void generating.catch(()=>{});
  const deadline=Date.now()+5_000;
  while(!record.get(bookingId)?.generation_started_at&&Date.now()<deadline)await delay(20);
  const active=record.get(bookingId);
  assert.ok(active?.generation_started_at);
  assert.equal(active.generation_finished_at,null);
  assert.equal(active.fallback_presented_at,null);
  const response=await fetch(url,{headers:{Cookie:cookie}});
  assert.equal(response.status,200);
  const {questionnaire:interim}=await response.json();
  assert.equal(interim.failure,'in-progress');
  assert.equal(interim.questions.length,2);
  assert.ok(record.get(bookingId).fallback_presented_at);
  await writeFile(release,'');
  const finished=await generating;
  assert.equal(finished.status,200);
  assert.deepEqual((await finished.json()).questionnaire,interim);
  assert.ok(record.get(bookingId).generation_finished_at);
  assert.equal(record.get(bookingId).generation_failure,null);
  const saved=await post({action:'answer',receipt:interim.receipt,answers:{q1:'לא בטוח',q2:'תרגול'}});
  assert.equal(saved.status,200);
 }finally{
  db.close();
  await writeFile(release,'');
  await stop();
 }
});
