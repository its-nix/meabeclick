import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { currentSession } from "@/lib/server/session";
import { AuthCard, authLink } from "../(auth)/auth-card";

export const metadata: Metadata = { title: "לוח הבקרה", robots: { index: false, follow: false } };

// A placeholder: plan 6 replaces it with the tutor dashboard.
export default async function TutorHome() {
  const session = await currentSession();
  if (!session || session.kind !== "tutor") redirect("/signin");
  return (
    <AuthCard title={`שלום ${session.tutor.name}`}>
      {session.tutor.role === "owner" && <a className={authLink} href="/tutor/drive">חיבור ל־Drive</a>}
      <form method="post" action="/signout">
        <Button size="lg" variant="outline" type="submit">יציאה</Button>
      </form>
    </AuthCard>
  );
}
