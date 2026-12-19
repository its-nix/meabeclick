// A fake structured model for the practice jobs (not a test file itself).
import { quizContent } from './fixtures.mjs';

/** answers: values, Errors or functions of the request, used in turn (the last one repeats). */
export function fakeModel(answers) {
  const calls = [];
  return {
    calls,
    async generate(req) {
      calls.push(req);
      const a = answers[Math.min(calls.length - 1, answers.length - 1)];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? a(req) : structuredClone(a);
    },
  };
}

/** A game answer in GAME_OUTPUT_SCHEMA's shape, from quizContent(); change edits it. */
export function gameAnswer(change = () => {}) {
  const c = quizContent();
  const out = {
    title: c.title, intro: c.intro,
    rounds: c.rounds.map(r => ({
      id: r.id, title: r.title, prompt: r.prompt, givens: r.givens, check: r.check, hints: r.hints,
      solution: r.solution, success: r.success, retry: r.retry, difficulty: r.difficulty,
    })),
  };
  change(out);
  return out;
}

/** A homework answer in HOMEWORK_OUTPUT_SCHEMA's shape. */
export function homeworkAnswer(change = () => {}) {
  const out = {
    title: 'משוואות ופישוט', difficulty: 2,
    questions: [
      { prompt: 'פתרו את המשוואה \\(2x+3=11\\).', skills: ['alg.mid.a'] },
      { prompt: 'פשטו את הביטוי \\(3a+2a\\).', skills: ['alg.base.a'] },
      { prompt: 'פתרו \\(x+4=9\\) והסבירו כל צעד.', skills: ['alg.mid.a', 'alg.base.a'] },
    ],
  };
  change(out);
  return out;
}
