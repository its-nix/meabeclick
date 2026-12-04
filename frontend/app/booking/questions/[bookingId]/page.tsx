import type { Metadata } from 'next';
import { notFound, unauthorized } from 'next/navigation';
import { backendFetch } from '@/lib/backend';
import type { QuestionnaireResponse } from '../../../../../src/lib/booking-frontend';
import { BookingShell } from '../../booking-shell';
import { BookingQuestions } from '../../booking-questions';

export const metadata: Metadata = {
  title: 'שאלון לקראת השיעור',
  robots: { index: false, follow: false },
};

export default async function QuestionsPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const bookingId = Number((await params).bookingId);
  if (!Number.isSafeInteger(bookingId) || bookingId < 1) notFound();
  const response = await backendFetch(`/api/booking-questionnaire/${bookingId}`);
  if (response.status === 401) unauthorized();
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error('Booking questionnaire could not load');
  const data: QuestionnaireResponse = await response.json();
  return (
    <BookingShell>
      <h1 className="mb-5 text-3xl font-bold sm:text-4xl">שאלון לקראת השיעור</h1>
      <BookingQuestions bookingId={bookingId} initial={data} />
      <a className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2" href="/portal">פתיחת הדף האישי</a>
    </BookingShell>
  );
}
