import { Fragment } from 'react';
import { quizDirectionParts } from '../../src/lib/quiz-direction';

// Formulas up to this length fit one line of a 360 px screen, so a sentence never splits them.
const ONE_LINE_FORMULA = 20;

export function QuizText({ text }: { text: string }) {
  const parts = quizDirectionParts(text);
  return parts.map(({ text, ltr }, index) => ltr
    ? <bdi dir="ltr" key={index}
        className={parts.length > 1 && text.length <= ONE_LINE_FORMULA ? 'whitespace-nowrap' : undefined}>{text}</bdi>
    : <Fragment key={index}>{text}</Fragment>);
}
