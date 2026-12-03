import { templatesForSubject, type PlanTemplate } from '../plans/templates.ts';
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

function terms(text: string): Term[] {
  const tokens = words(text), result: Term[] = [];
  for (let i = 0; i < tokens.length; i++) {
    for (let n = Math.min(maxWords, tokens.length - i); n > 0; n--) {
      const phrase = tokens.slice(i, i + n).join(' ');
      // Hebrew articles, prepositions and conjunctions attach to the first word.
      const term = vocabulary.get(phrase)
        ?? vocabulary.get(phrase.replace(/^ו(?=[א-ת])/, ''))
        ?? vocabulary.get(phrase.replace(/^ו?[בהלמכ]?ה?(?=[א-ת])/, ''));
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
  const goal = terms(confirmed ? brief.request ?? '' : '');
  const prior = terms(confirmed ? brief.priorKnowledge ?? '' : '');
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
      const label = titles.get(normalize(row.title)) ?? row.title;
      addTitle(row.title, label);
      if ('gloss' in row && typeof row.gloss === 'string') addTitle(row.gloss, label);
    }
  }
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

export function tutorAlignment(brief: PreparationBrief | undefined) {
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
    const activity = /(?:^|\s)(?:calculate|find|compare|solve|add|explain|מהו|מהי|חשבו|מצאו|השוו|חברו)\s+(.+?)(?:[.!?;]|$)/iu.exec(sentence);
    const relation = /(?:^|\s)([\p{L} ]{1,80}?)\s+(?:מייצג(?:ת)?|represents)\s+.+/iu.exec(sentence);
    if (activity) for (const term of terms(activity[1])) if (term.concept) evidence.add(term.label);
    if (relation) {
      const subject = terms(relation[1].replace(/(?:^|\s)שה(?=[א-ת])/gu, ' ה')).at(-1);
      if (subject?.concept) evidence.add(subject.label);
    }
  }
  return [...evidence];
}

export function hasAlignmentEvidence(alignment: ReturnType<typeof tutorAlignment>, bundle: VisualLesson) {
  if (alignment.goal.status!=='verified' || alignment.priorKnowledge.status!=='verified') return false;
  const instruction = [
    ...bundle.slides.flatMap(s => [s.prompt, s.presenterNotes.explanation, ...s.blocks.map(b => b.text)]),
    ...bundle.tasks.map(t => t.prompt), ...bundle.homework.map(t => t.prompt),
    ...bundle.games.flatMap(game => game.rounds.map(round => round.prompt)),
  ];
  const evidence = new Set(instruction.flatMap(goalEvidence));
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
