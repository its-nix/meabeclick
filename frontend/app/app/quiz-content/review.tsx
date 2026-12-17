import type { ReactNode } from 'react';
import { forbidden, notFound, unauthorized } from 'next/navigation';
import { TutorHeader } from '@/components/tutor-header';
import { backendFetch } from '@/lib/backend';
import { cn } from '@/lib/utils';
import { staffContent, StaffPageHeading } from '../dashboard/staff-ui';
import type { QuizCatalog, QuizReview as Review } from '../../../../src/lib/server/quiz/types';

export type { QuizCatalog };
/** Every tutor can read a version; `canDecide` is true for the owner, who approves and revokes. */
export type QuizReview = Review & { canDecide: boolean };

export const approvalLabel = {
  unapproved: 'מחכה לאישור',
  approved: 'מאושרת',
  revoked: 'האישור בוטל',
};

export const reviewLink = 'inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4';

export async function quizData<T>(path: string, allowValidationError = false): Promise<T> {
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

export function QuizReviewLayout({ title, description, back = { href: '/app/dashboard', label: 'חזרה ללוח הבקרה' }, children }: {
  title: ReactNode; description?: ReactNode; back?: { href: string; label: string }; children: ReactNode;
}) {
  return <>
    <TutorHeader section="dashboard" />
    <main id="workspace-content" className={cn(staffContent, 'max-w-4xl')}>
      <a className={`${reviewLink} justify-self-start`} href={back.href}>
        {back.label}
      </a>
      <StaffPageHeading title={title} description={description} />
      {children}
    </main>
  </>;
}
