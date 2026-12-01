/** Explicit real-Chromium smoke; ordinary unit tests never launch browsers. */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
import sharp from 'sharp';
import {renderStudentEvidence} from '../../src/lib/server/native-learning/player-evidence.ts';
const root=process.env.EVIDENCE_DIR??await mkdtemp(path.join(tmpdir(),'mea-player-smoke-'));process.env.DB_PATH=path.join(root,'isolated.sqlite');
await mkdir(root,{recursive:true,mode:0o700});const db=new DatabaseSync(process.env.DB_PATH);for(const t of ['sentinel_events','sentinel_progress'])db.exec(`CREATE TABLE ${t}(id INTEGER PRIMARY KEY, value TEXT); INSERT INTO ${t}(value) VALUES('unchanged')`);db.close();
const hash=async()=>createHash('sha256').update(await readFile(process.env.DB_PATH)).digest('hex'),before=await hash();
const images=await renderStudentEvidence(process.env.EVIDENCE_BUNDLE?JSON.parse(await readFile(process.env.EVIDENCE_BUNDLE,'utf8')).bundle:visualDeckFixture(),root);assert.ok(images.length>0&&images.length<=30);assert.equal(await hash(),before);const dir=(await readdir(root)).find(n=>n.startsWith('student-player-'));const report=JSON.parse(await readFile(path.join(root,dir,'report.json'),'utf8'));assert.ok(report.states.some(s=>s.state==='solution-denied'&&s.viewport===390));assert.ok(report.states.some(s=>s.state==='solution-denied'&&s.viewport===1280));assert.ok(report.states.some(s=>s.state==='incorrect'));assert.ok(report.states.some(s=>s.state==='correct-assisted'));assert.ok(report.states.some(s=>s.state==='hint'));assert.ok(report.states.some(s=>s.state==='solution'));assert.ok(report.states.some(s=>s.state==='changed'&&s.surface==='exploration'));assert.deepEqual(report.runtimeErrors,[]);assert.equal(report.failure,undefined);
const byRaw=new Map(report.states.map(s=>[s.rawFile,s]));
assert.deepEqual(report.contactSheets.flatMap(s=>s.rawFiles).sort(),[...byRaw.keys()].sort());
for(const sheet of report.contactSheets){
 assert.ok(sheet.rawFiles.length<=6);
 const frames=sheet.rawFiles.map(id=>byRaw.get(id));
 assert.equal(new Set(frames.map(f=>f.surface==='exploration'||['initial','solution-denied'].includes(f.state)?'pre':'post')).size,1,sheet.name);
 const file=path.join(root,dir,sheet.name),bytes=await readFile(file),info=await sharp(bytes).metadata();
 assert.equal(createHash('sha256').update(bytes).digest('hex'),sheet.sha256);
 assert.ok(bytes.length<=8*1024*1024&&info.height<=12000&&info.width*info.height<=20000000);
}
for(const state of report.states.filter(s=>s.state==='solution-denied')){
 const taskStates=report.states.filter(s=>s.taskId===state.taskId&&s.viewport===state.viewport);
 assert.deepEqual(taskStates.slice(0,2).map(s=>s.state),['initial','solution-denied']);
 assert.ok(taskStates.findIndex(s=>['incorrect','tutor-attempt'].includes(s.state))>1);
}

await writeFile(path.join(root,'smoke.json'),JSON.stringify({images:images.length,states:report.states.length,dbUnchanged:true,blockedRequests:report.blockedRequests.length},null,2)+'\n',{mode:0o600});console.log(JSON.stringify({root,images:images.length,states:report.states.length,dbUnchanged:true}));
