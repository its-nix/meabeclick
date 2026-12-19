import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import "katex/dist/katex.min.css";
import { MathText } from "@/components/math-text";
import { practicePageDeps } from "@/lib/server/practice/default-deps";
import { markingView } from "@/lib/server/practice/marking";
import { currentSession } from "@/lib/server/session";
import { lessonWhen } from "../../../../../src/lib/dates";
import { Filled } from "../../../practice/filled";
import { TUTOR_PRACTICE_COPY as P } from "../../practice-copy";
import { MarkingForm } from "./marking-form";

export const metadata: Metadata = { title: "בדיקת שיעורי בית", robots: { index: false, follow: false } };

export default async function MarkingPage({ params }: { params: Promise<{ assignment: string }> }) {
  const session = await currentSession();
  if (!session || session.kind !== "tutor") redirect("/signin");
  const raw = (await params).assignment;
  if (!/^[1-9]\d{0,9}$/.test(raw)) notFound();
  const view = await markingView(practicePageDeps(), session.tutor, Number(raw));
  if (view === "not-found") notFound();
  if (view === "forbidden") redirect("/tutor");

  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8 sm:px-6">
      <a className="text-sm font-semibold text-primary underline-offset-4 hover:underline" href="/tutor">לוח הבקרה</a>
      {view === "drive" || view === "unreadable" ? <p>{view === "drive" ? P.errorDrive : P.errorUnreadable}</p> : <>
        <header className="space-y-1">
          <h1 className="text-3xl leading-tight font-extrabold"><Filled text={P.markingTitle} values={{ studentName: view.studentName }} /></h1>
          {view.submittedAt && <p className="text-sm text-muted-foreground"><Filled text={P.markingSubtitle} values={{ date: lessonWhen(view.submittedAt).date }} /></p>}
          <p className="text-lg font-semibold"><MathText text={view.title} /></p>
        </header>
        {view.status === "open" ? <p>{P.errorNotSubmitted}</p> : <MarkingForm view={view} />}
      </>}
    </main>
  );
}
