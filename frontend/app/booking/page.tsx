import type { Metadata } from 'next';
import { backendFetch } from '@/lib/backend';
import type { BookingPageData } from '../../../src/lib/booking-frontend';
import { BookingFlow } from './booking-flow';
import { BookingShell } from './booking-shell';

export const metadata: Metadata = { title: 'הזמנת שיעור' };

export default async function BookingPage() {
  const response = await backendFetch('/api/frontend/booking');
  if (!response.ok) throw new Error('Booking page could not load');
  const data: BookingPageData = await response.json();
  return <BookingShell><BookingFlow data={data} /></BookingShell>;
}
