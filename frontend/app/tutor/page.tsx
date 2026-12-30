import type { Metadata } from "next";
import { CalendarDays, ClipboardCheck, ClipboardList, Search, TriangleAlert, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { IconHeading } from "@/components/icon-badge";
import { lessonState } from "@/lib/server/agent/events";
import { calendarAlerts } from "@/lib/server/booking/calendar-admin";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { claimsWaiting } from "@/lib/server/payments";
import { reportsWaiting, upcomingLessons } from "@/lib/server/prep/lessons";
import { reviewList } from "@/lib/server/review/list";
import { tutorStudents } from "@/lib/server/views/students";
import { tutorDate, tutorWhen } from "@/lib/when";
import { planLabel } from "../../lib/shared/plans";
import { authLink, fieldClass } from "../(auth)/auth-card";
import { Filled } from "../practice/filled";
import { CancelLesson, CancelResult } from "./cancel-lesson";
import { TUTOR_PAGES_COPY as P } from "./pages-copy";
import { PrepCard } from "./prep-card";
import { ReviewList } from "./review-list";
import { requireTutor } from "./tutor";

export const metadata: Metadata = { title: "לוח הבקרה", robots: { index: false, follow: false } };

const ClaimLabel = () => <span className="ms-2 inline-block rounded-full border border-border bg-secondary px-2 text-xs font-bold">{P.claimLabel}</span>;

/** The dashboard: exactly four sections, and the calendar alert above them only while a calendar write has failed. */
export default async function TutorHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tutor } = await requireTutor();
  const q = await searchParams;
  const query = typeof q.q === "string" ? q.q.slice(0, 100) : "";
  const db = database();
  const master = masterTree();
  const now = new Date();
  const alerts = calendarAlerts(db, tutor, now);
  const upcoming = upcomingLessons(db, master, tutor.id, now);
  const waiting = reportsWaiting(db, master, tutor.id, now);
  const review = reviewList(db, tutor, now);
  const students = tutorStudents(db, tutor, query, now);
  const claims = claimsWaiting(db, [...upcoming, ...waiting].map(l => l.bookingId));
  // Today's lessons can still be cancelled after they end, until they are reported (owner ruling 2026-12-19).
  const today = tutorDate(now.toISOString());
  const isToday = (iso: string) => tutorDate(iso) === today;

  return (
    <main id="main-content" className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-3xl leading-tight font-extrabold">{`שלום ${tutor.name}`}</h1>

      <CancelResult q={q} />
      {q.calendar === "ok" && <p role="status" className="font-semibold">{P.alertOk}</p>}
      {q.calendar === "failed" && <p role="status" className="font-semibold text-destructive">{P.alertFailed}</p>}
      {alerts.length > 0 && (
        <div role="status" className="space-y-3 border-2 border-destructive bg-card p-4">
          <h2 className="flex items-center gap-2 text-xl font-bold"><TriangleAlert size={20} aria-hidden="true" className="shrink-0 text-destructive" />{P.alertHeading}</h2>
          <ul className="divide-y divide-border">
            {alerts.map(a => (
              <li key={a.bookingId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p><bdi className="font-semibold">{a.studentName}</bdi> · {tutorWhen(a.start)}</p>
                  <p className="text-sm text-muted-foreground">{P.alertRowHint}</p>
                </div>
                <form method="post" action="/tutor/calendar/retry">
                  <input type="hidden" name="booking" value={a.bookingId} />
                  <Button size="sm" variant="outline" type="submit">{P.alertRetry}</Button>
                </form>
              </li>
            ))}
          </ul>
        </div>
      )}

      <section aria-labelledby="upcoming" className="space-y-4">
        <IconHeading icon={CalendarDays} id="upcoming">שיעורים קרובים</IconHeading>
        {upcoming.length === 0
          ? <p className="text-muted-foreground">אין שיעורים קרובים. שיעורים שיוזמנו באתר יופיעו כאן.</p>
          : upcoming.map(card => (
            <PrepCard key={card.bookingId} card={card} when={tutorWhen(card.start)} plan={planLabel(card.minutes)} state={lessonState(db, card.bookingId, now)} claimed={claims.has(card.bookingId)} />
          ))}
      </section>

      <section aria-labelledby="waiting" className="space-y-4">
        <IconHeading icon={ClipboardList} id="waiting">דיווחים שמחכים</IconHeading>
        {waiting.length === 0
          ? <p className="text-muted-foreground">כל השיעורים דווחו.</p>
          : (
            <Card className="gap-0 py-2">
              <CardContent className="divide-y divide-border px-4 sm:px-6">
                {waiting.map(row => (
                  <div key={row.bookingId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <p>
                      <bdi className="font-semibold">{row.studentName}</bdi>
                      <span className="text-muted-foreground"> · {tutorWhen(row.start)}</span>
                      {claims.has(row.bookingId) && <ClaimLabel />}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <a className={authLink} href={`/tutor/report/${row.bookingId}`}>דיווח שיעור</a>
                      {isToday(row.start) && <CancelLesson bookingId={row.bookingId} back="/tutor" />}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
      </section>

      <section aria-labelledby="review" className="space-y-4">
        <IconHeading icon={ClipboardCheck} id="review">לבדיקה</IconHeading>
        {review.length === 0
          ? <p className="text-muted-foreground">אין כרגע מה לבדוק. שיעורי בית לאישור ותשובות לבדיקה יופיעו כאן.</p>
          : <Card className="gap-0 py-2"><CardContent className="px-4 sm:px-6"><ReviewList items={review} /></CardContent></Card>}
      </section>

      <section aria-labelledby="students" className="space-y-4">
        <IconHeading icon={UsersRound} id="students">{P.studentsHeading}</IconHeading>
        <form method="get" action="/tutor" role="search" className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-48">
            <label htmlFor="student-search" className="mb-1 block text-sm font-semibold">{P.searchLabel}</label>
            <div className="relative">
              <Search size={18} aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground" />
              <input id="student-search" name="q" type="search" defaultValue={query} placeholder={P.searchPlaceholder} className={`${fieldClass} ps-10`} />
            </div>
          </div>
          <Button type="submit" size="lg" variant="outline">{P.searchButton}</Button>
        </form>
        {students.length === 0
          ? <p className="text-muted-foreground">{query.trim() ? P.noResults : P.noStudents}</p>
          : (
            <Card className="gap-0 py-2">
              <CardContent className="divide-y divide-border px-4 sm:px-6">
                {students.map(s => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0">
                      <p><bdi className="font-semibold">{s.name}</bdi> <span className="text-muted-foreground">· {s.scope}</span></p>
                      <p className="text-sm text-muted-foreground">
                        {s.nextLesson ? <Filled text={P.nextLesson} values={{ tutorWhen: tutorWhen(s.nextLesson) }} /> : P.noNextLesson}
                      </p>
                    </div>
                    <a className={authLink} href={`/tutor/students/${s.id}`}>{P.mapLink}</a>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
      </section>
    </main>
  );
}
