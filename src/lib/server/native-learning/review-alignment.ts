import {nativeAuthoringContext} from './preparation-brief.ts';
import {curriculumForLevel,isEarlierFoundation,templateById,templatesForSubject,type PlanTemplate} from '../plans/templates.ts';
import { SUBJECT } from '../../subjects.ts';
import type { PreparationBrief } from './preparation-brief.ts';
import type { VisualLesson } from '../../learning/deck/model.ts';

// Values sent to the reviewer come from this vocabulary or the shipped curriculum.
// Match locally on whole words, retaining the order of instructional cues and concepts.
const concepts: Record<string, string> = {
  'normal distribution': 'normal distribution|התפלגות נורמלית|עקומת פעמון',
  'standard deviation': 'standard deviation|סטיית תקן',
  mean: 'average|mean|ממוצע', percentages: 'percent|percentages|אחוז|אחוזים',
  area: 'area|שטח|שטחים', probability: 'probability|הסתברות',
  graphs: 'graph|graphs|גרף|גרפים', fractions: 'fraction|fractions|שבר|שברים',
  decimals: 'decimal|decimals|עשרוניים', equations: 'equation|equations|משוואה|משוואות',
  'linear equations': 'linear equations|משוואות לינאריות|משוואות ליניאריות',
  geometry: 'geometry|גאומטריה|גיאומטריה', triangles: 'triangle|triangles|משולש|משולשים',
  addition: 'addition|חיבור', subtraction: 'subtraction|חיסור', multiplication: 'multiplication|כפל',
  division: 'division|חילוק', functions: 'function|functions|פונקציה|פונקציות',
};
const cues: Record<string, string> = {
  knows: 'know|knows|understands|can|מבין|מבינה|יודע|יודעת|שולט|שולטת',
  struggles: 'struggles|difficulty|מתקשה|מתקשים|קושי',
  unknown: 'unknown|unassessed|not assessed|not yet assessed|לא נבדק|טרם נבדק|לא ידוע',
  beginner: 'beginner|from scratch|no prior knowledge|ללא ידע קודם|מההתחלה',
  reverse: 'reverse|backwards|הפוך|הפוכה', forward: 'forward|ישיר|ישירה',
  independent: 'independently|עצמאית|בעצמו|בעצמה', guided: 'with help|with support|בעזרה|בהכוונה',
  negation: "without|not|cannot|doesn t|can t|no|לא|בלי|ללא", before: 'before|לפני', after: 'after|אחרי',
  only: 'only|רק', read: 'read|reads|קורא|קוראת|קריאת', solve: 'solve|לפתור|פתרון',
  compare: 'compare|להשוות|השוואה', explain: 'explain|להסביר|הסבר',
};

type Term = { label: string; concept: boolean };
const words = (text: string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const vocabulary = new Map<string, Term>();
function register(label: string, phrases: string, concept: boolean) {
  for (const phrase of phrases.split('|')) {
    const key = words(phrase).join(' ');
    if (key && !vocabulary.has(key)) vocabulary.set(key, { label, concept });
  }
}
for (const [label, phrases] of Object.entries(cues)) register(label, phrases, false);
for (const [label, phrases] of Object.entries(concepts)) register(label, phrases, true);
for (const template of templatesForSubject(SUBJECT)) {
  for (const topic of template.topics) {
    register(topic.title, topic.title, true);
    for (const branch of topic.branches) {
      register(branch.title, branch.title, true);
      for (const skill of branch.skills) register(skill.title, skill.title + '|' + (skill.gloss ?? ''), true);
    }
  }
}
const maxWords = Math.max(...Array.from(vocabulary.keys(), key => key.split(' ').length));

// `frozen` keeps the reading that pre-upgrade receipts were sealed with: it takes two ה off "ההסתברות".
// Only sealedAlignmentV1 puts this reading in a receipt. tutorAlignment, which newer receipts use, never calls it.
function terms(text: string, frozen = false): Term[] {
  const tokens = words(text), result: Term[] = [];
  for (let i = 0; i < tokens.length; i++) {
    for (let n = Math.min(maxWords, tokens.length - i); n > 0; n--) {
      const phrase = tokens.slice(i, i + n).join(' ');
      // Hebrew articles, prepositions and conjunctions attach to the first word.
      const term = vocabulary.get(phrase)
        ?? vocabulary.get(phrase.replace(/^ו(?=[א-ת])/, ''))
        ?? vocabulary.get(phrase.replace(/^ו?[בהלמכ]?ה?(?=[א-ת])/, ''))
        // A word that itself starts with ה keeps it: "ההסתברות", "בהסתברות".
        ?? (frozen ? undefined : vocabulary.get(phrase.replace(/^ו?[בהלמכ](?=ה)/, '')));
      if (term) {
        result.push(term);
        i += n - 1;
        break;
      }
    }
  }
  return result;
}

// Frozen projection used exclusively to authenticate pre-upgrade sealed receipts.
export function sealedAlignmentV1(brief: PreparationBrief | undefined) {
  const confirmed = brief?.readiness === 'tutor-reported';
  const goal = terms(confirmed ? brief.request ?? '' : '', true);
  const prior = terms(confirmed ? brief.priorKnowledge ?? '' : '', true);
  return {
    goal: goal.map(t => t.label),
    priorKnowledge: prior.map(t => t.label),
    goalConcepts: goal.filter(t => t.concept).map(t => t.label),
    priorInterpretable: prior.some(t => t.concept || t.label === 'unknown' || t.label === 'beginner'),
  };
}

// The live parser consumes complete clauses. A recognized word inside a private or
// unsupported sentence is never evidence. Preserve operators and numbers in catalog
// titles: dropping punctuation here would make different math expressions equivalent.
function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/gu, '')
    .trim().replace(/\s+/gu, ' ');
}

const titles = new Map<string, string | null>();
function addTitle(alias: string, label: string) {
  const key = normalize(alias);
  if (!key) return;
  if (!titles.has(key)) titles.set(key, label);
  else if (titles.get(key) !== label) titles.set(key, null);
}
for (const [label, aliases] of Object.entries(concepts)) {
  for (const alias of aliases.split('|')) addTitle(alias, label);
}
for (const template of templatesForSubject(SUBJECT)) {
  for (const topic of template.topics) {
    for (const row of [topic, ...topic.branches, ...topic.branches.flatMap(branch => branch.skills)]) {
      const label = template.id==='math-7' && (row.key==='alg.eq'||row.key==='alg.eq.linear')
        ? 'linear equations' : titles.get(normalize(row.title)) ?? row.title;
      addTitle(row.title, label);
      if ('gloss' in row && typeof row.gloss === 'string') addTitle(row.gloss, label);
    }
  }
}
// Catalog gloss clauses supply whole-phrase aliases for stable skills, never substring guesses.
const conceptAliases=new Map<string,string>();
for(const [label,aliases] of Object.entries(concepts))for(const alias of aliases.split('|'))conceptAliases.set(normalize(alias),label);
const skillConcepts=new Map<string,Set<string>>();
for(const template of templatesForSubject(SUBJECT))for(const topic of template.topics)for(const branch of topic.branches)for(const skill of branch.skills){
 const aliases=[skill.title,skill.gloss??''].flatMap(value=>value.split(/[;,|]/u)).map(normalize);
 skillConcepts.set(`${template.id}:${skill.key}`,new Set(aliases.flatMap(alias=>conceptAliases.has(alias)?[conceptAliases.get(alias)!]:[])));
}

// Live whole-clause aliases must never enter the frozen v1 vocabulary above.
for (const alias of ['משוואות קוויות', 'משוואה קווית', 'משוואות קוויות עם נעלם אחד',
  'משוואה קווית עם נעלם אחד', 'משוואה ממעלה ראשונה', 'משוואות ממעלה ראשונה',
  'linear equation', 'linear equations in one variable', 'first-degree equations']) addTitle(alias, 'linear equations');
for (const alias of ['משוואה עם נעלם אחד', 'משוואות עם נעלם אחד', 'equations in one variable']) addTitle(alias, 'equations');
skillConcepts.get('math-7:alg.eq.linear')?.add('linear equations');

/** The existing attachment contract allows explicit earlier foundations, never other tracks. */
export function goalTargetMappings(mappings: ReturnType<typeof curriculumForLevel>) {
  if (mappings.length !== 1) return mappings;
  const target = templateById(mappings[0].templateId);
  if (!target) return mappings;
  const foundations = templatesForSubject(SUBJECT).filter(t=>isEarlierFoundation(t,target)).flatMap(t=>
    [...new Set(t.curriculum?.placements.map(p=>p.grade)??[])].flatMap(level=>curriculumForLevel({level}).filter(m=>m.templateId===t.id)));
  const unique = new Map(mappings.map(m=>[m.templateId,m]));
  for (const mapping of foundations) {
    const prior=unique.get(mapping.templateId);
    unique.set(mapping.templateId,prior?{...prior,skills:[...new Map([...prior.skills,...mapping.skills].map(s=>[s.ref,s])).values()]}:mapping);
  }
  return [...unique.values()];
}

function title(text: string) {
  // Try an exact title first. Remove only a definite article, never a negator.
  const key = titles.has(text) ? text : text.replace(/^(?:the |a |ה(?=[א-ת]))/u, '');
  return titles.get(key);
}

type Clause = { action: string; concept: string; qualifier?: string };
type Field = {status:'verified'; clauses:Clause[]} | {status:'unsupported'|'ambiguous'};
type Predicate = readonly [RegExp, string];
const goalPredicates: Predicate[] = [
  [/^(?:להבין|להכיר|ללמוד|understand|learn) /u, 'understand'],
  [/^(?:לתרגל|תרגול|practice) /u, 'practice'],
  [/^(?:לפתור|solve) /u, 'solve'], [/^(?:להשוות|compare) /u, 'compare'],
  [/^(?:להסביר|explain) /u, 'explain'], [/^(?:לקרוא|read) /u, 'read'],
];
const priorPredicates: Predicate[] = [
  [/^(?:לא|אינו|אינה|אינם|אינן|איננו|איננה) (?:מבין|מבינה|מבינים|מבינות|יודע|יודעת|יודעים|יודעות|שולט|שולטת) /u, 'not-understood'],
  [/^(?:does not|doesn't|doesn’t) (?:know|understand) /u, 'not-understood'],
  [/^(?:מבין|מבינה|מבינים|מבינות|יודע|יודעת|יודעים|יודעות|שולט|שולטת|שולטים|שולטות|knows|understands) /u, 'knows'],
  [/^(?:מתקשה|מתקשים|מתקשות|struggles with) /u, 'needs-support'],
  [/^(?:מכיר|מכירה|מכירים|מכירות) /u, 'familiar-with'],
  [/^(?:קורא|קוראת|reads) /u, 'can-read'],
];
function parseField(raw: unknown, prior: boolean): Field {
  if (typeof raw !== 'string' || raw.length > 1500) return {status:'unsupported'};
  const text = normalize(raw).replace(/[.]$/u, '').trim();
  if (prior && /^(?:לא ידוע|לא נבדק|טרם נבדק(?: באופן עצמאי)?|unknown|unassessed|ללא ידע קודם|no prior knowledge)$/u.test(text)) {
    return {status:'verified', clauses:[{action:/ללא|^no prior/u.test(text)?'beginner':'unassessed',concept:'readiness'}]};
  }
  const predicates = prior ? priorPredicates : goalPredicates;
  const clauses: Clause[] = [];
  function parse(part: string, inherited?: string): Field['status'] {
    const predicate = predicates.find(([pattern]) => pattern.test(part));
    const action = predicate?.[1] ?? inherited ?? (prior ? 'mentioned' : 'teach');
    let object = predicate ? part.replace(predicate[0], '') : part;
    object = object.replace(/^את /u, '');
    if (title(object)===undefined && predicate && /^(?:needs-support|knows|not-understood)$/u.test(action)) object = object.replace(/^ב(?=[א-ת])/u, '');
    let qualifier: string | undefined;
    if (prior && / (?:בסיסי|בסיסית|בסיסיים|בסיסיות)$/u.test(object)) {
      object=object.replace(/ (?:בסיסי|בסיסית|בסיסיים|בסיסיות)$/u,'');
      qualifier='basic';
    }
    if (!prior && object.endsWith(' בלי לשנן')) { object = object.slice(0,-' בלי לשנן'.length); qualifier='without-rote-memorization'; }
    if (!prior && /^(?:שטח|שטחים) בעקומה$/u.test(object)) {
      if (qualifier) return 'ambiguous';
      object='שטח'; qualifier='on-curve';
    }
    const concept = title(object);
    if (concept === null) return 'ambiguous';
    if (concept) {
      if (action==='mentioned') return 'ambiguous';
      clauses.push({action,concept,...(qualifier ? {qualifier} : {})});
      return 'verified';
    }
    // Keep whole catalog names (including conjunctions) intact. Otherwise require
    // complete clauses on both sides. A contrast or comma starts a new predicate.
    const split = /(?:,\s*|\s+)(and|but|אבל|אך)\s+|(?:,\s*|\s+)(ו)(?=[א-ת])|,\s*/u.exec(part);
    if (!split) return 'unsupported';
    const left = parse(part.slice(0,split.index).trimEnd(), inherited);
    if (left !== 'verified') return left;
    const right = part.slice(split.index + split[0].length);
    const carry = (split[1]==='and' || split[2]==='ו') ? clauses.at(-1)?.action : undefined;
    // Negation over a coordination is ambiguous ("does not know A and B").
    if (carry==='not-understood' && !predicates.some(([p])=>p.test(right))) return 'ambiguous';
    return parse(right, carry);
  }
  const status = parse(text);
  if (status !== 'verified') return {status};
  if (clauses.length>1 && clauses.some(c=>c.qualifier)) return {status:'ambiguous'};
  if (prior && clauses.some(c=>clauses.some(other=>other.concept===c.concept && other.action!==c.action))) return {status:'ambiguous'};
  return {status,clauses};
}

/** Shared bounded goal interpretation; unsupported clauses stay unsupported. */
export function parseGoal(raw: unknown) { return parseField(raw,false); }

/** Explicit stable identities or whole affirmative clauses; keyword presence never establishes a target. */
export function goalSelectsSkill(raw: unknown, skill: {ref:string;key:string;title:string}) {
 if(raw===skill.ref||raw===skill.key)return true;
 const goal=parseGoal(raw);
 return goal.status==='verified'&&goal.clauses.some(c=>c.concept===skill.title||skillConcepts.get(skill.ref)?.has(c.concept)||c.concept==='normal distribution'&&skill.key==='stats.normal.curve');
}

/** The catalog topics a whole verified goal names, as opposed to one of their skills. */
export function goalTopics(raw: unknown, templateId: string) {
 const goal=parseGoal(raw);
 return goal.status!=='verified'?[]:(templateById(templateId)?.topics??[]).filter(topic=>goal.clauses.some(c=>c.concept===title(normalize(topic.title))));
}

// --- Reading an open questionnaire answer (answerSelectsSkills) ---
// Design rule: reject unless a whole affirmative difficulty or practice clause ("X קשה לי"), or a bare skill name
// given to a question that asks only about difficulty or practice, names skills of the named topic. When unsure,
// select nothing: a missed skill leaves the lesson without a target, a wrong one teaches the wrong thing.
// A new phrasing needs a row in tests/unit/answer-selects-skills.test.mjs, accepted or rejected.
// Answers are at most 500 characters (answerQuestionnaire in booking-questionnaire.ts).

// Whole-clause frames that say a skill is hard or wanted. Anything left around the skill name rejects the clause.
const verb='(?:אני |אנחנו )?(?:עדיין |הכי |מאוד |ממש |בעיקר )?',much='(?: בעיקר| הכי| מאוד| במיוחד| ביותר)?';
const hard='(?:קש(?:ה|ים|ות)|מאתגר(?:ת|ים|ות)?)(?: ביותר)?(?: לי| אותי)?(?: ביותר)?';
const needFrames=[
 `^${verb}(?:מתקשה|מתקשים|מתקשות|מסתבך|מסתבכת|מסתבכים|נתקע|נתקעת|נתקעים)${much} (?:עם )?(.+)$`,
 `^${verb}לא (?:מבין|מבינה|מבינים|מצליח|מצליחה|מצליחים)${much} (?:את )?(.+)$`,
 `^${verb}(?:רוצה|רוצים|צריך|צריכה|צריכים) (?:לתרגל|להתמקד|לחזק|להבין)${much} (?:את )?(.+)$`,
 `^${verb}(?:קש(?:ה|ים|ות) לי|מאתגר(?:ת|ים|ות)? אותי)${much} (?:עם |את )?(.+)$`,
 `^(?:החלק |הנושא |מה )?ש?(?:ה|הכי )${hard} (?:הוא |היא |זה )?(.+)$`,
 `^(.+?)(?: זה| הוא| היא)?(?: החלק| הנושא| מה)? ש?(?:הכי |מאוד |ממש |ה)?${hard}$`,
].map(source=>new RegExp(source,'u'));
// When the difficulty shows up ("כשהנתונים הפוכים") does not change which skill is hard.
const circumstance=/(?: בעיקר| במיוחד| רק)? (?:כאשר|כש[א-ת]+)(?= |$).*$/u;

// Whole Hebrew words with their attached prefixes. "לחזק" (to strengthen) is a need, not "חזק" (strong).
const hebrewWord=(words:string)=>new RegExp(`(?<![א-ת])(?![וש]*(?:לחזק|מלא)(?![א-ת]))[ושהבלמכ]{0,3}(?:${words})(?![א-ת])`,'u');
const strength='(?:קל|ברור|טוב|מצליח|נוח|בטוח)(?:ה|ים|ות)?|(?:אוהב|יודע|שולט|מסתדר)(?:ת|ים|ות)?|מבין|מבינ(?:ה|ים|ות)|מובן|מובנ(?:ת|ים|ות)|היטב|חזקים|חזק|(?<=את )חזקה';
// A bare skill name means what its question asked, so that question must ask only about difficulty or practice.
const asksNeed=/(?<!ב)קש(?:ה|ים|ות)|מאתגר|מתקש|נתקע|לתרגל|להתמקד|לחזק/u;
const asksOther=[hebrewWord(`לא|פחות|לבד|כבר|${strength}`),/הצלח/u];
const asking='[בלמ]?(?:מה|איזה|איזו|אילו|איפה|היכן|מתי|איך|כיצד|כמה|מי)|האם|יש';
const questionParts=new RegExp(`(?<=[?.!;,:])\\s+(?=(?:${asking})\\s)|(?<=[?!])\\s+|\\s+(?=ו(?:${asking})\\s)`,'u');
const isQuestion=new RegExp(`(?<![א-ת])ו?(?:${asking})(?![א-ת])|[?]`,'u');
function asksOnlyNeed(question:string){
 // Wording nobody listed ("ומה למדתם") still needs its own difficulty word.
 return asksNeed.test(question)&&!asksOther.some(other=>other.test(question))&&
  question.trim().split(questionParts).every(part=>!isQuestion.test(part)||asksNeed.test(part));
}

// What an answer says about a skill it finds easy, and whom the remark is about.
const notYet='(?<![א-ת])[ושהבלמכ]{0,3}לא (?:כל כך |ממש |תמיד |לגמרי )?';
const negatedStrength=new RegExp(`${notYet}(?:${strength})(?![א-ת])`,'gu');
const easyRemark=[hebrewWord(`${strength}|פשוט(?:ה|ים|ות)?|בקלות|הבנתי|הצלחתי|הסתדרתי`),/(?<![א-ת])(?:בלי|אין)(?: לי)? (?:בעיה|קושי)/u,new RegExp(`${notYet}(?:קש(?:ה|ים|ות)|מאתגר|מתקש|נתקע|מסתבך)`,'u')];
const isEasy=(clause:string)=>{const text=clause.replace(negatedStrength,' ');return easyRemark.some(remark=>remark.test(text));};
const aboutTheRest=/(?<![א-ת])ו?[בהל]?(?:שאר|יתר)(?![א-ת])/u;
const pointsBack=/^ו?(?:ש?זה|זו|זאת|היא|הוא|הם|הן)(?![א-ת])|(?<![א-ת])ו?(?:(?:את|על|עם) זה|אותה|אותו|אותם|אותן|הזה|הזו|הזאת|האלה|בזה|בה|בו|בהם)(?![א-ת])/u;
const noSubject=new RegExp(`^(?:(?:${strength}|פשוט(?:ה|ים|ות)?|בקלות|הבנתי|הצלחתי|הסתדרתי|לא|בלי|אין|בעיה|קושי|קש(?:ה|ים|ות)|מה|ש?אני|ש?אנחנו|לי|לנו|דווקא|די|ממש|מאוד|כל כך|גם|כבר|עכשיו|הכול|הכל|דברים|נושאים|הנושאים|ש(?:${strength}))(?: |:|$))+$`,'u');

/** Skills of one named topic that an open answer points at, in answer order. Keyword presence never counts. */
export function answerSelectsSkills(answer: string, question: string, topic: PlanTemplate['topics'][number]): string[] {
 // The topic itself and a branch with several skills name no single skill, also when a skill title starts with them.
 const names=new Map<string,string|null>([topic,...topic.branches.filter(b=>b.skills.length>1)].map(row=>[normalize(row.title),null]));
 for(const branch of topic.branches)for(const skill of branch.skills){
  const parts=[skill.title,skill.gloss??''].flatMap(value=>[value,...value.split(/[;|]/u)]);
  // Drop trailing notation or a note in brackets, and the detail after a colon. A one-skill branch names its skill.
  const own=[...parts,...parts.map(p=>p.trim().replace(/\s*(?:\([^()]*\)|[A-Za-z][^א-ת]*)$/u,'')),...parts.map(p=>p.split(':')[0]),...(branch.skills.length===1?[branch.title]:[])];
  for(const name of new Set(own.map(normalize)))if(name)names.set(name,names.has(name)?null:skill.key);
 }
 // The first known spelling decides. An ambiguous one (null) names no skill and never falls through to a shorter name.
 const one=(text:string)=>{
  const known=[text,text.replace(/^ב-?/u,''),text.replace(/^ה/u,'')].find(name=>names.has(name));
  return known===undefined?null:names.get(known)??null;
 };
 // Every part of a coordination must be a name. Take the longest name first and never backtrack.
 const named=(text:string):string[]|null=>{
  const whole=one(text);if(whole)return [whole];
  for(const split of [...text.matchAll(/ ו-?(?=[א-ת])/gu)].reverse()){
   const left=one(text.slice(0,split.index));if(!left)continue;
   const right=named(text.slice(split.index+split[0].length));
   return right&&[left,...right];
  }
  return null;
 };
 const framed=(clause:string)=>{
  for(const text of new Set([clause,clause.replace(circumstance,'')]))for(const frame of needFrames){
   const object=frame.exec(text)?.[1],keys=object&&named(object);if(keys)return keys;
  }
  return null;
 };
 const bare=(clause:string)=>{
  const name=clause.replace(/^(?:בעיקר|במיוחד) /u,'');
  return named(name)??(isEasy(clause)?null:named(name.replace(circumstance,'')));
 };
 const sentences=answer.split(/[.!;\n]|\s(?:אבל|אך)\s/u).map(sentence=>sentence.split(',').map(normalize).filter(Boolean)
  .map(clause=>{const need=framed(clause),name=need?null:bare(clause);return{need,name,rest:aboutTheRest.test(clause),easy:!need&&!name&&isEasy(clause),clause};}));
 // "זה דווקא קל" speaks of the skill just named; "את השאר אני מבין" and "העץ קל לי" do not.
 const takenBack=sentences.flat().some(c=>c.easy&&!c.rest&&(pointsBack.test(c.clause)||noSubject.test(c.clause)));
 const bareCounts=asksOnlyNeed(question)&&!takenBack;
 return [...new Set(sentences.flatMap(clauses=>{
  // Commas join one list, so an easy remark or an unread clause before a name may govern that name too.
  let open=bareCounts&&!clauses.some(c=>c.easy&&!c.rest);
  return clauses.flatMap(c=>{
   if(c.need)return c.need;
   if(!c.name)open&&=c.rest;
   return open&&c.name||[];
  });
 }))];
}


export function tutorAlignment(brief: PreparationBrief | undefined) {
  const teaching=nativeAuthoringContext(brief);
  if(teaching?.mode==='diagnostic-scaffolded'){
    // Whole-clause parsing retains polarity; keyword matches cannot rescue rejected prose.
    const goal=parseGoal(teaching.request);
    return {goal,priorKnowledge:parseField('unknown',true),mode:teaching.mode,goalSource:teaching.requestSource};
  }
  const confirmed = brief?.readiness === 'tutor-reported';
  return {goal:parseField(confirmed && brief.request,false), priorKnowledge:parseField(confirmed && brief.priorKnowledge,true)};
}

// Resolve only stated targets against the selected public curriculum.
export function curriculumGoalKeys(brief: PreparationBrief, template: PlanTemplate): string[] {
  const goal = tutorAlignment(brief).goal;
  const targetKeys = new Set(brief.targetSkillKeys ?? []);
  const goalConcepts = goal.status === 'verified' ? goal.clauses.map(clause => clause.concept) : [];
  const aliases = goalConcepts.flatMap(concept => concepts[concept]?.split('|') ?? []);
  const focus = normalize(brief.planGoal?.focus ?? '');
  const requested = normalize(brief.request ?? brief.topic ?? '');
  const matched = new Set<string>();
  const applies = (row: { key: string; title: string }) => {
    const key = normalize(row.key);
    const label = normalize(row.title);
    return targetKeys.has(row.key) || targetKeys.has(`${template.id}:${row.key}`) ||
      [key, `${template.id}:${key}`, label].some(value => value === focus || value === requested) ||
      goalConcepts.some(concept => title(label) === concept) ||
      // A catalog title can append detail to a named topic, e.g. normal distribution and z-scores.
      aliases.some(alias => label.startsWith(alias + ' ו') || label.startsWith(alias + ':'));
  };
  for (const topic of template.topics) {
    if (applies(topic)) matched.add(topic.key);
    for (const branch of topic.branches) {
      if (applies(branch)) {
        matched.add(topic.key);
        matched.add(branch.key);
      }
      for (const skill of branch.skills) if (applies(skill)) {
        matched.add(topic.key);
        matched.add(branch.key);
        matched.add(skill.key);
      }
    }
  }
  return [...matched];
}

// Require an explained method or a worked calculation. A label, question,
// expected answer or list of concepts does not demonstrate how to use a skill.
function demonstratedConcepts(text: string): Set<string> {
  const shown = new Set<string>();
  for (const passage of text.split(/[!?\n]/u)) {
    const method = /(?:כדי (?:לחשב|למצוא)|to (?:calculate|find))\s+(.+?),?\s+((?:מחברים|מחלקים|מכפילים|מחסרים|סוכמים|סופרים|מסדרים|add|divide|multiply|subtract|sum|count|sort)\s+.+)/iu.exec(passage);
    if (method && terms(method[1]).some(term => term.concept && term.label === 'mean')) {
      // Summing alone is only the numerator.
      const steps = method[2];
      const hebrew = /^,?\s*(?:מחברים|סוכמים) את (?:כל )?(?:הערכים|המספרים|התצפיות|הנתונים) ומחלקים (?:את (?:הסכום|התוצאה) )?ב(?:מספרם|מספר (?:הערכים|המספרים|התצפיות|הנתונים))(?:[\s.,;:]|$)/u;
      const english = /^,?\s*(?:add|sum) (?:up )?(?:all )?(?:the )?(?:values|numbers|observations) and divide (?:the (?:sum|result) |it )?by (?:their (?:number|count)|the (?:number|count) of (?:values|numbers|observations))\b/iu;
      if (hebrew.test(steps) || english.test(steps)) shown.add('mean');
    }

  }
  return shown;
}

// Verify the common-denominator step and the sum before accepting this example
// as scaffolding for addition. It supplies no evidence for other operations.
function showsFractionAddition(text: string): boolean {
  const plain = text.replace(/\\(?:d?frac)\{(\d+)\}\{(\d+)\}/gu,'$1/$2').replace(/[^\S\n]+/gu,'');
  const fraction = String.raw`(\d{1,5})/(\d{1,5})`;
  const addition = fraction + String.raw`\+` + fraction;
  const equation = new RegExp(String.raw`(?<![\d/.-])` + [addition,addition,fraction].join('=') + String.raw`(?![\d/])`, 'u');
  for (const line of plain.split(/[\n;]/u)) {
    const example = equation.exec(line);
    if (!example) continue;
    const [a,b,c,d,x,m,y,n,sum,total] = example.slice(1).map(Number);
    if (b > 0 && d > 0 && b !== d && m > 0 && m === n && total > 0 &&
        a*m === x*b && c*m === y*d && (x+y)*total === sum*m) return true;
  }
  return false;
}

function requestsWork(text: string): boolean {
  const prompt = normalize(text);
  // A student-facing prompt can put a subject or an arbitrary phrase before
  // the action. Match the action word itself, including after punctuation.
  const infinitiveDirection = /(?<![\p{L}\p{N}])(?:לחשב|למצוא|לפתור|לקבוע|להשוות|להשלים|להסביר|להראות|לכתוב|להעריך)(?![\p{L}\p{N}])/u;
  return infinitiveDirection.test(prompt) ||
    /[?？]|(?:^|\s)(?:חשבו|מצאו|פתרו|קבעו|השוו|השלימו|הסבירו|הראו|כתבו|העריכו|calculate|find|solve|determine|compare|compute|explain)\s|בעצמ(?:ך|כם|כן)|באופן עצמאי|(?:ללא|בלי) (?:הסבר|עזרה)|independently|on your own|without (?:explanation|help)/iu.test(prompt);
}

// Accept a complete, arithmetically correct sum of percentages in either order.
function showsPercentageAddition(text: string): boolean {
  const plain = text.replaceAll('\\%', '%').trim().replace(/[.]$/u, '');
  const amount = String.raw`(\d+(?:\.\d+)?)\s*%`;
  for (const reversed of [false, true]) {
    const sum = amount + String.raw`\s*\+\s*` + amount;
    const sides = reversed ? [amount, sum] : [sum, amount];
    const match = new RegExp('^' + sides.join(String.raw`\s*=\s*`) + '$', 'u').exec(plain);
    if (match) {
      const [a,b,c] = match.slice(1).map(Number);
      return Math.abs(reversed ? a-b-c : a+b-c) < 1e-9;
    }
  }
  return false;
}

function goalEvidence(text: string): string[] {
  const evidence = new Set<string>();
  for (const sentence of text.split(/(?<=[.!?])\s+|\n/u)) {
    const demonstrated = demonstratedConcepts(sentence);
    for (const label of demonstrated) evidence.add(label);
    if (showsFractionAddition(sentence)) evidence.add('fractions');
    if (showsPercentageAddition(sentence)) evidence.add('percentages');
    // Identify the object of a learner direction or an explained relationship.
    // A concept elsewhere in the same block can be a label or a scope note.
    const activity = /(?:^|\s)(?:calculate|find|compare|solve|add|explain|מהו|מהי|חשבו|מצאו|פתרו|השוו|חברו)\s+(.+?)(?:[.!?;]|$)/iu.exec(sentence);
    // "מה ההסתברות …" asks for the word right after it. "מה" alone is too common to read further.
    const asked = /(?:^|\s)ו?מה\s+(ה\p{L}+)/iu.exec(sentence);
    const relation = /(?:^|\s)([\p{L} ]{1,80}?)\s+(?:מייצג(?:ת)?|represents)\s+.+/iu.exec(sentence);
    for (const object of [activity, asked]) if (object) for (const term of terms(object[1])) if (term.concept && !['equations','linear equations','normal distribution'].includes(term.label)) evidence.add(term.label);
    if (relation) {
      const subject = terms(relation[1].replace(/(?:^|\s)שה(?=[א-ת])/gu, ' ה')).at(-1);
      if (subject?.concept && !['equations','linear equations','normal distribution'].includes(subject.label)) evidence.add(subject.label);
    }
  }
  return [...evidence];
}

function plainMathText(text:string):string {
  for(const delimiter of ['\\(', '\\)', '\\[', '\\]'])text=text.replaceAll(delimiter,'');
  return text.replaceAll('\\%','%');
}

// Deliberately bounded first-degree arithmetic: no powers, other variables, functions or prose.
// More complex algebra still requires independent review; this is evidence of scope, not correctness.
function firstDegreeEquation(raw: string): boolean {
  const text = plainMathText(raw).replace(/\s/gu, '');
  const number = String.raw`(?:\d+(?:\.\d+)?)`;
  const term = `(?:${number}\\*?x|x|${number})`;
  const side = `[+-]?${term}(?:[+-]${term})*`;
  if (!new RegExp(`^${side}=${side}$`, 'u').test(text) || !text.includes('x')) return false;
  const coefficient = (value: string) => [...value.matchAll(/([+-]?)(?:(\d+(?:\.\d+)?)\*?)?x/gu)]
    .reduce((sum,m)=>sum+(m[1]==='-'?-1:1)*Number(m[2]??1),0);
  const [left,right]=text.split('=');
  return coefficient(left)!==coefficient(right);
}
function linearTask(prompt: string): boolean {
  const text=normalize(prompt).replace(/(?:\. לאחר מכן בדקו בהצבה\.?| ובדקו בהצבה\.?)$/u,'');
  const direction = /^(?:פתרו|לפתור|solve)(?: את(?: המשוואה)?| the equation)?\s*[:：]?\s+(.+?)[.!?]?$/iu.exec(text);
  return !!direction && firstDegreeEquation(direction[1]);
}
// A bare solve direction whose equation is the task's givens, the place the authoring rules put it.
function linearGivensTask(task: {prompt: string; givens?: string}): boolean {
  const text=normalize(task.prompt).replace(/(?:\. לאחר מכן בדקו בהצבה\.?| ובדקו בהצבה\.?)$/u,'');
  return /^(?:פתרו|לפתור|solve)(?: את(?: המשוואה)?| the equation)?[.!?]?$/iu.test(text) && firstDegreeEquation(task.givens ?? '');
}
function hasLinearWork(bundle: VisualLesson): boolean {
  if ([...bundle.tasks,...bundle.homework,...bundle.games.flatMap(g=>g.rounds)].some(t=>linearTask(t.prompt)||linearGivensTask(t))) return true;
  return bundle.slides.some(slide=>linearTask(slide.prompt) ||
    /^(?:מחלקים|מחסרים|מכפילים|מוסיפים) (?:את )?שני האגפים ב(?:[0-9]+|אחת|שתיים|שניים|שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר)[.]?$/u.test(normalize(slide.presenterNotes.explanation)) &&
    slide.blocks.some(block=>firstDegreeEquation(block.text)));
}

// A region question binds learner work to the existing normal stimulus. Labels and
// decorative models do not establish scope; schema + independent review check the math.
function hasNormalRegionWork(bundle: VisualLesson): boolean {
  return [...bundle.tasks,...bundle.homework,...bundle.games.flatMap(g=>g.rounds)].some(task=>{
    if (!task.model || !['population','curve','spread','bands','cumulative','axis','position'].includes(task.model.mode) || task.check?.kind!=='region') return false;
    const prompt=normalize(task.prompt);
    if (/[;\n]/u.test(task.prompt) || /(?<![\p{L}\p{N}])(?:לא|בלי|ללא|אל|התעלמו|התעלם|התעלמי|not|no|without|ignore|disregard)(?![\p{L}\p{N}])/iu.test(prompt)) return false;
    // Match the complete instruction, not a region prefix plus an unrelated
    // percentage later in the sentence. The task's model supplies the stimulus.
    const text=plainMathText(prompt).replace(/\s+/gu,' ').trim();
    const number=String.raw`-?\d+(?:\.\d+)?`,percent=String.raw`\d+(?:\.\d+)?\s*%`;
    const hebrew=String.raw`(?:בנו|סמנו|הצלילו|מצאו|בחרו|תארו|הסבירו)\s+(?:(?:בעקומה|בגרף)\s+)?(?:את\s+)?ה?(?:אזור|תחום|שטח)(?:\s+המרכזי)?\s+`;
    const english=String.raw`(?:construct|mark|shade|find|select|describe|explain)\s+(?:the\s+)?(?:central\s+)?(?:region|interval|area)\s+`;
    return [
      hebrew+String.raw`(?:שמכיל|המכיל|של)\s+`+percent+String.raw`(?:\s+(?:מן\s+הקבוצה|מהקבוצה|מן\s+האוכלוסייה|מהאוכלוסייה))?`,
      hebrew+String.raw`בין\s+z\s*=\s*`+number+String.raw`\s+ל[-־]?\s*z\s*=\s*`+number,
      english+String.raw`(?:containing|covering|of)\s+`+percent+String.raw`(?:\s+of\s+(?:the\s+)?(?:population|group))?`,
      english+String.raw`between\s+z\s*=\s*`+number+String.raw`\s+and\s+z\s*=\s*`+number,
    ].some(pattern=>new RegExp('^'+pattern+'[.!?]?$','iu').test(text));
  });
}

export function hasAlignmentEvidence(alignment: ReturnType<typeof tutorAlignment>, bundle: VisualLesson) {
  if (alignment.goal.status!=='verified' || alignment.priorKnowledge.status!=='verified') return false;
  const instruction = [
    ...bundle.slides.flatMap(s => [s.prompt, s.presenterNotes.explanation, ...s.blocks.map(b => b.text)]),
    ...bundle.tasks.map(t => t.prompt), ...bundle.homework.map(t => t.prompt),
    ...bundle.games.flatMap(game => game.rounds.map(round => round.prompt)),
  ];
  const evidence = new Set(instruction.flatMap(goalEvidence));
  if (hasLinearWork(bundle)) { evidence.add('linear equations'); evidence.add('equations'); }
  if (hasNormalRegionWork(bundle)) evidence.add('normal distribution');
  if (!alignment.goal.clauses.every(clause => evidence.has(clause.concept))) return false;

  // A missing prerequisite needs instruction before independent use. Slide order
  // is teaching order; titles and agenda entries alone do not introduce a skill.
  const needsInstruction = new Set(alignment.priorKnowledge.clauses
    .filter(c => c.action === 'not-understood' || c.action === 'needs-support')
    .map(c => c.concept));
  if (!needsInstruction.size) return true;
  let percentageAdditionShown = false;
  let fractionAdditionShown = false;
  const usesMissing = (prompt: string) => {
    const addFractions = /^(?:add (?:the )?fractions|חברו (?:את )?(?:ה)?שברים)[.?!:]?$/u.test(normalize(prompt));
    const addPercentages = /^(?:add (?:the )?percentages|חברו (?:את )?האחוזים|מהו האחוז בין [0-9.]+ ל[־-]?[0-9.]+)[.?!:]?$/u.test(normalize(prompt));
    return terms(prompt).some(t => t.concept && needsInstruction.has(t.label) &&
      !(t.label === 'percentages' && percentageAdditionShown && addPercentages) &&
      !(t.label === 'fractions' && fractionAdditionShown && addFractions));
  };
  const tasks = new Map(bundle.tasks.map(task => [task.id, task]));
  const linked = new Set<string>();
  for (const slide of bundle.slides) {
    const task = slide.taskId ? tasks.get(slide.taskId) : undefined;
    if (task) linked.add(task.id);
    // Slides can contain exercises even when there is no linked task. Distinguish
    // questions and directions to the learner from declarative teaching examples.
    if (task?.support === 'independent' || requestsWork(slide.prompt)) {
      const prompts = [slide.prompt, task?.prompt ?? ''];
      if (prompts.some(usesMissing)) return false;
    }
    const teaching = [slide.presenterNotes.explanation, ...slide.blocks.map(block => block.text)];
    if (task?.support === 'guided') teaching.push(...task.hints, task.solution);
    for (const text of teaching) {
      if (needsInstruction.has('percentages') && showsPercentageAddition(text)) percentageAdditionShown = true;
      if (needsInstruction.has('fractions') && showsFractionAddition(text)) fractionAdditionShown = true;
      for (const concept of demonstratedConcepts(text)) needsInstruction.delete(concept);
    }
  }
  const remainingPractice = [
    ...bundle.tasks.filter(task => !linked.has(task.id)),
    ...bundle.homework,
    ...bundle.games.flatMap(game => game.rounds),
  ];
  return !remainingPractice.some(task => task.support === 'independent' && usesMissing(task.prompt));
}
