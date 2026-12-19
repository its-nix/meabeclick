import { quizDirectionParts } from '../../frontend/lib/shared/quiz-direction.ts';

/** Four short labels fit a 2x2 grid on a 360 px screen. Words can wrap there, a formula must fit one line. */
export function compactQuizTiles(labels: readonly string[]): boolean {
  return labels.length === 4 && labels.every(label => Array.from(label.trim()).length <= 22
    && quizDirectionParts(label).every(part => !part.ltr || Array.from(part.text).length <= 14));
}
