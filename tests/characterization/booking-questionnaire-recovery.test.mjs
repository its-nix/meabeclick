import {test} from 'node:test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
const root=fileURLToPath(new URL('../../',import.meta.url));
const {startServer}=await import('./harness.mjs');
test('Q1 durable confirmation recovery retains the authorized first questionnaire across processes', {timeout:30000}, async()=>{
const directory=mkdtempSync(join(tmpdir(),'q1-recovery-barrier-')),barrier=join(directory,'hold');
const a=await startServer({cwd:root,fakeGoogle:true,env:{FAKE_BOOKING_CALENDAR_BARRIER:barrier}});
let b;const db=new DatabaseSync(a.dbPath,{timeout:5000});
const post=(server,data,cookie='')=>fetch(server.baseUrl+'/api/book',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(data)});
const input={name:'Review synthetic',subject:'מתמטיקה',level:'כיתה ח',phone:'0500000000',email:'review-synthetic@example.test',durationMin:90,mode:'online',start:'2099-03-15T10:00:00+02:00',end:'2099-03-15T11:30:00+02:00'};
const cookie=r=>r.headers.getSetCookie().find(c=>c.startsWith('maab_family=')).split(';')[0];
const getQ=(server,id,c)=>fetch(server.baseUrl+'/api/booking-questionnaire/'+id,{headers:{Cookie:c}});
try{
 const fresh=await post(a,{...input,weeks:3});assert.equal(fresh.status,200);const fc=cookie(fresh),fb=await fresh.json();assert.equal(fb.questionnaireBookingId,fb.seriesId);assert.equal((await getQ(a,fb.questionnaireBookingId,fc)).status,200);
 const known=await post(a,{...input,start:'2099-04-15T10:00:00+03:00',end:'2099-04-15T11:30:00+03:00'},fc);assert.equal(known.status,200);const kb=await known.json();assert.ok(kb.questionnaireBookingId);assert.equal((await getQ(a,kb.questionnaireBookingId,fc)).status,200);
 const held=await post(a,{...input,weeks:3,start:'2099-05-15T10:00:00+03:00',end:'2099-05-15T11:30:00+03:00'});const hb=await held.json();assert.equal(hb.awaitingConfirmation,true);assert.equal(hb.questionnaireBookingId,undefined);
 const h=db.prepare('SELECT id,expires_at FROM pending_bookings ORDER BY id DESC LIMIT 1').get();const payload=`p.${h.id}.${Date.parse(h.expires_at)}`;const token=payload+'.'+createHmac('sha256','test-secret-not-a-real-one').update(payload).digest('base64url');
 b=await startServer({cwd:root,env:{DB_PATH:a.dbPath}});
 writeFileSync(barrier,'hold');
 let originalSettled=false;
 const original=post(a,{confirm:token}).then(response=>{originalSettled=true;return{response};},error=>{originalSettled=true;return{error};});
 const deadline=Date.now()+15000;
 while(!db.prepare("SELECT json_extract(body,'$.confirmationOutcome') o FROM pending_bookings WHERE id=?").get(h.id).o){
  assert.ok(Date.now()<deadline,'transactional recovery receipt must persist before delivery');
  await new Promise(r=>setTimeout(r,10));
 }
 assert.equal(originalSettled,false,'original delivery is deliberately held in flight');
 const recovery=await post(b,{confirm:token});assert.equal(recovery.status,200);const recoveryCookie=cookie(recovery),rb=await recovery.json();
 assert.equal(originalSettled,false,'recovery must finish without waiting for original delivery');
 rmSync(barrier,{force:true});
 const result=await original;if(result.error)throw result.error;const completed=result.response;const cb=await completed.json();assert.ok(cb.questionnaireBookingId);assert.equal(rb.questionnaireBookingId,cb.questionnaireBookingId);assert.equal(cb.questionnaireBookingId,cb.seriesId);assert.equal((await getQ(b,cb.questionnaireBookingId,recoveryCookie)).status,200);
 const replay=await(await post(b,{confirm:token})).json();assert.deepEqual(replay,cb);

}finally{rmSync(barrier,{force:true});db.close();if(b)await b.stop();await a.stop();rmSync(directory,{recursive:true,force:true});}

});
