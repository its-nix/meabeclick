import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { backendPage } from '@/lib/backend';
import type { ReportPageData } from '../../../../../src/lib/report-frontend';
import { safeTutorReturn } from '../../../../../src/lib/tutor-return';
import { fmtDate, fmtTime } from '../../../../../src/routes/app/report/[booking]/report-time';
import { ReportEditor } from './report-editor';

export const metadata: Metadata = { title: 'דיווח שיעור', robots: { index: false, follow: false } };

export default async function ReportPage({ params, searchParams }: {
  params: Promise<{ booking: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { booking } = await params;
  const { returnTo } = await searchParams;
  if (!/^\d+$/.test(booking)) notFound();
  const rawReturn = typeof returnTo === 'string' ? returnTo : returnTo?.[0] ?? null;
  const search = rawReturn ? '?' + new URLSearchParams({ returnTo: rawReturn }) : '';
  const data = await backendPage<ReportPageData>(`/api/frontend/report/${booking}${search}`);
  const destination = safeTutorReturn(rawReturn, 'https://meabeclick.com', data.reportable && !data.canOpenEnrollmentPlan
    ? '/app/dashboard'
    : '/app/students/' + encodeURIComponent(data.student.code));

  return (
    <main className="mx-auto grid max-w-3xl gap-5 px-4 py-5 sm:px-6 sm:py-8">
      <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label="חזרה לסביבת העבודה">
        <a className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2" href={destination}>חזרה לסביבת העבודה</a>
        <a className="inline-flex min-h-11 items-center font-medium text-muted-foreground hover:text-foreground" href="/app/dashboard">סקירה תפעולית</a>
      </nav>
      <header>
        <h1 className="text-2xl font-bold sm:text-3xl">דיווח שיעור · <bdi>{data.student.name}</bdi>{data.subject ? <> · {data.subject}</> : null}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{fmtDate(data.booking.start)} · <bdi>{fmtTime(data.booking.start)}–{fmtTime(data.booking.end)}</bdi></p>
      </header>
      {data.reportable
        ? <ReportEditor key={`${data.booking.id}:${data.expectedFiling}`} data={data} returnTo={destination} />
        : <p className="rounded-xl border border-border bg-card p-4">{data.reason}</p>}
    </main>
  );
}
