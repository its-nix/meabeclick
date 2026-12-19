import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import "katex/dist/katex.min.css";
import { MathText } from "@/components/math-text";
import { homeworkPageView } from "@/lib/server/practice/answers";
import { practicePageDeps } from "@/lib/server/practice/default-deps";
import { currentSession } from "@/lib/server/session";
import { lessonWhen } from "../../../../../src/lib/dates";
import { PRACTICE_COPY as C } from "../../copy";
import { Filled } from "../../filled";
import { HomeworkAnswers } from "./homework-answers";

export const metadata: Metadata = { title: C.homeworkHeading, robots: { index: false, follow: false } };

export default async function HomeworkPage({ params }: { params: Promise<{ assignment: string }> }) {
  const session = await currentSession();
  if (!session || session.kind !== "family") redirect("/signin");
  if (session.studentId === null) redirect("/signin/pick");
  const raw = (await params).assignment;
  if (!/^[1-9]\d{0,9}$/.test(raw)) notFound();
  const view = await homeworkPageView(practicePageDeps(), session.studentId, Number(raw));
  if (view === "not-found" || view === "forbidden") notFound();

  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl px-4 pt-3 pb-8 sm:px-6 sm:pt-10">
      <a className="text-sm font-semibold text-primary underline-offset-4 hover:underline" href="/practice">{C.backLink}</a>
      {view === "drive" || view === "unreadable" ? <p className="mt-4">{C.homeworkUnavailable}</p> : <>
        <header className="mt-2 mb-4 space-y-1 sm:mb-6">
          <h1 className="text-3xl leading-tight font-extrabold sm:text-4xl"><MathText text={view.title} /></h1>
          {view.lessonStart && <p className="text-sm text-muted-foreground sm:text-base"><Filled text={C.homeworkSubtitle} values={{ date: lessonWhen(view.lessonStart).date }} /></p>}
          {view.status === "open" && <p className="text-sm sm:text-base">{C.homeworkIntro}</p>}
        </header>
        <HomeworkAnswers view={view} />
      </>}
    </main>
  );
}
