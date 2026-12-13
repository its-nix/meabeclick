import { QuizText } from '@/components/quiz-text';
import { QuizSignal, quizLevelLabel, quizMistakeNote } from '@/components/quiz-signals';
import type { ReportQuiz } from '../../../../../src/lib/report-frontend';
import type { RuleSignal } from '../../../../../src/lib/server/quiz/types';
import { staffPanel } from '../../dashboard/staff-ui';

export function QuizEvidence({ quiz }: { quiz: ReportQuiz }) {
  const { answers, prompts, outcome, signals, skillTitles } = quiz;
  const skill = (ref: string) => skillTitles[ref] ?? ref;
  return <section className={`${staffPanel} grid gap-4`} aria-labelledby="report-quiz-title">
    <header>
      <h2 id="report-quiz-title" className="text-xl font-bold">תשובות מהמשחק לפני השיעור</h2>
      <p className="text-sm text-muted-foreground">{quiz.answeredBy === 'parent' ? 'התשובות דווחו על ידי הורה' : 'התשובות של התלמיד/ה'}</p>
    </header>
    {quiz.unavailable && <p className="rounded-lg bg-muted px-3 py-2 text-sm">גרסת המשחק לא זמינה כרגע. התשובות נשארו שמורות.</p>}
    {quiz.revoked && <p className="rounded-lg bg-muted px-3 py-2 text-sm">האישור של גרסת המשחק בוטל.</p>}
    {outcome && <div className="rounded-lg border-s-4 border-primary bg-secondary px-3 py-2">
      <h3 className="font-bold">{quiz.answeredBy === 'parent' ? 'נקודת פתיחה לפי דיווח ההורה' : 'נקודת פתיחה לשיעור'}</h3>
      <p><QuizText text={outcome.label} /> · {quizLevelLabel[outcome.level]}</p>
      <p className="text-sm">מוקד לשיעור · {outcome.lessonFocus.map(skill).join(', ')}</p>
    </div>}
    {quiz.note && <div>
      <h3 className="font-bold">הערה שנשלחה עם המשחק</h3>
      <p className="wrap-anywhere whitespace-pre-wrap" dir="auto">{quiz.note}</p>
    </div>}
    {Object.keys(answers).length > 0 && <ol className="list-decimal divide-y divide-border ps-5">
      {Object.entries(answers).map(([id, answer]) => <li className="py-2 ps-1" key={id}>
        <p dir="rtl" className="wrap-anywhere font-semibold"><QuizText text={prompts?.[id] ?? id} /></p>
        <p dir="rtl" className="wrap-anywhere text-muted-foreground"><QuizText text={answer} /></p>
      </li>)}
    </ol>}
    {quiz.answeredBy === 'student' && signals && <div>
      <h3 className="font-bold">מה עלה מהתשובות לפי מיומנות</h3>
      {Object.values(signals).some(counts => Object.keys(counts).some(signal => signal.startsWith('misconception:'))) &&
        <p className="text-sm text-muted-foreground">{quizMistakeNote}</p>}
      <dl className="divide-y divide-border">
        {Object.entries(signals).map(([ref, counts]) => <div key={ref} className="py-2">
          <dt className="font-semibold">{skill(ref)}</dt>
          <dd className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {Object.entries(counts).map(([signal, count]) => <span key={signal} className="wrap-anywhere">
              <QuizSignal signal={signal as RuleSignal} /> · <bdi>{count}</bdi>
            </span>)}
          </dd>
        </div>)}
      </dl>
    </div>}
  </section>;
}
