import '../isolate-lesson-data.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {spawnAgent} from '../../src/lib/server/lesson/spawn.ts';

process.env.CODEX_HOME=mkdtempSync(join(tmpdir(),'native-spawn-home-'));

test('opt-in lifecycle is bounded and exposes only exit signal timeout and allowlisted errors',async()=>{
 for(const mode of ['success','exit','signal','timeout','missing']){
  const events=[],script=`process.stdin.resume();process.stdout.write('PRIVATE_STDOUT');process.stderr.write('PRIVATE_STDERR');${({success:'process.exit(0)',exit:'process.exit(7)',signal:"process.kill(process.pid,'SIGTERM')",timeout:'setInterval(()=>{},1000)'})[mode]??''}`;
  const promise=spawnAgent(mode==='missing'?'/PRIVATE_PATH/missing':process.execPath,['-e',script],'PRIVATE_PROMPT',tmpdir(),{label:'codex',timeoutMs:mode==='timeout'?100:4000,onLifecycle:event=>events.push(event)});
  if(mode==='success')await promise;else await assert.rejects(promise);
  // Missing executable emits error, followed by close on the next turn.
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(events[0]?.event,'start');assert.ok(events.length>=2&&events.length<=4);
  const end=events.find(e=>e.event===(mode==='missing'?'error':'close'));assert.ok(end);
  if(mode==='exit')assert.equal(end.exitCode,7);
  if(mode==='signal')assert.equal(end.signal,'SIGTERM');
  if(mode==='timeout'){assert.equal(end.timedOut,true);assert.ok(events.some(e=>e.event==='timeout'));}
  if(mode==='missing')assert.equal(end.errorCode,'ENOENT');
  for(const e of events){assert.match(e.time,/^\d{4}-\d\d-\d\dT/);assert.ok(Object.keys(e).every(k=>['time','event','exitCode','signal','timedOut','errorCode'].includes(k)));}
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE|argv|prompt|stdout|stderr/);
 }
});

test('an abort in the spawn start callback closes the child with SIGKILL',async()=>{
 const controller=new AbortController(),events=[];
 const pending=spawnAgent(process.execPath,['-e','process.stdin.resume();setInterval(()=>{},1000)'],'fixture',tmpdir(),{
  label:'codex',timeoutMs:4000,signal:controller.signal,onLifecycle(event){
   events.push(event);
   if(event.event==='start')controller.abort();
  },
 });
 await assert.rejects(pending,error=>error.kind==='engine-timeout');
 assert.equal(events.find(event=>event.event==='close')?.signal,'SIGKILL');
});
