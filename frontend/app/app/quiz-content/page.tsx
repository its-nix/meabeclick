import type { Metadata } from 'next';
import { staffPanel } from '../dashboard/staff-ui';
import { approvalLabel, ownerQuizData, QuizReviewLayout, reviewLink, type QuizCatalog } from './review';

export const metadata: Metadata = { title: 'אישור משחקים לפני שיעור', robots: { index: false, follow: false } };

export default async function QuizContentPage() {
  const { versions, invalidFiles } = await ownerQuizData<QuizCatalog>('/api/quiz-tree-approvals');
  return <QuizReviewLayout title="משחקים לפני שיעור" description="אפשר לקרוא כל גרסה ולבדוק את השאלות והמסלולים לפני האישור.">
    {versions.length === 0 && invalidFiles.length === 0 ? (
      <section className={staffPanel}>
        <h2 className="text-xl font-bold">עוד לא עלו גרסאות לבדיקה</h2>
        <p className="mt-1 text-muted-foreground">כשתעלה גרסה של משחק או של מאגר השאלות הכללי, היא תופיע כאן עם אפשרות לאשר אותה.</p>
      </section>
    ) : (
      <ul className="grid gap-3" aria-label="גרסאות לבדיקה">
        {versions.map(({ id, version, state, validationError }) => (
          <li key={`${id}/${version}`} className={staffPanel}>
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <a className={reviewLink} href={`/app/quiz-content/${encodeURIComponent(id)}/${version}`}>
                {id === 'generic' ? 'מאגר השאלות הכללי' : <bdi dir="ltr">{id}</bdi>}
                <span className="ms-2">גרסה <bdi>{version}</bdi></span>
              </a>
              <span className="text-sm font-semibold text-muted-foreground">{approvalLabel[state]}</span>
            </div>
            {validationError && <p className="mt-2 wrap-anywhere text-destructive"><bdi>{validationError}</bdi></p>}
          </li>
        ))}
        {invalidFiles.map(file => <li className={staffPanel} key={file}>
          <p>שם קובץ הגרסה לא תקין.</p>
          <bdi dir="ltr" className="wrap-anywhere">{file}</bdi>
        </li>)}
      </ul>
    )}
  </QuizReviewLayout>;
}
