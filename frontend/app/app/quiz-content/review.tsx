import type { ReactNode } from 'react';
import { forbidden, unauthorized } from 'next/navigation';
import { TutorHeader } from '@/components/tutor-header';
import { backendFetch } from '@/lib/backend';
import { cn } from '@/lib/utils';
import { staffContent, StaffPageHeading } from '../dashboard/staff-ui';
import type { listQuizVersionsForOwner, quizReviewForOwner } from '../../../../src/lib/server/quiz/approvals';

export type QuizCatalog = ReturnType<typeof listQuizVersionsForOwner>;
export type QuizReview = ReturnType<typeof quizReviewForOwner>;

export const approvalLabel = {
  unapproved: 'מחכה לאישור',
  approved: 'מאושרת',
  revoked: 'האישור בוטל',
};

export const reviewLink = 'inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4';

export async function ownerQuizData<T>(path: string, allowValidationError = false): Promise<T> {
  const response = await backendFetch(path);
  if (response.status === 401) unauthorized();
  if (response.status === 403) forbidden();
  if (!response.ok && !(allowValidationError && response.status === 404)) throw new Error('Quiz review unavailable');
  return response.json();
}

export function QuizReviewLayout({ title, description, back, children }: {
  title: ReactNode; description?: ReactNode; back?: boolean; children: ReactNode;
}) {
  return <>
    <TutorHeader section="dashboard" />
    <main id="workspace-content" className={cn(staffContent, 'max-w-4xl')}>
      <a className={`${reviewLink} justify-self-start`} href={back ? '/app/quiz-content' : '/app/dashboard'}>
        {back ? 'חזרה לגרסאות המשחק' : 'חזרה ללוח הבקרה'}
      </a>
      <StaffPageHeading title={title} description={description} />
      {children}
    </main>
  </>;
}
