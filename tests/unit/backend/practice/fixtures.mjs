// Shared setup for the practice tests (not a test file itself): a valid quiz game and a valid homework file.

const round = (n, difficulty) => {
  const odd = n % 2 === 1;
  return {
    id: `r${n}`, title: `שאלה ${n}`, prompt: odd ? 'כמה זה \\(1+2\\)?' : 'כמה זה \\(2\\cdot 3\\)?', givens: odd ? '\\(1+2\\)' : '\\(2\\cdot 3\\)',
    objectiveId: 'skill', support: 'independent', grading: 'checked', model: null,
    check: odd ? { kind: 'choice', answer: 1, options: ['\\(2\\)', '\\(3\\)', '\\(4\\)'] } : { kind: 'number', answer: 6, options: [] },
    hints: ['חשבו לאט.', 'ספרו על האצבעות.'], solution: odd ? 'מחברים: \\(1+2=3\\).' : 'כופלים: \\(2\\cdot 3=6\\).',
    success: 'יפה מאוד.', retry: 'נסו שוב.', difficulty,
  };
};

/** Ten rounds r1…r10, difficulty 1,1,1,1,2,2,2,3,3,3: odd rounds are choices (answer index 1), even ones numbers (answer 6). */
export function quizContent() {
  const levels = [1, 1, 1, 1, 2, 2, 2, 3, 3, 3];
  return { title: 'חיבור וכפל', intro: 'ענו על כל שאלה.', rounds: levels.map((d, i) => round(i + 1, d)) };
}

export function gameFile(overrides = {}) {
  return {
    format: 'meabeclick.game', formatVersion: 1, id: 'game-000001', version: 1, language: 'he', masterTreeVersion: 1,
    tags: { topics: ['alg.mid'], skills: ['alg.mid.a'], grade: 8, levels: [], difficulty: 2, kind: 'quiz' },
    kind: 'quiz', content: quizContent(), ...overrides,
  };
}

export function homeworkFile(overrides = {}) {
  return {
    format: 'meabeclick.homework', formatVersion: 1, id: 'hw-000002', version: 1, language: 'he', masterTreeVersion: 1,
    tags: { topics: ['alg.mid', 'alg.base'], skills: ['alg.mid.a', 'alg.base.a', 'alg.base.b'], grade: 8, levels: [], difficulty: 2 },
    title: 'משוואות',
    questions: [
      { id: 'q1', prompt: 'פתרו את המשוואה \\(2x+3=11\\).', skills: ['alg.mid.a'] },
      { id: 'q2', prompt: 'פשטו את הביטוי \\(3a+2a\\).', skills: ['alg.base.a'] },
      { id: 'q3', prompt: 'הציבו \\(x=4\\) בביטוי \\(5x-2\\).', skills: ['alg.base.b'] },
    ],
    ...overrides,
  };
}

/** The right answer for a quizContent() round: choice index 1 or the number 6. */
export const rightAnswer = roundId => (Number(roundId.slice(1)) % 2 === 1 ? 1 : '6');
export const wrongAnswer = roundId => (Number(roundId.slice(1)) % 2 === 1 ? 0 : '5');
