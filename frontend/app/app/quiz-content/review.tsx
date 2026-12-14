import type { ReactNode } from 'react';
import { forbidden, notFound, unauthorized } from 'next/navigation';
import { TutorHeader } from '@/components/tutor-header';
import { backendFetch } from '@/lib/backend';
import { cn } from '@/lib/utils';
import { staffContent, StaffPageHeading } from '../dashboard/staff-ui';
import type { QuizCatalog, QuizReview } from '../../../../src/lib/server/quiz/types';

export type { QuizCatalog, QuizReview };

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
  if (response.status === 404 && allowValidationError) {
    // A 404 carries a review only when the version file exists but is invalid.
    const body = await response.json().catch(() => null) as { state?: unknown } | null;
    if (!body || typeof body.state !== 'string') notFound();
    return body as T;
  }
  if (!response.ok) throw new Error('Quiz review unavailable');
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
