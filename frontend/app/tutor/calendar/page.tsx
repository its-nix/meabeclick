import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { calendarPageView } from "@/lib/server/booking/calendar-admin";
import { database } from "@/lib/server/db";
import { WEEKDAYS, WEEKDAY_NAMES } from "../../../lib/shared/teaching-hours";
import { authLink, fieldClass } from "../../(auth)/auth-card";
import { Filled } from "../../practice/filled";
import { CALENDAR_ERRORS, TUTOR_PAGES_COPY as P, fill } from "../pages-copy";
import { requireTutor } from "../tutor";

export const metadata: Metadata = { title: P.calendarTitle, robots: { index: false, follow: false } };

const legend = "mb-2 text-lg font-bold";
const timeField = "min-h-11 w-28 rounded-xl border border-input bg-background px-2";

/**
 * Calendar settings: where bookable hours come from, the hours, the lesson calendar, the private iCal addresses
 * (only their count is shown, ruling R12) and the Meet room. A plain form; the owner may open another tutor's.
 */
export default async function TutorCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tutor } = await requireTutor();
  const q = await searchParams;
  const asked = typeof q.tutor === "string" && /^[1-9]\d{0,9}$/.test(q.tutor) ? Number(q.tutor) : tutor.id;
  const view = calendarPageView(database(), tutor, asked);
  if (view === "forbidden") redirect("/tutor/calendar");
  if (view === "not-found") notFound();
  const other = view.tutorId !== tutor.id;
  const error = typeof q.error === "string" && Object.hasOwn(CALENDAR_ERRORS, q.error)
    ? CALENDAR_ERRORS[q.error as keyof typeof CALENDAR_ERRORS] : undefined;
  const missing = view.missing.map(m => (m === "calendar" ? P.missingCalendar : P.missingBusy)).join(", ");

  return (
    <main id="main-content" className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-3xl leading-tight font-extrabold">{P.calendarTitle}</h1>
      {q.saved === "1" && <p role="status" className="font-semibold">{P.saved}</p>}
      {error && <p role="status" className="font-semibold text-destructive">{error}</p>}

      {view.others.length > 0 && (
        <form method="get" action="/tutor/calendar" className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-48">
            <span className="mb-1 block text-sm font-semibold">{P.settingsOf}</span>
            <select name="tutor" defaultValue={String(view.tutorId)} className={fieldClass}>
              {view.others.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <Button type="submit" size="lg" variant="outline">{P.showButton}</Button>
        </form>
      )}

      <p className="font-semibold">
        {view.missing.length === 0 ? P.bookable : <Filled text={P.notBookable} values={{ missing }} />}
      </p>

      <form method="post" action="/tutor/calendar/save" className="space-y-6">
        {other && <input type="hidden" name="tutor" value={view.tutorId} />}

        <fieldset>
          <legend className={legend}>{P.sourceLegend}</legend>
          <div className="space-y-2">
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="availabilitySource" value="hours" defaultChecked={view.source === "hours"} className="size-5" />
              {P.sourceHours}
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="availabilitySource" value="calendar" defaultChecked={view.source === "calendar"} className="size-5" />
              {P.sourceCalendar}
            </label>
          </div>
        </fieldset>

        <fieldset>
          <legend className={legend}>{P.hoursLegend}</legend>
          <div className="space-y-2">
            {WEEKDAYS.map(d => {
              const day = WEEKDAY_NAMES[d];
              const hours = view.hours[d];
              return (
                <div key={d} className="flex flex-wrap items-center gap-2">
                  <label className="flex min-h-11 w-24 items-center gap-2 font-semibold">
                    <input type="checkbox" name={`day-${d}`} defaultChecked={!!hours} className="size-5" />
                    {day}
                  </label>
                  <input type="time" name={`from-${d}`} dir="ltr" defaultValue={hours?.[0] ?? ""} aria-label={fill(P.fromLabel, { day })} className={timeField} />
                  <input type="time" name={`to-${d}`} dir="ltr" defaultValue={hours?.[1] ?? ""} aria-label={fill(P.toLabel, { day })} className={timeField} />
                </div>
              );
            })}
          </div>
        </fieldset>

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
