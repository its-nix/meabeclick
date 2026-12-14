import type { Metadata } from 'next';
import { notFound, unauthorized } from 'next/navigation';
import { backendFetch } from '@/lib/backend';
import { BookingShell } from '../../booking-shell';
import { BookingQuestionnaire, type BookingQuestionnaireResponse } from '../../booking-questionnaire';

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
  const data: BookingQuestionnaireResponse = await response.json();
  return (
    <BookingShell>
      <BookingQuestionnaire bookingId={bookingId} initial={data} embedded={false} />
    </BookingShell>
  );
}
