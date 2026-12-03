import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {studentEvidenceGroups,studentEvidencePlan,studentEvidenceAnswer,studentEvidenceAsset,renderStudentEvidence} from '../../src/lib/server/native-learning/player-evidence.ts';
import {gradeDeckTask} from '../../src/lib/learning/deck/model.ts';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';

test('student evidence covers each lesson/homework/game task without claiming open answers are graded',()=>{
 const bundle=visualDeckFixture();bundle.homework[0].grading='tutor-review';bundle.homework[0].check=null;
 const plan=studentEvidencePlan(bundle);assert.equal(plan.length,bundle.tasks.length+bundle.homework.length+bundle.games.reduce((n,g)=>n+g.rounds.length,0));assert.equal(new Set(plan.map(p=>p.task.id)).size,plan.length);assert.deepEqual(plan.find(p=>p.task.id===bundle.homework[0].id).states,['initial','solution-denied','tutor-attempt','hint','solution']);assert.ok(plan.filter(p=>p.task.grading==='checked'&&!(p.surface==='game'&&p.roundIndex>0)).every(p=>p.states.join(',')==='initial,solution-denied,incorrect,hint,correct-assisted,solution'));assert.ok(plan.filter(p=>p.surface==='game'&&p.roundIndex>0).every(p=>p.states.join(',')==='initial'),'later game rounds are captured once, keeping a full lesson inside the frame budget');assert.equal(plan.find(p=>p.surface==='lesson').slideId,'slide-19');assert.deepEqual(plan.filter(p=>p.gameId==='region-game').map(p=>p.roundIndex),[0,1,2,3,4,5,6,7,8,9]);
});
test('test inputs exercise real grading for numeric, choice, axis and region controls',()=>{
 const bundle=visualDeckFixture(),tasks=[...bundle.tasks,...bundle.homework,...bundle.games.flatMap(g=>g.rounds),{...bundle.homework[0],id:'choice',check:{kind:'choice',answer:1,options:['א','ב','ג']}}];
 for(const task of tasks){assert.equal(gradeDeckTask(task,studentEvidenceAnswer(task,true)),true,task.id);assert.equal(gradeDeckTask(task,studentEvidenceAnswer(task,false)),false,task.id);}const all={...bundle.games[0].rounds[0],check:{kind:'region',answer:[-4,4],options:[]}};assert.equal(gradeDeckTask(all,studentEvidenceAnswer(all,false)),false);
});
test('missing lesson frames, duplicate task identity and oversized evidence do not silently skip coverage',()=>{
 const missing=visualDeckFixture();missing.tasks.push({...missing.tasks[0],id:'not-reachable'});assert.throws(()=>studentEvidencePlan(missing),/native_player_missing_task/);
 const duplicate=visualDeckFixture();duplicate.homework[0].id=duplicate.tasks[0].id;assert.throws(()=>studentEvidencePlan(duplicate),/native_player_input/);
 const many=visualDeckFixture();for(let i=0;i<9;i++){const t={...structuredClone(many.tasks[0]),id:'extra-'+i};many.tasks.push(t);many.slides[i].taskId=t.id;}assert.throws(()=>studentEvidencePlan(many),/native_player_evidence_limit/);
});
test('asset serving allows only bounded local player resources and rejects external, encoded and symlink escapes',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'player-assets-'));await mkdir(path.join(root,'learning-assets','fonts'),{recursive:true});await writeFile(path.join(root,'learning-assets','katex.min.js'),'trusted-js');await writeFile(path.join(root,'learning-assets','fonts','test.woff2'),'font');const outside=await mkdtemp(path.join(tmpdir(),'player-private-'));await writeFile(path.join(outside,'private.js'),'private');await symlink(path.join(outside,'private.js'),path.join(root,'learning-assets','escape.js'));
 const allowed=await studentEvidenceAsset('https://render.invalid/learning-assets/katex.min.js',root);assert.equal(allowed.body.toString(),'trusted-js');assert.equal(allowed.contentType,'application/javascript');assert.equal((await studentEvidenceAsset('https://render.invalid/learning-assets/fonts/test.woff2',root)).body.toString(),'font');
 for(const url of ['https://evil.test/learning-assets/katex.min.js','file:///etc/passwd','https://render.invalid/.env','https://render.invalid/learning-assets/%2fetc/passwd','https://render.invalid/learning-assets/escape.js','https://render.invalid/learning-assets/../private.js','https://render.invalid/learning-assets/data.json'])assert.equal(await studentEvidenceAsset(url,root),null,url);
});
test('invalid input or excessive state coverage fails before launching a browser',async()=>{
 let launched=0;await assert.rejects(renderStudentEvidence(visualDeckFixture(),'relative/path',{launch:async()=>{launched++;throw Error('must not launch');}}),/native_player_input/);assert.equal(launched,0);
});

test('automated graders never evict or access human preview sessions',async()=>{const{isolatedPreviewGrader,createPreviewSession,previewAction}=await import('../../src/lib/server/visual-pilot.ts');const{visualDeckFixture}=await import('../visual-deck-fixture.mjs');const task=visualDeckFixture().homework[0],human=createPreviewSession('human-version'),isolated=isolatedPreviewGrader();for(let i=0;i<220;i++)isolated.create('machine-'+i);assert.throws(()=>isolated.action(human,'human-version',task,'attempt','0','isolated'),/stale preview/);assert.ok(previewAction(human,'human-version',task,'attempt',String(task.check.answer),'human-event'));});

test('reviewer evidence plans include the tested pre-attempt solution denial without expanding later-round coverage',()=>{
 const plan=studentEvidencePlan(visualDeckFixture());
 assert.ok(plan.filter(t=>t.surface!=='game'||t.roundIndex===0).every(t=>t.states.includes('solution-denied')));
 assert.ok(plan.filter(t=>t.surface==='game'&&t.roundIndex>0).every(t=>t.states.join(',')==='initial'));
});

test('contact sheets separate phase families, retain every raw ID once and bound remainder capacity across viewports',()=>{
 const pre=['initial','solution-denied','changed'],post=['incorrect','tutor-attempt','hint','correct-assisted','solution','completed'];
 const frames=Array.from({length:178},(_,i)=>({file:`raw-${i+1}.png`,state:i<88?pre[i%3]:post[i%6],surface:i<88&&i%3===2?'exploration':'lesson',viewport:i%2?390:1280}));
 // Capture order deliberately interleaves the two viewport/phase families.
 frames.sort((a,b)=>a.viewport-b.viewport);
 const groups=studentEvidenceGroups(frames);
 assert.equal(groups.length,30);assert.ok(groups.every(g=>g.length<=6));
 for(const group of groups)assert.equal(new Set(group.map(f=>pre.includes(f.state)?'pre':'post')).size,1);
 assert.deepEqual(groups.flat().map(f=>f.file).sort(),frames.map(f=>f.file).sort());
 for(const family of [pre,post])assert.deepEqual(groups.flat().filter(f=>family.includes(f.state)),frames.filter(f=>family.includes(f.state)),'within-family capture order is stable');
 assert.ok(groups.some(g=>new Set(g.map(f=>f.viewport)).size===2),'viewport remainders share only their phase family');
 assert.throws(()=>studentEvidenceGroups([...frames,{file:'extra',state:'initial',surface:'lesson',viewport:390},{file:'extra2',state:'initial',surface:'lesson',viewport:390},{file:'extra3',state:'initial',surface:'lesson',viewport:390}]),/native_player_evidence_limit/);
 const remainder=Array.from({length:180},(_,i)=>({...frames[i%178],state:i<1?'initial':'incorrect'}));
 assert.throws(()=>studentEvidenceGroups(remainder),/native_player_evidence_limit/,'1 pre + 179 post requires 31 sheets, despite fitting the raw budget');
 assert.throws(()=>studentEvidenceGroups([{state:'unknown',surface:'lesson'}]),/native_player_evidence_state/);
});

test('phase rounding overflow rejects before output creation or browser launch',async()=>{
 const b=visualDeckFixture(),slide=b.slides.find(s=>s.taskId===b.tasks[0].id);
 for(let i=0;i<6;i++){
  const task={...structuredClone(b.tasks[0]),id:`budget-${i}`};
  b.tasks.push(task);b.slides.push({...structuredClone(slide),id:`budget-slide-${i}`,taskId:task.id});
 }
 assert.throws(()=>studentEvidencePlan(b),/native_player_evidence_limit/,'180 raw / 88 pre / 92 post needs31 sheets');
 let launches=0;const root=await mkdtemp(path.join(tmpdir(),'phase-preflight-')),output=path.join(root,'not-created');
 await assert.rejects(renderStudentEvidence(b,output,{launch:async()=>{launches++;throw Error('must not launch');}}),/native_player_evidence_limit/);
 assert.equal(launches,0);
 const {access}=await import('node:fs/promises');await assert.rejects(access(output),{code:'ENOENT'});
});
