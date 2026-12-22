import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { calendarPageView } from "@/lib/server/booking/calendar-admin";
import { database } from "@/lib/server/db";
import { authLink, fieldClass } from "../../(auth)/auth-card";
import { Filled } from "../../practice/filled";
import { CALENDAR_ERRORS, TUTOR_PAGES_COPY as P } from "../pages-copy";
import { requireTutor } from "../tutor";

export const metadata: Metadata = { title: P.calendarTitle, robots: { index: false, follow: false } };

/**
 * The signed-in tutor's calendar settings: the lesson calendar, the private iCal addresses (only their count is
 * shown, ruling R12) and the Meet room. Bookable time is their "זמין להוראה" events only.
 */
export default async function TutorCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tutor } = await requireTutor();
  const q = await searchParams;
  const view = calendarPageView(database(), tutor, tutor.id);
  if (view === "forbidden" || view === "not-found") notFound();
  const error = typeof q.error === "string" && Object.hasOwn(CALENDAR_ERRORS, q.error)
    ? CALENDAR_ERRORS[q.error as keyof typeof CALENDAR_ERRORS] : undefined;
  const missing = view.missing.map(m => (m === "calendar" ? P.missingCalendar : P.missingBusy)).join(", ");

  return (
    <main id="main-content" className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-3xl leading-tight font-extrabold">{P.calendarTitle}</h1>
      {q.saved === "1" && <p role="status" className="font-semibold">{P.saved}</p>}
      {error && <p role="status" className="font-semibold text-destructive">{error}</p>}

      <p className="font-semibold">
        {view.missing.length === 0 ? P.bookable : <Filled text={P.notBookable} values={{ missing }} />}
      </p>

      <p>{P.availableOnly}</p>

      <form method="post" action="/tutor/calendar/save" className="space-y-6">
        <div>
          <label htmlFor="calendarId" className="mb-1 block font-semibold">{P.calendarIdLabel}</label>
          <input id="calendarId" name="calendarId" type="text" dir="ltr" autoComplete="off" defaultValue={view.calendarId ?? ""} className={fieldClass} />
        </div>

        <div className="space-y-2">
          <p className="font-semibold"><Filled text={P.busyCount} values={{ n: view.busyCount }} /></p>
          <label htmlFor="busyIcs" className="block font-semibold">{P.busyLabel}</label>
          <textarea id="busyIcs" name="busyIcs" rows={3} dir="ltr" autoComplete="off" spellCheck={false} aria-describedby="busy-hint" className="w-full rounded-xl border border-input bg-background p-3 text-sm" />
          <p id="busy-hint" className="text-sm text-muted-foreground">{P.busyHint}</p>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" name="clearBusy" className="size-5" />
            {P.busyClear}
          </label>
        </div>

        <div>
          <label htmlFor="meetUrl" className="mb-1 block font-semibold">{P.meetLabel}</label>
          <input id="meetUrl" name="meetUrl" type="url" dir="ltr" autoComplete="off" defaultValue={view.meetUrl ?? ""} aria-describedby="meet-hint" className={fieldClass} />
          <p id="meet-hint" className="mt-1 text-sm text-muted-foreground">{P.meetHint}</p>
        </div>

        <Button type="submit" size="lg">{P.save}</Button>
      </form>

      {tutor.role === "owner" && (
        <Card className="gap-2 px-4 py-4">
          <h2 className="text-xl font-bold">{P.driveHeading}</h2>
          <a className={authLink} href="/tutor/drive">חיבור ל־Drive</a>
        </Card>
      )}
    </main>
  );
}
