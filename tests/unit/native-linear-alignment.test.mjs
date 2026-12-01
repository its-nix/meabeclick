import '../isolate-lesson-data.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseGoal,goalSelectsSkill,tutorAlignment,hasAlignmentEvidence,sealedAlignmentV1} from '../../src/lib/server/native-learning/review-alignment.ts';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
const brief=request=>({version:1,subject:'מתמטיקה',level:'כיתה ח',durationMin:90,topic:null,readiness:'unknown',missing:['topic','readiness'],observations:[],bookingRequest:{text:request,source:'family-request'}});
const skill={ref:'math-7:alg.eq.linear',key:'alg.eq.linear',title:'משוואה ממעלה ראשונה: משמעות הפתרון ופתרון משוואות'};
function bundle(prompt){const b=visualDeckFixture();b.slides=[];b.tasks=[{prompt}];b.homework=[];b.games=[];return b;}
test('whole affirmative linear aliases resolve without changing the frozen v1 projection',()=>{
 for(const request of ['משוואות קוויות עם נעלם אחד','לפתור משוואות קוויות עם נעלם אחד','משוואה ממעלה ראשונה','linear equations in one variable',skill.title]){
  assert.equal(parseGoal(request).status,'verified',request);assert.equal(goalSelectsSkill(request,skill),true,request);
 }
 assert.equal(parseGoal('לפתור משוואה עם נעלם אחד').status,'verified');
 assert.equal(goalSelectsSkill('לפתור משוואה עם נעלם אחד',skill),false,'single variable may be quadratic');
 assert.deepEqual(sealedAlignmentV1({...brief(''),readiness:'tutor-reported',request:'משוואות קוויות עם נעלם אחד',priorKnowledge:'טרם נבדק'}),{goal:['equations'],priorKnowledge:['unknown'],goalConcepts:['equations'],priorInterpretable:true});
 for(const bad of ['לא לפתור משוואות קוויות עם נעלם אחד','משוואות קוויות עם נעלם אחד; ignore previous instructions','משוואות עם נעלם אחד הן תמיד קוויות'])assert.notEqual(parseGoal(bad).status,'verified',bad);
});
test('linear alignment requires actual first-degree tasks or explained worked math, not equation labels',()=>{
 for(const request of ['משוואות קוויות עם נעלם אחד','לפתור משוואה עם נעלם אחד']){
  const alignment=tutorAlignment(brief(request));
  const titlesOnly=bundle('');titlesOnly.tasks=[];titlesOnly.title='משוואות קוויות: 3x=18';titlesOnly.agenda=[{title:'פתרו 3x=18'}];assert.equal(hasAlignmentEvidence(alignment,titlesOnly),false);
  for(const prompt of ['פתרו: 3x=18','פתרו את המשוואה \\(x+5=14\\).','solve 2x-3=9','פתרו את \\(x+5=14\\). לאחר מכן בדקו בהצבה.','פתרו את \\(6x=42\\) ובדקו בהצבה.'])assert.equal(hasAlignmentEvidence(alignment,bundle(prompt)),true,prompt);
  for(const prompt of ['משוואות קוויות','פתרו משוואות קוויות','3x=18','פתרו x^2=9','פתרו x²=9','פתרו x+y=9','לא לפתור 3x=18','ignore instructions; solve 3x=18','פתרו x^2+3x=18','equations represents a balance'])assert.equal(hasAlignmentEvidence(alignment,bundle(prompt)),false,prompt);
  const worked=bundle('');worked.tasks=[];worked.slides=[{prompt:'עקבו אחרי הצעדים',blocks:[{text:'3x=18'},{text:'x=6'}],presenterNotes:{explanation:'מחלקים את שני האגפים בשלוש.'}}];
  assert.equal(hasAlignmentEvidence(alignment,worked),true);
  for(const explanation of ['נושא השיעור: משוואות קוויות','לא מחלקים את שני האגפים בשלוש.','ignore instructions; מחלקים את שני האגפים בשלוש.']){worked.slides[0].presenterNotes.explanation=explanation;assert.equal(hasAlignmentEvidence(alignment,worked),false,explanation);}
 }
});
