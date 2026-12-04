import type { Metadata } from "next";
import { backendPage } from "@/lib/backend";
import { Button } from "@/components/ui/button";
import { AuthCard } from "../../../(auth)/auth-card";
import type { TutorSetupData } from "../../../../../src/lib/frontend-tutor-contract";

export const metadata: Metadata = { title: "חיבור חדר Meet", robots: { index: false, follow: false } };

const issues = {
  denied: "לא אישרתם את הגישה ב־Google. אפשר לנסות שוב.",
  google: "משהו השתבש מול Google. נסו שוב בעוד רגע.",
  scope: "החדר לא נפתח, כי ההרשאה ל־Google Meet לא סומנה. נסו שוב וסמנו אותה לפני האישור.",
};

export default async function TutorSetup({ params, searchParams }: PageProps<"/app/tutor-setup/[code]">) {
  const { code } = await params;
  const { e } = await searchParams;
  const query = typeof e === "string" ? `?${new URLSearchParams({ e })}` : "";
  const data = await backendPage<TutorSetupData>(`/api/frontend/tutor-setup/${encodeURIComponent(code)}${query}`);
  if (data.state === "expired") return <AuthCard title="הקישור לא בתוקף"><p>בקשו קישור חדש כדי לחבר את החדר.</p></AuthCard>;
  if (data.state === "off") return <AuthCard title={`היי ${data.name}`}><p>חיבור Google Meet אינו מוגדר כרגע. פנו למנהל/ת האתר.</p></AuthCard>;

  return (
    <AuthCard title={`היי ${data.name}`}>
      <p>חברו חדר קבוע ב־<bdi>Google Meet</bdi>. משפחות שבוחרות שיעור אונליין יקבלו אליו קישור אוטומטית.</p>
      {data.problem && <p role="alert" className="text-destructive">{issues[data.problem]}</p>}
      <Button asChild className="w-full"><a href={data.start}>התחברות עם Google</a></Button>
      <ol className="list-decimal space-y-2 ps-6 text-sm text-muted-foreground">
        <li>בחרו את החשבון שאיתו אתם נכנסים לשיעורים.</li>
        <li>אם Google מציג אזהרת אימות, לחצו <strong>מתקדם</strong> (<bdi>Advanced</bdi>) ואז <strong>מעבר אל…</strong> (<bdi>Go to…</bdi>).</li>
        <li>סמנו את תיבות ההרשאה ולחצו <strong>המשך</strong> או <strong>אישור</strong>.</li>
      </ol>
      {data.hasRoom && <p className="rounded-xl bg-secondary p-3 text-sm">חיבור מחדש פותח חדר חדש. השיעורים שכבר נקבעו שומרים את הקישור הקיים.</p>}
    </AuthCard>
  );
}
