import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { reportsWaiting, upcomingLessons } from "@/lib/server/prep/lessons";
import { reviewList } from "@/lib/server/review/list";
import { currentSession } from "@/lib/server/session";
import { lessonWhen } from "../../../src/lib/dates";
import { planLabel } from "../../../src/lib/plans";
import { authLink } from "../(auth)/auth-card";
import { PrepCard } from "./prep-card";
import { ReviewList } from "./review-list";

export const metadata: Metadata = { title: "לוח הבקרה", robots: { index: false, follow: false } };

const when = (iso: string) => {
  const w = lessonWhen(iso);
  return `${w.date} בשעה ${w.time}`;
};

// Plan 6 adds the fourth section (students), the calendar alert and the payment labels.
export default async function TutorHome() {
  const session = await currentSession();
  if (!session || session.kind !== "tutor") redirect("/signin");
  const db = database();
  const master = masterTree();
  const now = new Date();
  const upcoming = upcomingLessons(db, master, session.tutor.id, now);
  const waiting = reportsWaiting(db, master, session.tutor.id, now);
  const review = reviewList(db, session.tutor);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl leading-tight font-extrabold">{`שלום ${session.tutor.name}`}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {session.tutor.role === "owner" && <a className={authLink} href="/tutor/drive">חיבור ל־Drive</a>}
          <form method="post" action="/signout">
            <Button size="sm" variant="outline" type="submit">יציאה</Button>
          </form>
        </div>
      </header>

      <section aria-labelledby="upcoming" className="space-y-4">
        <h2 id="upcoming" className="text-2xl font-bold">שיעורים קרובים</h2>
        {upcoming.length === 0
          ? <p className="text-muted-foreground">אין שיעורים קרובים. שיעורים שיוזמנו באתר יופיעו כאן.</p>
          : upcoming.map(card => (
            <PrepCard key={card.bookingId} card={card} when={when(card.start)} plan={planLabel(card.minutes)} />
          ))}
      </section>

      <section aria-labelledby="waiting" className="space-y-4">
        <h2 id="waiting" className="text-2xl font-bold">דיווחים שמחכים</h2>
        {waiting.length === 0
          ? <p className="text-muted-foreground">כל השיעורים דווחו.</p>
          : (
            <Card className="gap-0 py-2">
              <CardContent className="divide-y divide-border px-4 sm:px-6">
                {waiting.map(row => (
                  <div key={row.bookingId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <p>
                      <bdi className="font-semibold">{row.studentName}</bdi>
                      <span className="text-muted-foreground"> · {when(row.start)}</span>
                    </p>
                    <a className={authLink} href={`/tutor/report/${row.bookingId}`}>דיווח שיעור</a>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
      </section>

      <section aria-labelledby="review" className="space-y-4">
        <h2 id="review" className="text-2xl font-bold">לבדיקה</h2>
        {review.length === 0
          ? <p className="text-muted-foreground">אין כרגע מה לבדוק. שיעורי בית לאישור ותשובות לבדיקה יופיעו כאן.</p>
          : <Card className="gap-0 py-2"><CardContent className="px-4 sm:px-6"><ReviewList items={review} /></CardContent></Card>}
      </section>
    </main>
  );
}
