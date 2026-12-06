import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer,familySession} from './harness.mjs';
const booking={name:'Synthetic learner',subject:'מתמטיקה',level:'כיתה יא',phone:'0500000000',email:'synthetic-questionnaire@example.com',start:'2028-12-10T10:00:00+02:00',end:'2028-12-10T11:30:00+02:00',durationMin:90,mode:'online'};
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
  const otherBooked=await fetch(`${baseUrl}/api/book`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...booking,name:'Other learner',email:'other-questionnaire@example.com',start:'2028-12-11T10:00:00+02:00',end:'2028-12-11T11:30:00+02:00'})});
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
