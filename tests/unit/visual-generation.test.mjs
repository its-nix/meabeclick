import '../isolate-lesson-data.mjs';
import {test} from 'node:test';import assert from 'node:assert/strict';import{mkdtemp,writeFile,readFile,rm,mkdir}from'node:fs/promises';import{tmpdir}from'node:os';import{join,dirname}from'node:path';
import{createHash}from'node:crypto';
import{visualDeckFixture}from'../visual-deck-fixture.mjs';
const context={purpose:'review',subject:'מתמטיקה',level:'כיתה יא · 3 יחידות',request:'התפלגות נורמלית: היכרות חזותית לפני בחינה',durationMin:90,history:[]};
async function inert(responses,action){const dir=await mkdtemp(join(tmpdir(),'visual-gen-test-'));const old={};for(const k of ['CODEX_BIN','VISUAL_STUB_DIR','CODEX_HOME'])old[k]=process.env[k];try{
 await writeFile(join(dir,'responses.json'),JSON.stringify(responses));
 const bin=join(dir,'stub.mjs');await writeFile(bin,`#!/usr/bin/env node
import{readFileSync,writeFileSync}from'node:fs';import{join}from'node:path';
const d=process.env.VISUAL_STUB_DIR,a=process.argv.slice(2);if(a.includes('--version')){process.stdout.write('codex-cli test');process.exit(0)}let p='';for await(const c of process.stdin)p+=c;
let n=0;try{n=Number(readFileSync(join(d,'count'),'utf8'))}catch{}writeFileSync(join(d,'count'),String(n+1));writeFileSync(join(d,'prompt-'+n),p);writeFileSync(join(d,'args.json'),JSON.stringify(a));writeFileSync(join(d,'schema.json'),readFileSync(a[a.indexOf('--output-schema')+1]));try{writeFileSync(join(d,'guidance-'+n),readFileSync('AGENTS.md'));}catch{}const r=JSON.parse(readFileSync(join(d,'responses.json'),'utf8'))[n];
if(r?.changeGuidance){writeFileSync('AGENTS.md','modified');writeFileSync('AGENTS.override.md','override');}
 if(r?.pause){writeFileSync(join(d,'model-pid'),String(process.pid));await new Promise(resolve=>setTimeout(resolve,r.pause===true?2000:r.pause));}if(r?.failure){process.stderr.write(r.failure);process.exit(1)}writeFileSync(a[a.indexOf('-o')+1],(r?.rawOutput??JSON.stringify(r)));
`,{mode:0o755});process.env.CODEX_BIN=bin;process.env.VISUAL_STUB_DIR=dir;process.env.CODEX_HOME=join(dir,'codex-home');await mkdir(process.env.CODEX_HOME);return await action(dir);
 }finally{for(const[k,v]of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await rm(dir,{recursive:true,force:true});}}
test('the real visual generation boundary uses compositional authoring rules and strict output',async()=>{
 const m=await import('../../src/lib/server/lesson/visual-generation.ts').catch(()=>null);assert.ok(m,'reusable visual authoring path exists');
 await inert([visualDeckFixture()],async dir=>{const p=await m.generateVisualLesson({context,sourceIds:[],model:'account-model',timeoutMs:3000});assert.equal(p.slides.length,20);const prompt=await readFile(join(dir,'prompt-0'),'utf8');assert.match(prompt,/mea-visual-v1/);assert.match(prompt,/storyboard|סטוריבורד/);assert.doesNotMatch(prompt,/Official sources:/);assert.match(prompt,/Calibration corrections/);assert.match(prompt,/היכרות חזותית/);const schema=JSON.parse(await readFile(join(dir,'schema.json'),'utf8'));assert.equal(schema.additionalProperties,false);assert.ok(schema.properties.slides.items.properties.blocks);const questionModel=schema.properties.tasks.items.properties.model.anyOf.find(s=>s.properties);assert.deepEqual(questionModel.properties.interactive.enum,['none']);assert.deepEqual(questionModel.properties.showProbability.enum,[false]);});
});
test('invalid nested output repairs once; quota and unknown sources never retry',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 await inert([{slides:[null]},visualDeckFixture()],async dir=>{const rejected=[];assert.equal((await generateVisualLesson({context,sourceIds:[],timeoutMs:3000,onRejected:e=>rejected.push(e)})).slides.length,20);assert.equal(rejected.length,1);assert.deepEqual(JSON.parse(rejected[0].response),{slides:[null]});assert.equal(await readFile(join(dir,'count'),'utf8'),'2');assert.match(await readFile(join(dir,'prompt-1'),'utf8'),/validation failures/);});
 await inert([{},{}],async dir=>{await assert.rejects(generateVisualLesson({context,sourceIds:[],timeoutMs:3000}),e=>e.kind==='bad-output');assert.equal(await readFile(join(dir,'count'),'utf8'),'2');});
 await inert([{failure:"You've hit your usage limit"}],async dir=>{await assert.rejects(generateVisualLesson({context,sourceIds:[],timeoutMs:3000}),e=>e.kind==='engine-quota');assert.equal(await readFile(join(dir,'count'),'utf8'),'1');await assert.rejects(generateVisualLesson({context,sourceIds:['invented'],timeoutMs:3000}),/source/);assert.equal(await readFile(join(dir,'count'),'utf8'),'1');});
 for(const [response,kind,timeoutMs]of [[{failure:'please run codex login'},'engine-auth',3000],[{pause:true},'engine-timeout',500]])await inert([response],async dir=>{await assert.rejects(generateVisualLesson({context,sourceIds:[],timeoutMs}),e=>e.kind===kind);const count=await readFile(join(dir,'count'),'utf8').catch(e=>{if(kind==='engine-timeout'&&e.code==='ENOENT')return '0';throw e;});assert.ok(kind==='engine-timeout'?Number(count)<=1:count==='1','a timed-out process may be killed before startup, but must never retry');});
});
test('the booking generation abort terminates the real model child before a second attempt',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 await inert([{pause:15_000}],async dir=>{
  const controller=new AbortController();
  const rejected=assert.rejects(generateVisualLesson({context:{...context,purpose:'booking'},sourceIds:[],
   timeoutMs:15_000,signal:controller.signal}),error=>error.kind==='engine-timeout');
  let pid;
  for(let attempt=0;attempt<100&&!pid;attempt++){
   pid=Number(await readFile(join(dir,'model-pid'),'utf8').catch(error=>{if(error.code!=='ENOENT')throw error;}));
   if(!pid)await new Promise(resolve=>setTimeout(resolve,10));
  }
  controller.abort();
  await rejected;
  assert.ok(Number.isSafeInteger(pid)&&pid>0,'the test spawned a model child');
  assert.throws(()=>process.kill(pid,0),error=>error.code==='ESRCH');
  assert.equal(await readFile(join(dir,'count'),'utf8'),'1');
 });
});
test('authoring diagnostics distinguish private parser errors from bounded contract rules and known field paths',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 const invalid=visualDeckFixture();
 invalid.objectives.push({id:'new-goal',title:'יעד נוסף'});
 invalid.tasks[0].prompt+=' invalid ^{formatted}';
 invalid.privateStudentProperty='^{private-note}';
 invalid.sourceSolutions=[{questionId:'private-student-question',part:'private-part',answer:'private-student-answer',slideId:'none'}];
 const diagnostics=[];
 await inert([{rawOutput:'private-student-input that is not JSON'},invalid],async dir=>{
  await assert.rejects(generateVisualLesson({context,sourceIds:[],timeoutMs:3000,onRejected:event=>diagnostics.push(event.diagnostic)}),e=>e.kind==='bad-output');
  const repair=await readFile(join(dir,'prompt-1'),'utf8');
  assert.match(repair,/"kind":"invalid_json","path":"\$","reason":"Return valid JSON with no surrounding prose"/);
 });
 assert.deepEqual(diagnostics[0],{kind:'invalid_json',path:'$',reason:'Return valid JSON with no surrounding prose'});
 assert.equal(diagnostics[1].kind,'lesson_contract');
 assert.ok(diagnostics[1].violations.some(v=>v.path==='tasks[0].prompt'&&v.rule==='keyboard_math'));
 assert.ok(diagnostics[1].violations.some(v=>v.path==='objectives[1].id'&&v.rule==='missing_independent_task'));
 assert.ok(diagnostics[1].violations.some(v=>v.path==='sourceSolutions[0]'&&v.rule==='unverified_source_solution'));
 assert.doesNotMatch(JSON.stringify(diagnostics),/private-|privateStudentProperty|formatted/);
});

test('agenda repair identifies an oversized phase list and reports a valid-sized agenda with the wrong total',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 const oversized=visualDeckFixture(),wrongTotal=visualDeckFixture();
 oversized.agenda=Array.from({length:13},()=>({...oversized.agenda[0]}));
 wrongTotal.agenda[0].minutes=89;
 const diagnostics=[];
 await inert([oversized,wrongTotal],async dir=>{
  await assert.rejects(generateVisualLesson({context:{...context,purpose:'booking'},sourceIds:[],timeoutMs:3000,onRejected:event=>diagnostics.push(event.diagnostic)}),e=>e.kind==='bad-output');
  assert.match(await readFile(join(dir,'prompt-0'),'utf8'),/1–12 teaching phases/);
  const prompt=await readFile(join(dir,'prompt-1'),'utf8');
  assert.match(prompt,/"rule":"lesson_list","path":"agenda","reason":"Expected 1–12 entries, found 13"/);
 });
 assert.equal(diagnostics[0].violations.length,1);
 assert.deepEqual(diagnostics[1].violations,[{rule:'agenda_duration',path:'agenda',reason:'Expected 90 minutes, found 89'}]);
});

test('strict KaTeX rejects Hebrew in equation blocks and inline TeX, and the repair gets safe field details',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 const {visualLessonProblems}=await import('../../src/lib/learning/deck/model.ts');
 const {mathText}=await import('../../src/lib/learning/math.ts');
 const failing=visualDeckFixture(),block=failing.slides[0].blocks[0];
 block.type='equation';
 block.text='\\text{הסתברות}';
 failing.tasks[0].prompt='חשבו את \\(P(א)\\)';
 const findings=[];
 assert.ok(visualLessonProblems(failing,{onFinding:f=>findings.push(f)}).length>0);
 const reason='KaTeX ParseError: unsupported Unicode character';
 assert.deepEqual(findings,[
  {rule:'slide_formula',path:'slides[0].blocks[0].text',reason},
  {rule:'task_field',path:'tasks[0].prompt',reason},
 ]);
 assert.match(mathText(failing.tasks[0].prompt),/data-math-error/);
 const corrected=structuredClone(failing);
 corrected.slides[0].blocks[0].text='P(A)';
 corrected.tasks[0].prompt='חשבו את ההסתברות \\(P(A)\\)';
 assert.deepEqual(visualLessonProblems(corrected),[]);
 await inert([failing,corrected],async dir=>{
  assert.deepEqual(await generateVisualLesson({context,sourceIds:[],timeoutMs:3000}),corrected);
  const initial=await readFile(join(dir,'prompt-0'),'utf8');
  assert.match(initial,/Strict KaTeX rejects Hebrew characters inside TeX, including inside \\text/);
  const repair=await readFile(join(dir,'prompt-1'),'utf8');
  assert.ok(repair.includes(JSON.stringify({kind:'lesson_contract',violations:findings})));
  assert.equal(await readFile(join(dir,'count'),'utf8'),'2');
 });
});

test('official solution identities and canonical values are constrained in the actual CLI schema',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');const bundle=visualDeckFixture(),id='moe-2025a-35372-3';bundle.slides[2].blocks.push({type:'source',sourceId:id,text:'מקור',model:null,reveal:0});bundle.sourceSolutions=Object.entries({a1:'72',a2:'52,56,60,64,68,72,76,80,84,88,92',b:'16',c:'200',d:'86'}).map(([part,answer])=>({questionId:id,part,answer,slideId:'slide-3'}));
 const invalid=structuredClone(bundle);
 invalid.sourceSolutions.pop();
 invalid.sourceSolutions[0].answer='invalid-candidate-answer';
 await inert([invalid,bundle],async dir=>{
  const rejections=[];
  await generateVisualLesson({context,sourceIds:[id],timeoutMs:3000,onRejected:({diagnostic})=>rejections.push(diagnostic)});
  const schema=JSON.parse(await readFile(join(dir,'schema.json'),'utf8'));
  const branches=schema.properties.sourceSolutions.items.anyOf;
  assert.equal(branches.length,5);
  assert.deepEqual(branches.map(b=>b.properties.part.enum[0]),['a1','a2','b','c','d']);
  assert.deepEqual(branches.find(b=>b.properties.part.enum[0]==='b').properties.answer.enum,['16']);
  assert.equal(branches[0].properties.slideId.type,'string');
  const repair=await readFile(join(dir,'prompt-1'),'utf8');
  assert.match(repair,/"missingSourceParts":\["סעיף מקור ללא פתרון: moe-2025a-35372-3\/d=86"\]/);
  assert.match(repair,/"sourceSolutionKeys":\[\{"questionId":"moe-2025a-35372-3","part":"a1","answer":"72"/);
  assert.doesNotMatch(JSON.stringify(rejections),/moe-2025a-35372-3|invalid-candidate-answer/);
 });
});
test('sealed candidates reject artifact/source drift and failed packaging preserves destination',async()=>{
 const m=await import('../../scripts/visual-pilot-validation.mjs').catch(()=>null);assert.ok(m,'shared provenance verification exists');
 const dir=await mkdtemp(join(tmpdir(),'visual-package-'));try{
  const bundle=visualDeckFixture();const source='moe-2025a-35372-3';bundle.slides[2].blocks.push({type:'source',sourceId:source,text:'השאלה המקורית',model:null,reveal:0});
  bundle.sourceSolutions=Object.entries({a1:'72',a2:'52,56,60,64,68,72,76,80,84,88,92',b:'16',c:'200',d:'86'}).map(([part,answer])=>({questionId:source,part,answer,slideId:'slide-3'}));
  const manifest=await m.newManifest({model:'stub-model',cliVersion:'stub'});await m.sealCandidate(dir,manifest,bundle,1);
  assert.equal((await m.readCandidate(dir)).bundle.slides.length,20);
  const {spawnSync:run}=await import('node:child_process');const good=join(dir,'good.json');const packaged=run(process.execPath,['scripts/package-visual-pilot.mjs','--from',dir,'--out',good],{encoding:'utf8'});assert.equal(packaged.status,0,packaged.stderr);assert.equal(JSON.parse(await readFile(good,'utf8')).manifest.bundleSha256,manifest.bundleSha256);
  const sealed=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));sealed.sourceVerification.fingerprint='changed';await writeFile(join(dir,'manifest.json'),JSON.stringify(sealed));
  await assert.rejects(m.readCandidate(dir),/integrity/);
  const dest=join(dir,'published.json');await writeFile(dest,'keep existing');
  const {spawnSync}=await import('node:child_process');const failed=spawnSync(process.execPath,['scripts/package-visual-pilot.mjs','--from',dir,'--out',dest],{encoding:'utf8'});assert.notEqual(failed.status,0);assert.equal(await readFile(dest,'utf8'),'keep existing');
  await m.sealCandidate(dir,manifest,bundle,1);await writeFile(join(dir,'bundle.json'),'{}');await assert.rejects(m.readCandidate(dir),/checksum/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('targeted revisions change only explicitly allowed prose fields and retain parent mathematics',async()=>{
 const m=await import('../../src/lib/server/lesson/visual-generation.ts');assert.equal(typeof m.applyVisualRevision,'function','bounded revision boundary exists');const parent=visualDeckFixture(),field='/slides/0/prompt',feedback='הבהירו את השאלה במילים קצרות';
 await inert([{replacements:[{path:field,value:'איפה נמצאים רוב הציונים?'}]},{replacements:[{path:field,value:'איפה נמצאים רוב הציונים?'}]}],async dir=>{const revised=await m.generateVisualLesson({context,sourceIds:[],timeoutMs:3000,revision:{parent,feedback,fields:[field]}});assert.equal(revised.slides[0].prompt,'איפה נמצאים רוב הציונים?');const expected=structuredClone(parent);expected.slides[0].prompt=revised.slides[0].prompt;assert.deepEqual(revised,expected);const prompt=await readFile(join(dir,'prompt-0'),'utf8');assert.match(prompt,/targeted revision/i);assert.ok(prompt.includes(feedback));const schema=JSON.parse(await readFile(join(dir,'schema.json'),'utf8'));assert.deepEqual(schema.properties.replacements.items.properties.path.enum,[field]);});
 await inert([{replacements:[{path:'/tasks/0/check/answer',value:'999'}]},{replacements:[{path:'/tasks/0/check/answer',value:'999'}]}],async()=>{await assert.rejects(m.generateVisualLesson({context,sourceIds:[],timeoutMs:3000,revision:{parent,feedback,fields:[field]}}),e=>e.kind==='bad-output');});
 await assert.rejects(m.generateVisualLesson({context,sourceIds:[],revision:{parent,feedback,fields:['/tasks/0/check/answer']}}),/revision field/);
});
test('historical revision parents require their original source commit and exact artifact bytes',async()=>{
 const m=await import('../../scripts/visual-pilot-validation.mjs');assert.equal(typeof m.readRevisionParent,'function');const {execFileSync}=await import('node:child_process');const dir=await mkdtemp(join(tmpdir(),'visual-revision-parent-')),repo=join(dir,'source'),out=join(dir,'candidate');await mkdir(repo);await mkdir(out);
 try{
  for(const file of m.SOURCE_FILES){await mkdir(dirname(join(repo,file)),{recursive:true});await writeFile(join(repo,file),await readFile(file));}
  const git=args=>execFileSync('git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null',...args],{encoding:'utf8'}).trim();git(['init','-q']);git(['add','-A']);git(['commit','-qm','source snapshot']);const ref=git(['rev-parse','HEAD']);
  const bundle=visualDeckFixture(),id='moe-2025a-35372-3';bundle.slides[2].blocks.push({type:'source',sourceId:id,text:'מקור',model:null,reveal:0});bundle.sourceSolutions=Object.entries({a1:'72',a2:'52,56,60,64,68,72,76,80,84,88,92',b:'16',c:'200',d:'86'}).map(([part,answer])=>({questionId:id,part,answer,slideId:'slide-3'}));
  const manifest=await m.newManifest({model:'stub',cliVersion:'stub'});await m.sealCandidate(out,manifest,bundle,1);assert.equal((await m.readRevisionParent(out,ref,repo)).sourceRevision,ref);
  await writeFile(join(repo,m.SOURCE_FILES[0]),'different source');git(['add','-A']);git(['commit','-qm','changed source']);await assert.rejects(m.readRevisionParent(out,git(['rev-parse','HEAD']),repo),/fingerprint/);
  await writeFile(join(out,'bundle.json'),'{}');await assert.rejects(m.readRevisionParent(out,ref,repo),/checksum/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('chained revision parents reject missing or changed lineage evidence',async()=>{
 const m=await import('../../scripts/visual-pilot-validation.mjs'),{execFileSync}=await import('node:child_process');const dir=await mkdtemp(join(tmpdir(),'visual-revision-chain-')),repo=join(dir,'source'),out=join(dir,'child'),base=join(dir,'base');await mkdir(repo);await mkdir(out);await mkdir(base);
 try{
  for(const file of m.SOURCE_FILES){await mkdir(dirname(join(repo,file)),{recursive:true});await writeFile(join(repo,file),await readFile(file));}
  const git=args=>execFileSync('git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null',...args],{encoding:'utf8'}).trim();git(['init','-q']);git(['add','-A']);git(['commit','-qm','source snapshot']);const ref=git(['rev-parse','HEAD']);
  const b=visualDeckFixture(),id='moe-2025a-35372-3';b.slides[2].blocks.push({type:'source',sourceId:id,text:'מקור',model:null,reveal:0});b.sourceSolutions=Object.entries({a1:'72',a2:'52,56,60,64,68,72,76,80,84,88,92',b:'16',c:'200',d:'86'}).map(([part,answer])=>({questionId:id,part,answer,slideId:'slide-3'}));
  const original=await m.newManifest({model:'stub',cliVersion:'stub'});await m.sealCandidate(base,original,b,1);const child=structuredClone(b),field='/slides/0/prompt';child.slides[0].prompt='איפה נמצא רוב הקבוצה?';const feedback='הבהרת ניסוח',patch=m.normalized([{path:field,before:b.slides[0].prompt,value:child.slides[0].prompt}]),manifest=await m.newManifest({model:'stub',cliVersion:'stub'});
  manifest.revision={mode:'targeted-text-1',fields:[field],parentBundleSha256:original.bundleSha256,parentManifestSha256:m.bytesHash(m.normalized(original)),parentSourceFingerprint:original.config.sourceFingerprint,parentSourceRevision:ref,feedbackSha256:m.bytesHash(feedback),patchSha256:m.bytesHash(patch)};
  for(const[file,bytes]of Object.entries({'parent-bundle.json':m.normalized(b),'parent-manifest.json':m.normalized(original),'revision-feedback.txt':feedback,'revision-patch.json':patch}))await writeFile(join(out,file),bytes);
  await m.sealCandidate(out,manifest,child,1);await m.readCandidate(out);await m.readRevisionParent(out,ref,repo);
  await rm(join(out,'revision-feedback.txt'));await assert.rejects(m.readCandidate(out));await assert.rejects(m.readRevisionParent(out,ref,repo),'historical reader must not bypass missing evidence');
  await writeFile(join(out,'revision-feedback.txt'),'changed');await assert.rejects(m.readRevisionParent(out,ref,repo),/checksum/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('booking authoring passes the tutor readiness and request through the actual CLI prompt',async()=>{
 const{generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 await inert([visualDeckFixture()],async dir=>{await generateVisualLesson({context:{...context,purpose:'booking',readiness:'TUTOR_REPORTED_FRACTIONS_GAP',request:'PERSONALIZED_REQUEST'},sourceIds:[],timeoutMs:3000});const prompt=await readFile(join(dir,'prompt-0'),'utf8');assert.match(prompt,/TUTOR_REPORTED_FRACTIONS_GAP/);assert.match(prompt,/PERSONALIZED_REQUEST/);assert.match(prompt,/prerequisite gap/);assert.match(prompt,/objectiveId exactly matches and whose support is independent/);const args=JSON.parse(await readFile(join(dir,'args.json'),'utf8'));assert.ok(args.includes('read-only'));assert.ok(args.includes('shell_tool'));assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'));});
});

test('rules follow the booked subject, level and duration instead of one pilot topic',async()=>{
 const{generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 const primary={purpose:'booking',subject:'אנגלית',level:'כיתה א–ב',request:'להכיר צבעים באנגלית',durationMin:45,history:[],readiness:'מכיר כמה מילים'};
 await inert([{...visualDeckFixture(),durationMin:45}],async dir=>{await generateVisualLesson({context:primary,sourceIds:[],timeoutMs:3000}).catch(()=>{});const prompt=await readFile(join(dir,'prompt-0'),'utf8');assert.match(prompt,/Sizing for 45 minutes/);assert.match(prompt,/early primary grades/);assert.match(prompt,/כיתה א–ב/);assert.doesNotMatch(prompt,/Calibration corrections|35372|Official sources:/);});
});

test('booking generation and its retry use the same compiled guidance and hash', async () => {
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 await inert([{},visualDeckFixture()],async dir=>{
  let runFolderHash;
  const rule='APPROVED_MATH_GENERATION_RULE';
  await generateVisualLesson({context:{...context,purpose:'booking'},sourceIds:[],timeoutMs:3000,
   ruleContext:{role:'generator',subject:'math',templateId:null,skillKeys:[],artifactTypes:['slides']},
   rules:[{id:1,runId:1,level:4,scopeKey:'math',target:'generator',artifactType:'slides',guidance:rule,revokedAt:null}],
   onRunFolder:folder=>{runFolderHash=folder.hash;assert.deepEqual(folder.policyIds,[1]);}});
  const guidance=await readFile(join(dir,'guidance-0'),'utf8');
  assert.match(guidance,/Level 4.*Approved guidance/);
  assert.match(guidance,new RegExp(rule));
  assert.equal(await readFile(join(dir,'guidance-1'),'utf8'),guidance);
  assert.equal(runFolderHash,createHash('sha256').update(JSON.stringify([['AGENTS.md',guidance]])).digest('hex'));
  for(const attempt of [0,1])assert.doesNotMatch(await readFile(join(dir,'prompt-'+attempt),'utf8'),new RegExp(rule));
 });
});

test('each visual attempt restores the compiled guidance before starting Codex', async () => {
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 await inert([{rawOutput:'{}',changeGuidance:true},visualDeckFixture()],async dir=>{
  await generateVisualLesson({context,sourceIds:[],ruleContext:{role:'generator',subject:'math',templateId:null,skillKeys:[],artifactTypes:['slides']},
   rules:[{id:1,runId:1,level:4,scopeKey:'math',target:'generator',artifactType:'any',guidance:'Use a worked example',revokedAt:null}],timeoutMs:3000});
  const first=await readFile(join(dir,'guidance-0'),'utf8');
  assert.match(first,/Use a worked example/);
  assert.equal(await readFile(join(dir,'guidance-1'),'utf8'),first);
 });
});

test('both Codex home instruction files block generation before spawn', async () => {
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 for(const name of ['AGENTS.md','AGENTS.override.md']){
  await inert([visualDeckFixture()],async dir=>{
   await writeFile(join(process.env.CODEX_HOME,name),'Synthetic user guidance');
   await assert.rejects(generateVisualLesson({context,sourceIds:[],timeoutMs:3000}),{kind:'engine-home-guidance'});
   await assert.rejects(readFile(join(dir,'count')),{code:'ENOENT'});
  });
 }
});

test('Codex home instruction files are checked again before a retry', async () => {
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 await inert([{},visualDeckFixture()],async dir=>{
  await assert.rejects(generateVisualLesson({context,sourceIds:[],timeoutMs:3000,onRejected:async()=>{
   await writeFile(join(process.env.CODEX_HOME,'AGENTS.override.md'),'Synthetic user guidance');
  }}),{kind:'engine-home-guidance'});
  assert.equal(await readFile(join(dir,'count'),'utf8'),'1');
 });
});

test('a control character in model output is sent back for repair with its field path, not rendered',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 const damaged=visualDeckFixture();damaged.slides[1].prompt='מאורע \u0000 ומאורע';
 const diagnostics=[];
 await inert([damaged,visualDeckFixture()],async dir=>{
  const lesson=await generateVisualLesson({context,sourceIds:[],timeoutMs:3000,onRejected:event=>diagnostics.push(event.diagnostic)});
  assert.doesNotMatch(JSON.stringify(lesson),/\\u0000/);
  assert.equal(await readFile(join(dir,'count'),'utf8'),'2');
  assert.match(await readFile(join(dir,'prompt-1'),'utf8'),/"rule":"control_character","path":"slides\[1\]\.prompt"/);
 });
 assert.ok(diagnostics[0].violations.some(v=>v.rule==='control_character'&&v.path==='slides[1].prompt'));
});

test('presenter-note minutes that miss the lesson length are sent back for repair',async()=>{
 const {generateVisualLesson}=await import('../../src/lib/server/lesson/visual-generation.ts');
 const short=visualDeckFixture();short.slides[0].presenterNotes.minutes-=1;
 const diagnostics=[];
 await inert([short,visualDeckFixture()],async dir=>{
  await generateVisualLesson({context,sourceIds:[],timeoutMs:3000,onRejected:event=>diagnostics.push(event.diagnostic)});
  assert.equal(await readFile(join(dir,'count'),'utf8'),'2');
  assert.match(await readFile(join(dir,'prompt-1'),'utf8'),/"rule":"notes_duration","path":"slides"/);
 });
 assert.ok(diagnostics[0].violations.some(v=>v.rule==='notes_duration'&&v.path==='slides'));
});
