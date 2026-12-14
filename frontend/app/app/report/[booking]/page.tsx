import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TutorHeader } from '@/components/tutor-header';
import { backendPage } from '@/lib/backend';
import { cn } from '@/lib/utils';
import type { ReportPageData } from '../../../../../src/lib/report-frontend';
import { safeTutorReturn } from '../../../../../src/lib/tutor-return';
import { fmtDate, fmtTime } from '../../../../../src/routes/app/report/[booking]/report-time';
import { StaffPageHeading, staffContent, staffPanel } from '../../dashboard/staff-ui';
import { ReportEditor } from './report-editor';
import { QuizEvidence } from './quiz-evidence';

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
    <>
      <TutorHeader section="dashboard" />
      <main className={cn(staffContent, 'max-w-3xl')} id="workspace-content">
        <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label="חזרה לסביבת העבודה">
          <a className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2" href={destination}>חזרה לסביבת העבודה</a>
          <a className="inline-flex min-h-11 items-center font-medium text-muted-foreground hover:text-foreground" href="/app/dashboard">לוח הבקרה</a>
        </nav>
        <StaffPageHeading
          title={<>{data.upcoming ? 'פרטי השיעור' : 'דיווח שיעור'} · <bdi>{data.student.name}</bdi>{data.subject ? <> · {data.subject}</> : null}</>}
          description={<>{fmtDate(data.booking.start)} · <bdi>{fmtTime(data.booking.start)}–{fmtTime(data.booking.end)}</bdi></>}
        />
        {data.quiz && <QuizEvidence quiz={data.quiz} />}
        {data.reportable
          ? <ReportEditor key={`${data.booking.id}:${data.expectedFiling}`} data={data} returnTo={destination} />
          : <p className={staffPanel}>{data.reason}</p>}
      </main>
    </>
  );
}
