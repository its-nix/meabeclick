import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TreeView } from "@/components/tree/tree-view";
import { getStudent } from "@/lib/server/accounts";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { claimCountFor } from "@/lib/server/payments";
import { canSeeStudent, cancellableLessons } from "@/lib/server/views/students";
import { studentTreeView, treeHistory } from "@/lib/server/views/tree";
import { COLOR_NAME, DOT_CLASS } from "@/lib/tree/color-classes";
import { scopeLabel } from "@/lib/tree/scope-label";
import { cn } from "@/lib/utils";
import { tutorWhen } from "@/lib/when";
import { authLink, fieldClass } from "../../../(auth)/auth-card";
import { Filled } from "../../../practice/filled";
import { EMAIL_ERRORS, STUDENT_COPY } from "../../../student/copy";
import { TUTOR_PAGES_COPY as P } from "../../pages-copy";
import { planLabel } from "../../../../lib/shared/plans";
import { CancelLesson, CancelResult } from "../../cancel-lesson";
import { requireTutor } from "../../tutor";

export const metadata: Metadata = { title: P.mapLink, robots: { index: false, follow: false } };

const HISTORY_LIMIT = 100;

/** A tutor's page for one student: who they are, their emails, the tree with color buttons, and its history. */
export default async function TutorStudentPage({ params, searchParams }: {
  params: Promise<{ student: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tutor } = await requireTutor();
  const raw = (await params).student;
  if (!/^[1-9]\d{0,9}$/.test(raw)) notFound();
  const db = database();
  const student = getStudent(db, Number(raw));
  if (!student) notFound();
  if (!canSeeStudent(db, tutor, student.id)) redirect("/tutor");
  const master = masterTree();
  const view = studentTreeView(db, master, student.id);
  const history = treeHistory(db, master, student.id, HISTORY_LIMIT);
  const claims = claimCountFor(db, student.id);
  const lessons = cancellableLessons(db, tutor, student.id, new Date());
  const q = await searchParams;
  const error = typeof q.error === "string" && Object.hasOwn(EMAIL_ERRORS, q.error) ? EMAIL_ERRORS[q.error] : undefined;

  return (
    <main id="main-content" className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <header className="space-y-2">
        <h1 className="text-3xl leading-tight font-extrabold"><bdi>{student.firstName} {student.lastName}</bdi></h1>
        <p className="text-muted-foreground">{scopeLabel({ grade: student.grade, levels: student.levels })}</p>
        <div>
          <p className="font-semibold">{P.emailsLabel}</p>
          <ul className="space-y-1">
            {student.emails.map(e => (
              <li key={e.email}>
                <bdi dir="ltr">{e.email}</bdi>
                {e.isPayer && <span className="ms-2 text-sm text-muted-foreground">({P.payerMark})</span>}
              </li>
            ))}
          </ul>
        </div>
        {claims > 0 && (
          <p className="font-semibold">
            <Filled text={P.claimsWaiting} values={{ n: claims }} /> · <a className={authLink} href="/tutor/payments">{P.toPayments}</a>
          </p>
        )}
        {q.added === "1" && <p role="status" className="font-semibold">{STUDENT_COPY.emailAdded}</p>}
        {error && <p role="status" className="font-semibold text-destructive">{error}</p>}
        {student.emails.length === 1 && (
          <form method="post" action={`/tutor/students/${student.id}/emails`} className="flex max-w-xl flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-56">
              <label htmlFor="extra-email" className="mb-1 block text-sm font-semibold">{P.addEmailLabel}</label>
              <input id="extra-email" name="email" type="email" autoComplete="off" required dir="ltr" className={fieldClass} />
            </div>
            <Button type="submit" size="lg" variant="outline">{P.addEmailButton}</Button>
          </form>
        )}
      </header>

      <section aria-labelledby="lessons" className="space-y-3">
        <h2 id="lessons" className="text-2xl font-bold">{P.upcomingHeading}</h2>
        <CancelResult q={q} />
        {lessons.length === 0 ? <p className="text-muted-foreground">{P.noUpcoming}</p> : (
          <Card className="gap-0 py-2">
            <ul className="divide-y divide-border px-4 sm:px-6">
              {lessons.map(l => (
                <li key={l.bookingId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <p>{tutorWhen(l.start)} <span className="text-muted-foreground">· {planLabel(l.minutes)}</span></p>
                  <CancelLesson bookingId={l.bookingId} back={`/tutor/students/${student.id}`} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      {view && <TreeView data={view} editable={{ overrideUrl: `/tutor/students/${student.id}/tree` }} />}

      <section aria-labelledby="history" className="space-y-3">
        <h2 id="history" className="text-2xl font-bold">{P.historyHeading}</h2>
        {history.length === 0 ? <p className="text-muted-foreground">{P.historyEmpty}</p> : (
          <Card className="overflow-x-auto px-0 py-2">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-start">
                  <th scope="col" className="px-4 py-2 text-start">{P.historyDate}</th>
                  <th scope="col" className="px-4 py-2 text-start">{P.historyNode}</th>
                  <th scope="col" className="px-4 py-2 text-start">{P.historyColor}</th>
                  <th scope="col" className="px-4 py-2 text-start">{P.historySource}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {history.map(h => (
                  <tr key={h.eventId}>
                    <td className="px-4 py-2 whitespace-nowrap"><bdi>{h.date}</bdi></td>
                    <td className="px-4 py-2"><bdi>{h.node}</bdi></td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      <span aria-hidden className={cn("me-2 inline-block size-3 rounded-full align-middle", DOT_CLASS[h.color])} />
                      {COLOR_NAME[h.color]}
                    </td>
                    <td className="px-4 py-2"><bdi>{h.source}</bdi></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {history.length === HISTORY_LIMIT && <p className="text-sm text-muted-foreground">{P.historyLimit}</p>}
      </section>
    </main>
  );
}
