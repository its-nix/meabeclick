import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { database } from "@/lib/server/db";
import { getStudent } from "@/lib/server/accounts";
import { currentSession } from "@/lib/server/session";
import { AuthCard } from "../(auth)/auth-card";

export const metadata: Metadata = { title: "הדף האישי", robots: { index: false, follow: false } };

// A placeholder: plan 6 replaces it with the student's four tabs.
export default async function StudentHome() {
  const session = await currentSession();
  if (!session || session.kind !== "family") redirect("/signin");
  if (session.studentId === null) redirect("/signin/pick");
  const student = getStudent(database(), session.studentId);
  if (!student) redirect("/signin");
  return (
    <AuthCard title={`${student.firstName} ${student.lastName}`}>
      <p>נכנסתם עם <bdi dir="ltr">{session.email}</bdi></p>
      <form method="post" action="/signout">
        <Button size="lg" variant="outline" type="submit">יציאה</Button>
      </form>
    </AuthCard>
  );
}
