import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { database } from "@/lib/server/db";
import { connectionStatus, driveConfig } from "@/lib/server/drive/connection";
import { DRIVE_ERRORS, type DrivePageError } from "@/lib/server/drive/handlers";
import { currentSession } from "@/lib/server/session";
import { AuthCard } from "../../(auth)/auth-card";

export const metadata: Metadata = { title: "חיבור ל־Drive", robots: { index: false, follow: false } };

export default async function DrivePage({ searchParams }: PageProps<"/tutor/drive">) {
  const session = await currentSession();
  if (!session || session.kind !== "tutor") redirect("/signin?as=tutor");
  if (session.tutor.role !== "owner") redirect("/tutor");
  const { error, connected } = await searchParams;
  const message = typeof error === "string" && Object.hasOwn(DRIVE_ERRORS, error) ? DRIVE_ERRORS[error as DrivePageError] : null;
  const { state, googleEmail, rootReady } = connectionStatus(database(), driveConfig());
  const folders = rootReady ? "התיקייה MeaBeclick מוכנה." : "התיקיות עוד לא נוצרו.";
  return (
    <AuthCard title="חיבור ל־Drive">
      {message && <p role="alert" className="text-destructive">{message}</p>}
      {connected === "1" && <p role="status">החיבור נשמר. התיקייה MeaBeclick מוכנה ב־Drive.</p>}
      {state === "unavailable" && <p>חיבור ל־Drive לא זמין כרגע, כי השרת עוד לא מוגדר לזה.</p>}
      {state === "not-connected" && <p>האתר עוד לא מחובר ל־Drive. אחרי החיבור ניצור בו את התיקייה MeaBeclick ונשמור שם את הקבצים של השיעורים.</p>}
      {state === "ok" && <p>מחובר ל־Drive של <bdi>{googleEmail}</bdi>. {folders}</p>}
      {state === "broken" && <p>החיבור ל־Drive נותק, ולכן קבצים חדשים לא נשמרים. חברו אותו שוב.</p>}
      {state !== "unavailable" && (
        <form method="post" action="/tutor/drive/connect">
          <Button size="lg" className="w-full" type="submit">{state === "not-connected" ? "חיבור ל־Drive" : "חיבור מחדש"}</Button>
        </form>
      )}
    </AuthCard>
  );
}
