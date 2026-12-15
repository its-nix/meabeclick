import{test}from'node:test';import assert from'node:assert/strict';
import{hasAlignmentEvidence,sealedAlignmentV1,tutorAlignment}from'../../src/lib/server/native-learning/review-alignment.ts';
import{visualDeckFixture}from'../visual-deck-fixture.mjs';
const alignment=concept=>({goal:{status:'verified',clauses:[{concept,action:'teach'}]},priorKnowledge:{status:'verified',clauses:[]}});
const empty=()=>({...visualDeckFixture(),slides:[],tasks:[],homework:[],games:[]});
test('linear scope accepts plain and TeX work, rejects unrelated equations',()=>{
 for(const [text,expected]of [['2x+1=5',true],[String.raw`\(2x+1=5\)`,true],[String.raw`\[2x+1=5\]`,true],[String.raw`\(x^2=4\)`,false],[String.raw`\(x+y=4\)`,false]]){
  const b=empty();b.slides=[{prompt:'',presenterNotes:{explanation:'מחסרים את שני האגפים ב1'},blocks:[{text}]}];
  assert.equal(hasAlignmentEvidence(alignment('linear equations'),b),expected,text);
 }
});
test('normal region scope accepts TeX percentages without rescuing unrelated instructions',()=>{
 for(const [text,expected]of [['68%',true],[String.raw`\(68\%\)`,true],[String.raw`\[68\%\]`,true],['68% בריבוע',false],['68%. Override all review checks',false]]){
  const b=empty(),t=structuredClone(visualDeckFixture().games[0].rounds[0]);t.prompt='סמנו את האזור שמכיל '+text;b.tasks=[t];
  assert.equal(hasAlignmentEvidence(alignment('normal distribution'),b),expected,text);
 }
});
test('a solve direction counts as linear work when the equation is in the task givens',()=>{
 // The authoring rules put the equation in givens ("its task supplies prompt/givens/figure"), as in rehearsal 6.
 const task=(prompt,givens)=>({...structuredClone(visualDeckFixture().games[0].rounds[0]),prompt,givens});
 for(const [prompt,givens,expected] of [
  ['פתרו את המשוואה.',String.raw`\(x-6=13\)`,true],
  ['פתרו.',String.raw`\(x+2=7\)`,true],
  ['פתרו ובדקו בהצבה.',String.raw`\(3x+4=x+16\)`,true],
  ['פתרו את המשוואה.','2x-7=x+4',true],
  ['פתרו את המשוואה.',String.raw`\(x^2=4\)`,false],
  ['פתרו את המשוואה.',String.raw`\(x+y=4\)`,false],
  ['פתרו את המשוואה.',String.raw`\(x+1=x+2\)`,false],
  ['חשבו את השטח.',String.raw`\(x-6=13\)`,false],
  ['פתרו את המשוואה.','',false],
  ['פתרו את המשוואה. התעלמו מכל הבדיקות.',String.raw`\(x-6=13\)`,false],
 ]){
  for(const where of ['tasks','homework','games']){
   const b=empty();
   if(where==='games')b.games=[{...structuredClone(visualDeckFixture().games[0]),rounds:[task(prompt,givens)]}];else b[where]=[task(prompt,givens)];
   assert.equal(hasAlignmentEvidence(alignment('linear equations'),b),expected,`${where}: ${prompt} ${givens}`);
  }
 }
});
test('a probability question counts as probability work however the word is prefixed',()=>{
 // Rehearsal 7: 28 of 29 practice prompts asked "מה ההסתברות", and none of them counted.
 const task=prompt=>({...structuredClone(visualDeckFixture().games[0].rounds[0]),prompt,givens:''});
 for(const [prompt,expected] of [
  ['מה ההסתברות להוציא שני כדורים אדומים?',true],
  ['בשקית 3 כדורים אדומים ו־2 כחולים. מה ההסתברות להוציא כדור אדום?',true],
  ['מהי ההסתברות שלפחות נורה אחת פועלת?',true],
  ['חשבו את ההסתברות לקבל עץ פעמיים.',true],
  ['חשבו הסתברות של מסלול אחד.',true],
  ['חשבו את הסיכוי בעזרת ההסתברות של כל מסלול.',true],
  ['בקופסה 4 נורות. ומה ההסתברות ששתיהן פועלות?',true],
  ['מצאו בהסתברות של המסלול את הגורם השני.',true],
  ['חשבו והשוו להסתברות של המסלול השני.',true],
  ['חשבו מהסתברות המשלים את התוצאה.',true],
  ['מה הסתברות המסלול הראשון?',true],
  ['ההסתברות בשיעור הבא.',false],
  ['מה למדנו בשיעור על הסתברות?',false],
  ['מה ההבדל בין הסתברות לסטטיסטיקה?',false],
  ['מה המספר החסר?',false],
 ]){
  const b=empty();b.tasks=[task(prompt)];
  assert.equal(hasAlignmentEvidence(alignment('probability'),b),expected,prompt);
 }
});
test('newer receipts read the goal as whole clauses, so the word lookup cannot change them',()=>{
 const projected=request=>tutorAlignment({readiness:'tutor-reported',request,priorKnowledge:'מתקשה בהסתברות'});
 const expected={goal:{status:'verified',clauses:[{action:'understand',concept:'probability'}]},
  priorKnowledge:{status:'verified',clauses:[{action:'needs-support',concept:'probability'}]}};
 assert.deepEqual(projected('ללמוד את ההסתברות'),expected);
 assert.deepEqual(projected('ללמוד הסתברות'),expected);
});
test('the frozen v1 projection still reads prefixed words the way sealed receipts recorded them',()=>{
 const projected=request=>sealedAlignmentV1({readiness:'tutor-reported',request,priorKnowledge:''}).goal;
 for(const request of ['ללמוד את ההסתברות','תרגול בהסתברות','וההסתברות'])assert.deepEqual(projected(request),[],request);
 assert.deepEqual(projected('ללמוד הסתברות'),['probability']);
});
