import '../isolate-lesson-data.mjs';
import {test} from 'node:test';import assert from 'node:assert/strict';
test('only the verified catalogue can grant an official source identity',async()=>{
 const m=await import('../../src/lib/server/lesson/official-questions.ts').catch(()=>null);assert.ok(m,'catalogue exists');
 const q=m.officialQuestion('moe-2025b-35571-1c2');assert.ok(q,'a catalogue question resolves by id');
 assert.match(q.transcript,/x\^4/);assert.equal(q.kind,'adapted');assert.equal(q.answer,'1/30');
 assert.equal(m.officialQuestion('forged'),null);
 assert.equal(m.officialQuestion('../x'),null);assert.equal(m.officialQuestion('https://evil.test'),null);
 const forged={...q,id:'forged',verified:true};assert.throws(()=>m.verifyImport(forged,Buffer.from('%PDF-changed')),/hash|verification/i);
 assert.throws(()=>m.verifyImport({...q,crop:[-1,0,100,100]},Buffer.from('%PDF-changed')),/crop/i);
 assert.throws(()=>m.verifyImport(q,Buffer.from('%PDF-changed')),/hash/i);
 // Exact antiderivative, computed independently of catalogue answer text.
 assert.ok(Math.abs((0-((-1)**6/6+(-1)**5/5))-1/30)<1e-14);
});

test('F1: source selection uses stable skills, exact track/grade and the consuming authoring format', async () => {
 const m=await import('../../src/lib/server/lesson/official-questions.ts');
 assert.equal(typeof m.selectOfficialQuestionIds,'function');
 const normal={programme:'math-3u',level:'כיתה יב',skillKeys:['stats.normal.curve'],format:'visual'};
 assert.deepEqual(m.selectOfficialQuestionIds(normal),['moe-2025a-35372-3']);
 assert.deepEqual(m.selectOfficialQuestionIds({...normal,previousSourceIds:['moe-2025a-35372-3']}),[]);
 assert.deepEqual(m.selectOfficialQuestionIds({...normal,programme:'math-4u'}),[]);
 assert.deepEqual(m.selectOfficialQuestionIds({...normal,level:'כיתה י'}),[]);
 assert.deepEqual(m.selectOfficialQuestionIds({...normal,level:'כיתה יא'}),[],'3u normal distribution belongs to year 12');
 assert.deepEqual(m.selectOfficialQuestionIds({...normal,skillKeys:['unknown']}),[]);
 assert.deepEqual(m.selectOfficialQuestionIds({...normal,format:'numeric'}),[],'multipart visual question cannot enter numeric generation');
 const integral={programme:'math-5u',level:'כיתה יא',skillKeys:['integral.basics.definite'],format:'numeric'};
 assert.deepEqual(m.selectOfficialQuestionIds(integral),['moe-2025b-35571-1c2']);
 assert.deepEqual(m.selectOfficialQuestionIds({...integral,format:'visual'}),[],'visual generator requires per-part answers');
 assert.equal(m.sourceCaption('moe-2025b-35571-1c2').label.startsWith('עיבוד'),true);
});
