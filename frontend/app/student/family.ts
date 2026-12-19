// The signed-in family and their student, for the student pages. A layout does not guard its pages, so every page calls this.
import { redirect } from "next/navigation";
import { getStudent, type Student } from "@/lib/server/accounts";
import type { Session } from "@/lib/server/auth/sessions";
import { database } from "@/lib/server/db";
import { currentSession } from "@/lib/server/session";

export type FamilySession = Extract<Session, { kind: "family" }> & { studentId: number };

export async function requireFamily(): Promise<{ session: FamilySession; student: Student }> {
  const session = await currentSession();
  if (!session || session.kind !== "family") redirect("/signin");
  if (session.studentId === null) redirect("/signin/pick");
  const student = getStudent(database(), session.studentId);
  if (!student) redirect("/signin");
  return { session: { ...session, studentId: session.studentId }, student };
}
