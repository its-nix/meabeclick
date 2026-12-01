// The report form opens with the lesson's planned objectives marked covered
// and their plan skills preselected, so the tutor only toggles exceptions.
// The quick "understood / needs more practice" fields are plan statuses from
// the existing vocabulary and never claim independent mastery.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {objectiveSkillMap,prepopulatedSkillIds}=await import('../../src/lib/server/reports/prepopulate.ts');
const {QUICK_ASSESSMENT}=await import('../../src/routes/app/report/[booking]/quick-assessment.ts');
const {STATUSES,SATISFIED}=await import('../../src/lib/plan-status.ts');

const skills=[{id:1,key:'area',title:'שטח מתחת לעקומה'},{id:2,key:'k2',title:'קוראים  שטח כהסתברות'},
 {id:3,key:'k3',title:'זהה'},{id:4,key:'k4',title:'זהה'}];

test('an objective maps by plan key first, then by one normalized title, else to nothing',()=>{
 assert.deepEqual(objectiveSkillMap([
  {id:'area',title:'כותרת אחרת'},
  {id:'prob',title:'קוראים שטח  כהסתברות'},
  {id:'dup',title:'זהה'},
  {id:'none',title:'נושא שאינו בתכנית'},
 ],skills),{area:1,prob:2,dup:null,none:null});
});

test('the prepopulated coverage is the distinct mapped skills, in objective order',()=>{
 assert.deepEqual(prepopulatedSkillIds({a:2,b:null,c:1,d:2}),[2,1]);
});

test('quick assessment uses the existing statuses and never records independent mastery',()=>{
 assert.deepEqual(Object.keys(QUICK_ASSESSMENT).sort(),['practice','understood']);
 for(const status of Object.values(QUICK_ASSESSMENT))assert.ok(STATUSES.includes(status));
 assert.notEqual(QUICK_ASSESSMENT.understood,'independent');
 assert.notEqual(QUICK_ASSESSMENT.practice,'independent');
 assert.ok(!SATISFIED.includes(QUICK_ASSESSMENT.practice),'needs practice must not satisfy a prerequisite');
});

test('the form never preselects an assessment; only coverage is prepopulated',()=>{
 const page=readFileSync('src/routes/app/report/[booking]/+page.svelte','utf8');
 assert.match(page,/bind:value=\{statusChoice\[s.id\]\}/);
 const quick=readFileSync('src/routes/app/report/[booking]/QuickAssessment.svelte','utf8');
 assert.match(quick,/QUICK_ASSESSMENT/);
 assert.match(quick,/onclick=\{[^}]*quick\(/,'a quick assessment is a click');
 assert.doesNotMatch(page,/statusChoice\s*=\s*\{[^}]+\}/,'statusChoice starts empty');
 const server=readFileSync('src/routes/app/report/[booking]/+page.server.ts','utf8');
 assert.match(server,/objectiveSkillMap/);
 assert.match(server,/deliverableMaterials/);
});
