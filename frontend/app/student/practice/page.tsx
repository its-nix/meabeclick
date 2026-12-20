import type { Metadata } from "next";
import "katex/dist/katex.min.css";
import { database } from "@/lib/server/db";
import { practiceFor } from "@/lib/server/practice/list";
import { PracticeList } from "../../practice/practice-list";
import { STUDENT_COPY as C } from "../copy";
import { requireFamily } from "../family";

export const metadata: Metadata = { title: C.tabPractice, robots: { index: false, follow: false } };

/** The practice tab: the student's games and homework (plan 5's list). */
export default async function StudentPractice() {
  const { student } = await requireFamily();
  return (
    <section aria-labelledby="practice-heading" className="space-y-4">
      <h2 id="practice-heading" className="text-2xl font-bold">{C.tabPractice}</h2>
      <PracticeList entries={practiceFor(database(), student.id)} />
    </section>
  );
}
