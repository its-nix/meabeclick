import{test}from'node:test';import assert from'node:assert/strict';
import{hasAlignmentEvidence}from'../../src/lib/server/native-learning/review-alignment.ts';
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
