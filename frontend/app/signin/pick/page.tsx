import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { database } from "@/lib/server/db";
import { studentsForEmail } from "@/lib/server/accounts";
import { currentSession } from "@/lib/server/session";
import { AuthCard } from "../../(auth)/auth-card";

export const metadata: Metadata = { title: "בחרו את הדף האישי", robots: { index: false, follow: false } };

export default async function Pick() {
  const session = await currentSession();
  if (!session || session.kind !== "family") redirect("/signin");
  const students = studentsForEmail(database(), session.email);
  if (students.length === 0) redirect("/signin");
  return (
    <AuthCard title="בחרו את הדף האישי">
      {students.map(s => (
        <form key={s.id} method="post" action="/signin/pick/confirm">
          <input type="hidden" name="student" value={String(s.id)} />
          <Button size="lg" variant="outline" className="w-full" type="submit"><bdi>{s.firstName} {s.lastName}</bdi></Button>
        </form>
      ))}
    </AuthCard>
  );
}
