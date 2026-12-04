import type { Metadata } from 'next';
import { backendFetch } from '@/lib/backend';
import type { ConfirmationPageData } from '../../../src/lib/booking-frontend';
import { BookingShell } from '../booking/booking-shell';
import { ConfirmBooking } from './confirm-booking';

export const metadata: Metadata = {
  title: 'אישור שיעור',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function ConfirmationPage({ searchParams }: {
  searchParams: Promise<{ t?: string | string[] }>;
}) {
  const { t } = await searchParams;
  const query = new URLSearchParams({ t: typeof t === 'string' ? t : t?.[0] ?? '' });
  const response = await backendFetch(`/api/frontend/confirm-booking?${query}`);
  if (!response.ok) throw new Error('Booking confirmation could not load');
  const data: ConfirmationPageData = await response.json();
  return <BookingShell><ConfirmBooking data={data} /></BookingShell>;
}
