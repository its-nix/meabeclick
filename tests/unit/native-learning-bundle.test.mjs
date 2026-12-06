import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
import {provider,config} from '../central-drive-fixture.mjs';
import {exportNativeBundle,publishNativeReviewBundle} from '../../src/lib/server/native-learning/bundle.ts';

test('native export stops when its caller aborts during export',async()=>{
 const controller=new AbortController(),reason=Error('fixture paused');
 const pending=exportNativeBundle({bundle:visualDeckFixture(),activityBaseUrl:'https://example.test/app/native-review-activities'},
  {signal:controller.signal});
 controller.abort(reason);
 await assert.rejects(pending,error=>error===reason);
});

test('native export creates real editable packages with separate private answers and question-only homework',async()=>{
 const bundle=visualDeckFixture();bundle.slides[0].presenterNotes.expectedAnswer='PRIVATE_EXPECTED_9';bundle.homework[0].solution='PRIVATE_SOLUTION_9';
 const out=await exportNativeBundle({bundle,activityBaseUrl:'https://meabeclick.com/app/native-review-activities'});
 assert.equal(out.slides.subarray(0,2).toString(),'PK');assert.equal(out.homework.subarray(0,2).toString(),'PK');
 const {readFile}=await import('node:fs/promises');
 const logo=await readFile(new URL('../../static/images/logos/logo-slate.svg',import.meta.url),'utf8');
 const intrinsic=logo.match(/viewBox="[^"]*?([\d.]+) ([\d.]+)"/);const ratio=Number(intrinsic[1])/Number(intrinsic[2]);
 for(const [key,file,pattern]of [['slides','ppt/slides/slide1.xml',/<p:pic>[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/],['homework','word/document.xml',/<wp:extent cx="(\d+)" cy="(\d+)"/]]){
  const match=officeMembers(out[key]).get(file).toString().match(pattern);assert.ok(match,key+' logo missing');assert.ok(Math.abs(Number(match[1])/Number(match[2])-ratio)<.00001,key+' logo must preserve the shared artwork aspect ratio');
 }

 assert.match(out.speakerNotes.join('\n'),/PRIVATE_EXPECTED_9/);assert.match(out.speakerNotes.join('\n'),/PRIVATE_SOLUTION_9/);assert.doesNotMatch(out.homeworkText,/PRIVATE_/);
 assert.ok(out.slideCount>bundle.slides.length,'authored model states/reveals become progressive slides');
 assert.equal(out.slideMap[0].firstSlide,1);assert.equal(out.slideMap.at(-1).lastSlide,out.slideCount);
 assert.equal(out.activities.length,3);assert.ok(out.activities.every(a=>a.url.startsWith('https://meabeclick.com/app/native-review-activities')));
 const changed=structuredClone(bundle);changed.homework[0].solution+=' new revision';
 assert.notEqual(out.sourceHash,(await exportNativeBundle({bundle:changed,activityBaseUrl:'https://meabeclick.com/app/native-review-activities'})).sourceHash);
});

test('review publisher creates native MIME documents and replay preserves human edits',async()=>{
 const p=provider();const workspace={workspaceId:'workspace12345',reviewId:'review12345'};
 p.files.set(workspace.workspaceId,{id:workspace.workspaceId,mimeType:'application/vnd.google-apps.folder',parents:[config.learningFolderId],owners:[{emailAddress:config.ownerEmail}],permissions:[{type:'user'}]});
 p.files.set(workspace.reviewId,{id:workspace.reviewId,mimeType:'application/vnd.google-apps.folder',parents:[workspace.workspaceId],owners:[{emailAddress:config.ownerEmail}],permissions:[{type:'user'}]});
 const dependencies={access:p.access,workspace,fetch:p.fetch};const input={bundle:visualDeckFixture(),key:'synthetic-pilot',activityBaseUrl:'https://meabeclick.com/app/native-review-activities'};
 const first=await publishNativeReviewBundle(input,dependencies);p.files.get(first.slides.id).human='edited';const count=p.files.size;
 const second=await publishNativeReviewBundle(input,dependencies);
 assert.equal(first.slides.mimeType,'application/vnd.google-apps.presentation');assert.equal(first.homework.mimeType,'application/vnd.google-apps.document');assert.equal(second.slides.id,first.slides.id);assert.equal(p.files.size,count);assert.equal(p.files.get(first.slides.id).human,'edited');
 assert.match(p.files.get(first.reviewFolderId).name,/^\d{4}-\d{2}-\d{2} \d{6} · /);
 assert.match(p.files.get(first.slides.id).name,/^01 מצגת · /);assert.match(p.files.get(first.homework.id).name,/^02 שיעורי בית · /);
 assert.equal(first.notesLocation,'slides');assert.equal(first.tutorNotes,undefined);assert.equal([...p.files.values()].filter(f=>f.mimeType==='application/vnd.google-apps.document').length,1,'only homework creates a Doc');
 assert.ok(p.calls.every(c=>!c.url.includes('/permissions')));assert.equal(first.state,'draft');
 p.files.get(workspace.reviewId).permissions=[{type:'anyone'}];await assert.rejects(publishNativeReviewBundle(input,dependencies),/privacy/);
});

test('lost native import acknowledgement reconciles by immutable source before creating anything else',async()=>{
 const p=provider(),workspace={workspaceId:'workspace12345',reviewId:'review12345'};
 for(const [id,parent]of [[workspace.workspaceId,config.learningFolderId],[workspace.reviewId,workspace.workspaceId]])p.files.set(id,{id,mimeType:'application/vnd.google-apps.folder',parents:[parent],owners:[{emailAddress:config.ownerEmail}],permissions:[{type:'user'}]});
 let lost=false;const fetch=async(input,init)=>{const response=await p.fetch(input,init);if(!lost&&String(input).includes('uploadType=multipart')){lost=true;throw Error('lost acknowledgement');}return response;};
 const dependencies={access:p.access,workspace,fetch};const input={bundle:visualDeckFixture(),key:'lost-import-pilot',activityBaseUrl:'https://meabeclick.com/app/native-review-activities'};
 await assert.rejects(publishNativeReviewBundle(input,dependencies),/google/);
 const slides=[...p.files.values()].find(f=>f.mimeType==='application/vnd.google-apps.presentation');slides.human='survives retry';
 const result=await publishNativeReviewBundle(input,dependencies);
 assert.equal(result.slides.id,slides.id);assert.equal(slides.human,'survives retry');assert.equal([...p.files.values()].filter(f=>f.mimeType==='application/vnd.google-apps.presentation').length,1);
});

test('committed renderer identity matches exporter, shared visuals, brand, fonts and locked dependencies',async()=>{
 const {readFile}=await import('node:fs/promises');const {createHash}=await import('node:crypto');
 const manifest=JSON.parse(await readFile(new URL('../../src/lib/server/native-learning/renderer-manifest.json',import.meta.url),'utf8'));
 const files={};
 for(const name of Object.keys(manifest.files))files[name]=createHash('sha256').update(await readFile(new URL('../../'+name,import.meta.url))).digest('hex');
 assert.deepEqual(manifest.files,files,'Renderer changed: run node scripts/native-renderer-manifest.mjs to create a new immutable native draft identity');
 assert.equal(manifest.rendererHash,createHash('sha256').update(JSON.stringify({version:1,files})).digest('hex'));
});

// Read Office ZIP members with built-in decompression so this regression needs no external CLI.
function officeMembers(bytes){
 const {inflateRawSync}=builtinZlib;const entries=new Map();
 const end=bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));let offset=bytes.readUInt32LE(end+16);
 for(let i=0;i<bytes.readUInt16LE(end+10);i++){
  const method=bytes.readUInt16LE(offset+10),size=bytes.readUInt32LE(offset+20),nameLength=bytes.readUInt16LE(offset+28),extraLength=bytes.readUInt16LE(offset+30),commentLength=bytes.readUInt16LE(offset+32),local=bytes.readUInt32LE(offset+42),name=bytes.subarray(offset+46,offset+46+nameLength).toString();
  const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28),content=bytes.subarray(start,start+size);
  assert.ok(method===0||method===8);entries.set(name,method===8?inflateRawSync(content):content);offset+=46+nameLength+extraLength+commentLength;
 }
 return entries;
}
const builtinZlib=await import('node:zlib');
test('double-dollar math renders as formula assets in public slides, homework and private notes',async()=>{
 const bundle=visualDeckFixture(),activityBaseUrl='https://meabeclick.com/app/native-review-activities';
 const baseline=await exportNativeBundle({bundle,activityBaseUrl});
 const expression='$$\\frac{17}{29}$$';
 bundle.slides[0].prompt='איזה חלק מייצג '+expression+'?';
 bundle.homework[0].prompt='מה משמעות החלק '+expression+'?';
 bundle.slides[0].presenterNotes.explanation='מסבירים את '+expression+' בעזרת חלוקה לחלקים.';
 const rendered=await exportNativeBundle({bundle,activityBaseUrl});
 for(const key of ['slides','homework']){
  const entries=officeMembers(rendered[key]),before=officeMembers(baseline[key]);
  const xml=[...entries].filter(([name])=>name.endsWith('.xml')).map(([,bytes])=>bytes.toString()).join('\n');
  const textRuns=[...xml.matchAll(/<(?:a|w):t(?:\s[^>]*)?>([\s\S]*?)<\/(?:a|w):t>/g)].map(match=>match[1]).join('\n');
  assert.doesNotMatch(textRuns,/\$\$|\\frac\{17\}\{29\}/,key+' contains raw TeX instead of a formula');
  assert.ok([...entries.keys()].filter(name=>name.includes('/media/')&&!name.endsWith('/')).length>[...before.keys()].filter(name=>name.includes('/media/')&&!name.endsWith('/')).length,key+' must contain the new rendered formula image');
 }
});

test('mixed Hebrew and math fit measured nonoverlapping native runs without Office autofit',async()=>{
 const {layoutNativeText}=await import('../../src/lib/server/native-learning/bundle.ts');
 const cases=[
  ['ציון התקן \\(z\\) הוא מספר סטיות התקן מן הממוצע. ימינה הוא חיובי, שמאלה שלילי, ובממוצע \\(z=0\\).',{x:8.5,y:2.45,w:3.8,h:1.925},22],
  ['פתחו את המקור בהגדלה. קראו יחד את הנתון \\(s=8\\) ואת המשפט: 93% מן הציונים נמוכים מ־84.',{x:8.5,y:2.45,w:3.8,h:4},22],
  ['מהו מספר המילים שקוראת תלמידה שציון התקן שלה הוא \\(z=-0.5\\)?',{x:.7,y:3.1,w:11.9,h:.7},24],
 ];
 for(const [text,box,size]of cases){
  const runs=await layoutNativeText(text,box,size);assert.ok(runs.some(r=>r.math));assert.ok(runs.some(r=>!r.math));
  for(const r of runs){assert.ok(r.fontSize>=17,'projection copy remains legible');assert.ok(r.x>=box.x-.0001&&r.y>=box.y-.0001&&r.x+r.w<=box.x+box.w+.0001&&r.y+r.h<=box.y+box.h+.0001,'run must fit its authored box');}
  for(let i=0;i<runs.length;i++)for(let j=i+1;j<runs.length;j++){const a=runs[i],b=runs[j],overlapX=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x),overlapY=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y);assert.ok(overlapX<.0001||overlapY<.0001,'math and editable narrative must never overlap');}
 }
});

test('every native slide carries its own private speaker notes with stage cues and matching solutions',async()=>{
 const bundle=visualDeckFixture();bundle.slides[0].presenterNotes.expectedAnswer='PRIVATE_EXPECTED_9';bundle.homework[0].solution='PRIVATE_SOLUTION_9';
 const out=await exportNativeBundle({bundle,activityBaseUrl:'https://example.test/app/native-review-activities'}),members=officeMembers(out.slides);
 assert.equal(out.tutorNotes,undefined,'the teacher guide belongs inside the deck, not a separate document');
 assert.equal(out.speakerNotes.length,out.slideCount);
 for(let i=1;i<=out.slideCount;i++){
  const notes=members.get(`ppt/notesSlides/notesSlide${i}.xml`)?.toString();assert.ok(notes,`slide ${i} needs real speaker notes`);assert.match(notes,/מה אומרים/);assert.match(notes,/עוצרים ושואלים/);assert.match(notes,/טעות שכדאי לזהות/);assert.match(notes,/צעד/);
 }
 assert.match(out.speakerNotes[0],/PRIVATE_EXPECTED_9/);assert.notEqual(out.speakerNotes[0],out.speakerNotes[1],'builds need their current-stage guidance');
 assert.match(out.speakerNotes.at(-1),/PRIVATE_SOLUTION_9/,'the former teacher answer guide stays in the teacher deck');
 for(const [name,bytes]of members)if(/^ppt\/slides\/slide\d+\.xml$/.test(name))assert.doesNotMatch(bytes.toString(),/PRIVATE_/,'private answers must not become projected text');
 const homeworkXml=officeMembers(out.homework).get('word/document.xml').toString();assert.doesNotMatch(homeworkXml,/PRIVATE_/);
});

test('fraction givens stay visible in native Slides, Docs and the public player',async()=>{
 const {visualLessonProblems,publicVisualLesson}=await import('../../src/lib/learning/deck/model.ts');
 const {renderVisualDeck}=await import('../../src/lib/server/visual-deck-render.ts');
 const bundle=visualDeckFixture();
 const threeFifths={mode:'partition',parts:[1,1,1,1,1],shaded:3};
 const unequal={mode:'partition',parts:[1,3,1],shaded:1};
 const block=model=>({type:'model',text:'',model,sourceId:null,reveal:0});
 bundle.slides[0].blocks=[block(unequal),block(threeFifths)];
 bundle.slides[0].layout='compare';
 bundle.tasks[0].model=threeFifths;
 bundle.tasks[0].check={kind:'choice',answer:1,options:[String.raw`\(\frac{1}{5}\)`,String.raw`\(\frac{3}{5}\)`,String.raw`\(\frac{5}{3}\)`]};
 bundle.homework[0].model=threeFifths;
 assert.deepEqual(visualLessonProblems(bundle),[]);
 const html=renderVisualDeck(bundle,{view:'lesson',baseUrl:'https://example.test/preview'});
 const bars=[...html.matchAll(/<svg[^>]+data-partition-bar>(.*?)<\/svg>/g)].map(m=>m[1]);
 assert.ok(bars.length>=2);
 assert.deepEqual([...bars[0].matchAll(/ width="([\d.]+)"/g)].map(m=>Number(m[1])),[168,504,168]);
 assert.equal((bars[1].match(/<rect /g)||[]).length,5);
 assert.equal((bars[1].match(/fill="#2563eb"/g)||[]).length,3);
 const rendered=await exportNativeBundle({bundle,activityBaseUrl:'https://example.test/app/native-review-activities'});
 const slide=officeMembers(rendered.slides).get('ppt/slides/slide1.xml').toString();
 assert.match(slide,/בגדלים שונים/);
 assert.match(slide,/חלקים שווים/);
 const taskScene=bundle.slides.find(scene=>scene.taskId===bundle.tasks[0].id);
 const page=rendered.slideMap.find(scene=>scene.sceneId===taskScene.id).firstSlide;
 const taskXml=officeMembers(rendered.slides).get(`ppt/slides/slide${page}.xml`).toString();
 const choices=[...taskXml.matchAll(/<p:pic>.*?<\/p:pic>/gs)].map(([picture])=>({
  expression:picture.match(/descr="([^"]*)"/)[1],
  top:Number(picture.match(/<a:off x="\d+" y="(\d+)"/)[1]),
  height:Number(picture.match(/<a:ext cx="\d+" cy="(\d+)"/)[1]),
 })).filter(choice=>choice.expression.includes(')/('));
 assert.deepEqual(choices.map(choice=>choice.expression),['(1)/(5)','(3)/(5)','(5)/(3)']);
 const emuPerInch=914400;
 for(const [index,choice] of choices.entries()){
  assert.ok(choice.height>=.65*emuPerInch,'a projected fraction should be readable');
  if(index)assert.ok(choice.top>choices[index-1].top+choices[index-1].height+.15*emuPerInch,'choices need separate rows');
 }
 for(const label of ['א','ב','ג'])assert.ok(taskXml.includes('<a:t>'+label+'</a:t>'));
 const doc=officeMembers(rendered.homework).get('word/document.xml').toString();
 assert.match(doc,/חלקים שווים/);
 assert.equal(publicVisualLesson(bundle).homework[0].check.answer,undefined);
 for(const invalid of [{...threeFifths,parts:[0,1]},{...threeFifths,shaded:6},{...threeFifths,parts:[1.5,1]}]){
  bundle.homework[0].model=invalid;
  assert.ok(visualLessonProblems(bundle).length);
 }
});
