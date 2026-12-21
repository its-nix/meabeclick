import type { Metadata } from "next";
import { CalendarDays, CalendarPlus, NotebookPen } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { IconHeading } from "@/components/icon-badge";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { familyLessons } from "@/lib/server/views/lessons";
import { familyDay, familyWhen } from "@/lib/when";
import { planLabel } from "../../../lib/shared/plans";
import { authLink } from "../../(auth)/auth-card";
import { Filled } from "../../practice/filled";
import { STUDENT_COPY as C } from "../copy";
import { requireFamily } from "../family";

export const metadata: Metadata = { title: C.tabLessons, robots: { index: false, follow: false } };

/** The lessons tab: what is booked, booking again, and each past lesson's note and PDF. */
export default async function StudentLessons() {
  const { student } = await requireFamily();
  const { upcoming, past } = familyLessons(database(), masterTree(), student.id, new Date());

  return (
    <div className="space-y-8">
      <section aria-labelledby="upcoming-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <IconHeading icon={CalendarDays} id="upcoming-heading">{C.upcomingHeading}</IconHeading>
          <a className={buttonVariants({ size: "default" })} href="/book"><CalendarPlus aria-hidden="true" />{C.bookLink}</a>
        </div>
        {upcoming.length === 0 ? <p className="text-muted-foreground">{C.upcomingEmpty}</p> : (
          <ul className="space-y-2">
            {upcoming.map(l => (
              <li key={l.bookingId}>
                <Card className="gap-1 px-4 py-3">
                  <p className="font-semibold">{familyWhen(l.start)}</p>
                  <p className="text-sm text-muted-foreground">
                    <bdi>{planLabel(l.minutes)}</bdi> · <Filled text={C.withTutor} values={{ tutorName: l.tutorName }} />
                    {l.topic && <> · <bdi>{l.topic}</bdi></>}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="past-heading" className="space-y-3">
        <IconHeading icon={NotebookPen} id="past-heading">{C.pastHeading}</IconHeading>
        {past.length === 0 ? <p className="text-muted-foreground">{C.pastEmpty}</p> : (
          <ul className="space-y-2">
            {past.map(l => (
              <li key={l.bookingId}>
                <Card className="gap-2 py-3">
                  <CardContent className="space-y-2 px-4">
                    <p className="font-semibold">{familyDay(l.start)}</p>
                    <p className="text-sm text-muted-foreground">
                      {l.topic && <><bdi>{l.topic}</bdi> · </>}<Filled text={C.withTutor} values={{ tutorName: l.tutorName }} />
                    </p>
                    {l.report === null ? <p className="text-sm">{C.noReport}</p> : (
                      <>
                        {l.report.note && <p><span className="font-semibold">{C.noteLabel}</span> <bdi>{l.report.note}</bdi></p>}
                        {l.report.notesFileId !== null
                          ? <a className={authLink} href={`/files/${l.report.notesFileId}`}>{C.notesLink}</a>
                          : <p className="text-sm text-muted-foreground">{C.notesWaiting}</p>}
                      </>
                    )}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
