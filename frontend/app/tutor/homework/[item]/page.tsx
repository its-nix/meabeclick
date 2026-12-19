import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import "katex/dist/katex.min.css";
import { MathText } from "@/components/math-text";
import { Card } from "@/components/ui/card";
import { practicePageDeps } from "@/lib/server/practice/default-deps";
import { homeworkReviewView } from "@/lib/server/practice/review";
import { currentSession } from "@/lib/server/session";
import { lessonWhen } from "../../../../../src/lib/dates";
import { Filled } from "../../../practice/filled";
import { TUTOR_PRACTICE_COPY as P } from "../../practice-copy";
import { HomeworkEditor } from "./homework-editor";

export const metadata: Metadata = { title: "שיעורי בית", robots: { index: false, follow: false } };

export default async function HomeworkReviewPage({ params }: { params: Promise<{ item: string }> }) {
  const session = await currentSession();
  if (!session || session.kind !== "tutor") redirect("/signin");
  const raw = (await params).item;
  if (!/^[1-9]\d{0,9}$/.test(raw)) notFound();
  const view = await homeworkReviewView(practicePageDeps(), session.tutor, Number(raw));
  if (view === "not-found") notFound();
  if (view === "forbidden") redirect("/tutor");

  return (
    <main className="mx-auto w-full max-w-3xl space-y-5 px-4 py-8 sm:px-6">
      <a className="text-sm font-semibold text-primary underline-offset-4 hover:underline" href="/tutor">לוח הבקרה</a>
      {view === "drive" || view === "unreadable" ? <p>{view === "drive" ? P.errorDrive : P.errorUnreadable}</p> : <>
        <header className="space-y-1">
          <h1 className="text-3xl leading-tight font-extrabold"><Filled text={P.reviewTitle} values={{ studentName: view.studentName }} /></h1>
          <p className="text-sm text-muted-foreground">
            {view.lessonStart
              ? <Filled text={P.reviewSubtitle} values={{ version: view.version, date: lessonWhen(view.lessonStart).date }} />
              : <Filled text={P.reviewSubtitle.split(" · ")[0]} values={{ version: view.version }} />}
          </p>
          <p className="text-lg font-semibold"><MathText text={view.title} /></p>
        </header>
        {view.approved || view.status !== "active" ? <>
          <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2">{view.approved ? P.approved : P.dismissed}</p>
          <ol className="space-y-3">
            {view.questions.map(q => (
              <li key={q.id}>
                <Card className="gap-2 px-4 py-4 sm:px-6">
                  <h2 className="text-lg font-bold"><Filled text={P.questionHeading} values={{ n: q.number }} /></h2>
                  <p><MathText text={q.prompt} /></p>
                  <p className="text-sm text-muted-foreground">{P.skillsLabel} {q.skills.map(s => s.title).join(", ")}</p>
                </Card>
              </li>
            ))}
          </ol>
        </> : <HomeworkEditor view={view} />}
      </>}
    </main>
  );
}
