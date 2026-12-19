import type { Metadata } from "next";
import { redirect } from "next/navigation";
import "katex/dist/katex.min.css";
import { database } from "@/lib/server/db";
import { practiceFor } from "@/lib/server/practice/list";
import { currentSession } from "@/lib/server/session";
import { PRACTICE_COPY as C } from "./copy";
import { PracticeList } from "./practice-list";

export const metadata: Metadata = { title: C.listHeading, robots: { index: false, follow: false } };

export default async function PracticePage() {
  const session = await currentSession();
  if (!session || session.kind !== "family") redirect("/signin");
  if (session.studentId === null) redirect("/signin/pick");
  const entries = practiceFor(database(), session.studentId);
  return (
    <main id="main-content" className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="text-3xl leading-tight font-extrabold">{C.listHeading}</h1>
      <PracticeList entries={entries} />
    </main>
  );
}
