import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import { Button } from "@/components/ui/button";
import { AuthCard } from "../../../(auth)/auth-card";
import type { TutorSetupResult } from "../../../../../src/lib/frontend-tutor-contract";
import { safeHttpsUrl } from "@/lib/safe-url";

export const metadata: Metadata = { title: "חיבור חדר Meet", robots: { index: false, follow: false } };

export default async function TutorSetupDone() {
  const data = await backendPage<TutorSetupResult>("/api/frontend/tutor-setup/done");
  if (!data.done) return <AuthCard title="החיבור לא הושלם"><p>פתחו שוב את הקישור שקיבלתם בוואטסאפ והתחברו מחדש עם Google.</p></AuthCard>;
  return (
    <AuthCard title="חדר השיעורים מוכן">
      <p>המשפחות יקבלו את הקישור אוטומטית כשיקבעו שיעור אונליין.</p>
      <p className="break-all text-primary"><a dir="ltr" href={safeHttpsUrl(data.meetUrl)} target="_blank" rel="noopener" className="underline">{data.meetUrl.replace("https://", "")}</a></p>
      <Button asChild><a href={safeHttpsUrl(data.meetUrl)} target="_blank" rel="noopener">פתיחת החדר</a></Button>
      {data.account && <p className="text-sm text-muted-foreground">כדי להכניס משפחות לחדר, התחברו עם החשבון <bdi dir="ltr">{data.account}</bdi>.</p>}
    </AuthCard>
  );
}
