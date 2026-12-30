/**
 * The generation prompts and output schemas. The prompts receive the student's grade and the tree's skill names,
 * never the student's name, booking, family text or report note: library files are shared across students.
 */
import type { OutputSchema } from '../ai/structured-output.ts';

const SHARED_RULES = `Language: Hebrew a 13-year-old reads on the first try. Short sentences. Address the student in the plural ("מצאו", "בחרו").
Math: every formula, expression or variable in any text goes between \\( and \\), for example \\(x^2-5x+6=0\\). Never use single $ signs. Inside the delimiters use Latin letters and standard TeX only. Hebrew never goes inside TeX, not even inside \\text{}: write such a ratio in words, like "הניצב שמול הזווית חלקי היתר".
JSON: inside a JSON string every TeX backslash is written twice, and nothing else marks a formula. A correct string, exactly as it appears in the JSON: "הנגזרת של \\\\(\\\\frac{1}{x}\\\\) היא \\\\(-\\\\frac{1}{x^2}\\\\)."
Privacy: this goes into a library shared across students. Use no person's name, school, city or any other detail about a real person. Word problems describe objects and quantities, not named people.`;

const GAME_TEMPLATE = `Write one short Hebrew practice game for a private maths student in Israel.

Student: {{scope}}.
Topic: {{topic}}.
The one skill every round practises: {{skill}}{{gloss}}.

Return only the schema object.
- title: at most 8 Hebrew words saying what is practised. intro: one or two short sentences telling the student what to do.
- rounds: 10 to 12 rounds, all on this one skill. Each round has difficulty 1 (warm-up), 2 (core) or 3 (stretch). Difficulty never goes down from one round to the next, and at least two levels appear.
- Every round stands alone: prompt is the question, givens holds the numbers or expression it uses, and check is graded by the computer:
  - kind "choice": 2 to 4 options, and answer is the ZERO-based index of the one correct option. No two options have the same value. Vary where the correct option sits.
  - kind "number": answer is the exact number and options is []. Use it only when the answer is a whole number or a decimal with at most 4 decimal places (like 0.25). When the answer is a fraction such as 2/3 that has no short decimal, use kind "choice" instead.
- hints: exactly 2, graduated, and neither gives the answer away. retry: feedback after a wrong answer that does not reveal it. success: one short encouraging sentence. solution: a short worked solution.
- Before returning, solve every round yourself and check its answer.

{{rules}}
{{problems}}`;

const HOMEWORK_TEMPLATE = `Write Hebrew homework for a private maths student in Israel: about 15 minutes of written work at home after today's lesson.

Student: {{scope}}.
The skills the lesson worked on, most important first (key: skill, in topic):
{{skills}}

Return only the schema object.
- title: at most 8 Hebrew words. difficulty: 1, 2 or 3 for the homework as a whole.
- questions: 3 to 6, easier first. Each is one task the student solves on paper and photographs. prompt holds the whole question with all its givens. skills lists the keys, from the list above only, that the question tests.
- Cover the skills near the top of the list first. Do not write answers or solutions.
- No question may refer to a picture, diagram or table that is not written out in its own text.

{{rules}}
{{problems}}`;

const CARDS_TEMPLATE = `Write Hebrew flashcards for a private maths student in Israel, to go over today's lesson at home.

Student: {{scope}}.
The skills the lesson worked on, most important first (key: skill, in topic):
{{skills}}

Return only the schema object.
- title: at most 8 Hebrew words saying what the cards are about. difficulty: 1, 2 or 3 for the cards as a whole.
- cards: 8 to 12, easier first, most of them on the skills near the top of the list. Only what these skills cover.
- front: one question the student can answer in their head in about 15 seconds: a rule to recall, the first step of a solution, a small calculation, or whether a given step is right. It holds everything needed to answer. No question asks for paper, a drawing or a long solution, and none has several correct answers.
- back: the answer first, then at most one short sentence on why. At most 200 characters.
- No two cards ask the same thing.
- Before returning, answer every front yourself and check that its back is right.

{{rules}}
{{problems}}`;

export const CARDS_PROMPT = CARDS_TEMPLATE.replace('{{rules}}', SHARED_RULES);
export const GAME_PROMPT = GAME_TEMPLATE.replace('{{rules}}', SHARED_RULES);
export const HOMEWORK_PROMPT = HOMEWORK_TEMPLATE.replace('{{rules}}', SHARED_RULES);
export const GAME_PLACEHOLDERS = Object.freeze(['scope', 'topic', 'skill', 'gloss', 'problems'] as const);
export const HOMEWORK_PLACEHOLDERS = Object.freeze(['scope', 'skills', 'problems'] as const);

/** One pass over {{name}} placeholders: a value is never scanned again. Throws for a name without a value. */
export function fillPrompt(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`unknown placeholder ${name}`);
    return values[name];
  });
}

/** '' for no problems; otherwise the reasons the last answer was refused, one per line. */
export function problemsBlock(problems: string[]): string {
  if (problems.length === 0) return '';
  const lines = problems.map(p => (p === 'personal-details' ? "- It used a person's name. Use no names at all." : `- ${p}`));
  return ['The previous answer was refused for these reasons. Fix every one:', ...lines].join('\n');
}

const str = { type: 'string' };
const obj = (properties: Record<string, OutputSchema>): OutputSchema => ({ type: 'object', required: Object.keys(properties), properties });

export const GAME_OUTPUT_SCHEMA: OutputSchema = obj({
  title: str,
  intro: str,
  rounds: {
    type: 'array', minItems: 10, maxItems: 12,
    items: obj({
      id: str, title: str, prompt: str, givens: str,
      check: obj({ kind: { type: 'string', enum: ['choice', 'number'] }, answer: { type: 'number' }, options: { type: 'array', items: str, maxItems: 4 } }),
      hints: { type: 'array', items: str, minItems: 2, maxItems: 2 },
      solution: str, success: str, retry: str,
      difficulty: { type: 'integer', minimum: 1, maximum: 3 },
    }),
  },
});

export const CARDS_OUTPUT_SCHEMA: OutputSchema = obj({
  title: str,
  difficulty: { type: 'integer', minimum: 1, maximum: 3 },
  cards: { type: 'array', minItems: 8, maxItems: 12, items: obj({ front: str, back: str }) },
});

export const HOMEWORK_OUTPUT_SCHEMA: OutputSchema = obj({
  title: str,
  difficulty: { type: 'integer', minimum: 1, maximum: 3 },
  questions: { type: 'array', minItems: 3, maxItems: 6, items: obj({ prompt: str, skills: { type: 'array', items: str, minItems: 1 } }) },
});
