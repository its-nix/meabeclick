import type { Metadata } from "next";
import { database } from "@/lib/server/db";
import { getStudent, studentsForEmail } from "@/lib/server/accounts";
import { masterTree } from "@/lib/server/master";
import { currentSession } from "@/lib/server/session";
import { bookingTopics, type BookingTopicGroup } from "@/lib/tree/topics";
import type { Level } from "@/lib/tree/master";
import { PLANS, formatPrice } from "../../lib/shared/plans";
import { MODE_LABEL } from "../../lib/shared/lesson-mode";
import { BOOKING_FILE_ACCEPT } from "../../lib/shared/booking-files";
import { AuthCard } from "../(auth)/auth-card";
import { BookForm, type Prefill } from "./book-form";

export const metadata: Metadata = { title: "קביעת שיעור" };

/** Topics for every grade, and for each exam level in grades י–יב: "8", "11:5", "11:unsure". */
function topicsByScope(): Record<string, BookingTopicGroup[]> {
  const master = masterTree();
  const out: Record<string, BookingTopicGroup[]> = {};
  for (let grade = 1; grade <= 12; grade++) {
    if (grade < 10) out[String(grade)] = bookingTopics(master, { grade, levels: [] });
    else {
      for (const level of [3, 4, 5] as Level[]) out[`${grade}:${level}`] = bookingTopics(master, { grade, levels: [level] });
      out[`${grade}:unsure`] = bookingTopics(master, { grade, levels: [3, 4, 5] });
    }
  }
  return out;
}

export default async function BookPage() {
  const session = await currentSession();
  let prefill: Prefill | null = null;
  if (session?.kind === "family") {
    const db = database();
    const students = studentsForEmail(db, session.email).flatMap(s => {
      const full = getStudent(db, s.id);
      return full ? [{ id: full.id, name: `${full.firstName} ${full.lastName}`, firstName: full.firstName, lastName: full.lastName, grade: full.grade, levels: full.levels }] : [];
    });
    const phoneRow = students.length
      ? (db.prepare(`SELECT phone FROM students WHERE id IN (${students.map(() => "?").join(",")}) AND phone IS NOT NULL ORDER BY id DESC LIMIT 1`).get(...students.map(s => s.id)) as { phone: string } | undefined)
      : undefined;
    prefill = { email: session.email, phone: phoneRow?.phone ?? "", students, selected: session.studentId };
  }
  return (
    <AuthCard title="קביעת שיעור" compact>
      <BookForm
        plans={PLANS.map(p => ({ minutes: p.minutes, label: p.name, detail: `${p.minutes} דק׳ · ${formatPrice(p.shekels)}`, recommended: !!p.recommended }))}
        modes={Object.entries(MODE_LABEL).map(([value, label]) => ({ value, label }))}
        topics={topicsByScope()}
        prefill={prefill}
        accept={BOOKING_FILE_ACCEPT}
      />
    </AuthCard>
  );
}
