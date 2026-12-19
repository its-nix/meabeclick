import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { database } from "@/lib/server/db";
import { masterTree } from "@/lib/server/master";
import { reportFormView } from "@/lib/server/reports/view";
import { sendToFamilyUrl } from "@/lib/server/reports/whatsapp";
import { currentSession } from "@/lib/server/session";
import { lessonWhen } from "../../../../../src/lib/dates";
import { planLabel } from "../../../../../src/lib/plans";
import { AuthCard } from "../../../(auth)/auth-card";
import { ReportForm } from "./report-form";

export const metadata: Metadata = { title: "דיווח שיעור", robots: { index: false, follow: false } };

const NOTES_STATUS = {
  waiting: "הדף מהשיעור בדרך ל־Drive.",
  stored: "הדף מהשיעור שמור ב־Drive.",
  failed: 'הדף מהשיעור לא נשמר ב־Drive. אפשר לנסות שוב מהרשימה "לבדיקה" בלוח הבקרה.',
} as const;

export default async function ReportPage({ params }: PageProps<"/tutor/report/[booking]">) {
  const session = await currentSession();
  if (!session || session.kind !== "tutor") redirect("/signin");
  const raw = (await params).booking;
  if (!/^[1-9]\d{0,9}$/.test(raw)) notFound();
  const db = database();
  const view = reportFormView(db, masterTree(), session.tutor, Number(raw));
  if (view === "not-found") notFound();
  if (view === "forbidden") redirect("/tutor");
  const w = lessonWhen(view.start);
  const subtitle = `${w.date} בשעה ${w.time} · ${planLabel(view.minutes)}`;

  return (
    <AuthCard title={`דיווח שיעור: ${view.studentName}`}>
      <p className="text-muted-foreground">{subtitle}</p>
      {view.filed === null ? <ReportForm view={view} /> : (
        <div className="space-y-4">
          <p role="status" className="font-semibold">הדיווח נשמר והמפה עודכנה.</p>
          <p>{NOTES_STATUS[view.filed.notes]}</p>
          {view.filed.note && <p className="border-s-2 border-primary ps-3 whitespace-pre-line">{view.filed.note}</p>}
          <a className={buttonVariants({ size: "lg", className: "w-full" })}
            href={sendToFamilyUrl(db, view.bookingId, process.env.SITE_URL?.trim() ?? "", new Date())}
            target="_blank" rel="noopener">
            שליחת הסיכום בוואטסאפ
          </a>
        </div>
      )}
    </AuthCard>
  );
}
