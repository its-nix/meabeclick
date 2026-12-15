import {test} from 'node:test';
import assert from 'node:assert/strict';
import {answerSelectsSkills} from '../../src/lib/server/native-learning/review-alignment.ts';
import {templateById} from '../../src/lib/server/plans/templates.ts';

const topic=key=>templateById('math-5u').topics.find(t=>t.key===key);
const GIVEN='prob.conditional.given',TREE='prob.conditional.tree',TABLE='prob.conditional.table',DISJOINT='prob.basics.disjoint';
// HARD asks only about difficulty, so a bare name counts. OPEN, ALONE and EXAM ask something else.
const HARD='מה הכי קשה לך בהסתברות?',OPEN='מה חשוב שנדע לפני השיעור?',ALONE='מה הצלחת לפתור לבד?',EXAM='מתי המבחן הקרוב?';
const check=(rows,key='prob')=>{for(const [question,answer,expected] of rows)
 assert.deepEqual(answerSelectsSkills(answer,question,topic(key)),expected,`${question} | ${answer}`);};

test('whole difficulty or practice clauses select their skills under any question',()=>check([
 [OPEN,'אני מתקשה בעיקר בהסתברות מותנית',[GIVEN]],
 [OPEN,'החלק הכי קשה הוא הסתברות מותנית. את השאר אני מבין',[GIVEN]],
 [OPEN,'מרחב מדגם קל לי, אבל הסתברות מותנית הכי קשה לי',[GIVEN]],
 [OPEN,'לא מבינה הסתברות מותנית ועץ הסתברויות',[GIVEN,TREE]],
 [OPEN,'התפלגות בינומית קשה לי',['prob.binomial.bernoulli']],
 [OPEN,'אני רוצה לתרגל עץ הסתברויות',[TREE]],
 [OPEN,'הכי מאתגר זה הסתברות מותנית',[GIVEN]],
 [OPEN,'הסתברות מותנית הכי מאתגרת אותי',[GIVEN]],
 [OPEN,'מה שהכי מאתגר אותי זה עץ הסתברויות',[TREE]],
 [OPEN,'הסתברות מותנית ועץ הסתברויות מאתגרים אותי',[GIVEN,TREE]],
 [OPEN,'קשה לי הסתברות מותנית כאשר הנתונים הפוכים',[GIVEN]],
 [OPEN,'הסתברות מותנית קשה לי כשיש הרבה נתונים',[GIVEN]],
]));

test('a bare skill name selects only under a question about difficulty alone',()=>{
 check([
  [HARD,'הסתברות מותנית',[GIVEN]],[HARD,'בעיקר הסתברות מותנית',[GIVEN]],[HARD,'בעיקר בהסתברות מותנית',[GIVEN]],
  [HARD,'הסתברות מותנית. את השאר אני מבין',[GIVEN]],[HARD,'הסתברות מותנית, את השאר אני מבין',[GIVEN]],
  [HARD,'הסתברות מותנית. יש לי מבחן בעוד חודש',[GIVEN]],[HARD,'מרחב מדגם קל לי, אבל הסתברות מותנית',[GIVEN]],
  [HARD,'הסתברות מותנית כשהנתונים לא ברורים',[GIVEN]],[HARD,'הסתברות מותנית. אני לא מבין את זה',[GIVEN]],
  [HARD,'הסתברות מותנית, עץ הסתברויות, טבלה דו-ממדית, מאורעות זרים ואיחוד מאורעות זרים',[GIVEN,TREE,TABLE,DISJOINT]],
  [ALONE,'הסתברות מותנית',[]],[EXAM,'הסתברות מותנית',[]],[OPEN,'בעיקר הסתברות מותנית',[]],[OPEN,'הסתברות מותנית. את השאר אני מבין',[]],
 ]);
 for(const question of ['מה הכי קשה לך?','מה תרצו לתרגל?','מה חשוב לך לחזק?','במה אתה מתקשה?','באיזה שלב אתה נתקע?','מה הכי מאתגר אותך?','מה קשה לך ומה תרצה לתרגל?'])
  check([[question,'הסתברות מותנית',[GIVEN]]]);
 for(const question of [
  'מה אתה מבין היטב ומה קשה לך?','מה קשה לך וקל לך?','מה קל ומה קשה לך?','מה קשה לך ומה שלא קשה?',
  'מה את מבינה ומה קשה לך?','במה אתם מבינים ובמה אתם מתקשים?','מה ברור לך ומה קשה לך?','מה קשה לך וברור לך?',
  'מה הולך לך טוב ומה קשה לך?','מה אתה אוהב או שקשה לך?','מה אתה מצליח ומה קשה?','איפה אתה חזק ואיפה קשה לך?',
  'מה קשה לך או שקלה לך?','אילו נושאים קשים או קלים לך?','מה למדתם בשבוע האחרון ומה קשה לך?','מה נלמד עכשיו? מה קשה לך?','מה תרצה ללמוד בבקשה?',
 ])check([[question,'הסתברות מותנית',[]]]);
});

test('easy, negated, loose, general or foreign names select nothing',()=>check([
 'הסתברות מותנית לא קשה לי','הסתברות מותנית קלה לי','לא קשה לי הסתברות מותנית','הסתברות מותנית, זה דווקא קל',
 'הסתברות מותנית. זה דווקא קל','הסתברות מותנית. אני מבין את זה','הסתברות מותנית. ואת זה אני מבין','הסתברות מותנית אבל זה כבר ברור לי',
 'אני מבין עץ הסתברויות, הסתברות מותנית','הסתברות מותנית, ועץ הסתברויות קלים לי','הסתברות מותנית כשזה קל','לא הסתברות מותנית',
 'הסתברות מותנית הכי פחות מאתגרת','הסתברות מותנית לא מאתגרת אותי',
 'פעם למדנו משהו על הסתברות מותנית בכיתה','למדנו הרבה, הסתברות מותנית','קשה לי מכפלה סקלרית','הסתברות','הכול','',
].map(answer=>[HARD,answer,[]])));

test('the name of a branch with several skills names none of them',()=>{
 check([[HARD,'מעגל',[]]],'geo');
 check([[HARD,'סדרה הנדסית',[]],[HARD,'אינדוקציה מתמטית',[]],[HARD,'קשה לי עם סדרה הנדסית',[]],
  [HARD,'סכום סדרה הנדסית סופית',['seq.geom.sum']],[HARD,'סדרה חשבונית וסדרה כללית',['seq.arith.general']]],'seq');
});

test('an ambiguous exact name never falls through to another skill with a shorter name',()=>{
 const skill=(key,title)=>({key,title});
 const lines={key:'lines',title:'גאומטריה',branches:[
  {key:'a',title:'הישר',skills:[skill('a.slope','שיפוע'),skill('a.cut','נקודות חיתוך')]},
  {key:'b',title:'קטעים',skills:[skill('b.line','ישר'),skill('b.part','קטע')]},
 ]};
 // "הישר" is the title of a branch with two skills; without its article it would read as the skill "ישר".
 assert.deepEqual(answerSelectsSkills('הישר קשה לי',OPEN,lines),[]);
 assert.deepEqual(answerSelectsSkills('הישר',HARD,lines),[]);
 assert.deepEqual(answerSelectsSkills('ישר קשה לי',OPEN,lines),['b.line']);
 assert.deepEqual(answerSelectsSkills('הקטע קשה לי',OPEN,lines),['b.part'],'an article alone still reaches the skill');
});

test('the rehearsal answers select conditional probability and nothing else',()=>check([
 ['בשאלת הסתברות עם עץ, מה הכי מאתגר אותך כרגע: בניית העץ, הסתברות מותנית, או חישוב מהעץ?','בניית העץ קלה לי. הכי מאתגר זה הסתברות מותנית כשהנתונים מנוסחים הפוך',[GIVEN]],
 ['יש נושא מסוים בהסתברות שמופיע אצלך עכשיו בשיעורי הבית או במבחן הקרוב?','הסתברות מותנית ועצים, יש מבחן מתכונת לקראת בגרות 5 יחידות',[]],
 ['בשאלות בגרות ארוכות בהסתברות, באיזה שלב אתה בדרך כלל נתקע: להבין את הנתונים, לבחור דרך, או לסיים חישוב?','בדרך כלל להבין את הנתונים ולבחור דרך; את החישוב אני מסיים בלי בעיה',[]],
]));
