import { templatesForSubject } from '../plans/templates.ts';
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

export function tutorAlignment(brief: PreparationBrief | undefined) {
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

// A fresh reviewer still judges semantics, scaffolding and negation. A claimed pass
// cannot cover a completely unrepresented goal, even if the model overlooks it.
export function hasAlignmentEvidence(alignment: ReturnType<typeof tutorAlignment>, bundle: VisualLesson) {
  if (!alignment.priorInterpretable || !alignment.goalConcepts.length) return false;
  const instruction = [bundle.title, bundle.subtitle, ...bundle.objectives.map(o => o.title),
    ...bundle.slides.flatMap(s => [s.title, s.prompt, ...s.blocks.map(b => b.text)]),
    ...bundle.tasks.map(t => t.prompt), ...bundle.homework.map(t => t.prompt)];
  return instruction.some(text => terms(text).some(t => t.concept && alignment.goalConcepts.includes(t.label)));
}
