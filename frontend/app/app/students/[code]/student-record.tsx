import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { formatDateTime } from "../../../../../src/lib/dates";
import type { TutorDashboard, TutorDashboardStudent, TutorStudentProfile } from "../../../../../src/lib/tutor-dashboard-frontend";
import { Preparations } from "../../dashboard/preparations";
import { ReportList } from "../../dashboard/workspace";
import { StudentActivity } from "./record-activity";
import { RecordGameResults, RecordPlan } from "./record-learning";
import { StudentPayments } from "./record-payments";
import { PortalAccess, RecordProfile } from "./record-profile";

const sections = [
  { id: "overview", label: "סקירה" },
  { id: "learning-plan", label: "תכנית למידה" },
  { id: "payments", label: "תשלומים" },
  { id: "homework", label: "שיעורי בית" },
  { id: "profile", label: "פרופיל" },
] as const;

export function StudentRecord({ dashboard, detail, student, tab, showLegacyLink }: {
  dashboard: TutorDashboard;
  detail: TutorStudentProfile;
  student: TutorDashboardStudent;
  tab?: string;
  showLegacyLink: boolean;
}) {
  const selected = sections.find(section => section.id === tab)?.id ?? "overview";
  const base = `/app/students/${encodeURIComponent(detail.code)}`;
  return (
    <main id="workspace-content" className="mx-auto grid max-w-6xl gap-4 px-4 py-6 sm:px-8 sm:py-9">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <a href="/app/dashboard" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline"><span aria-hidden="true">→</span> כל התלמידים</a>
          <h1 className="break-words text-3xl font-bold">{detail.name}</h1>
          {student.subjects && <p className="mt-1 text-muted-foreground">{student.subjects}</p>}
        </div>
      </div>
      <nav aria-label="תיק התלמיד/ה" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {sections.map(section => (
          <Link
            key={section.id}
            prefetch={false}
            href={section.id === "overview" ? base : `${base}?tab=${section.id}`}
            aria-current={section.id === selected ? "page" : undefined}
            className={buttonVariants({ variant: section.id === selected ? "secondary" : "ghost", className: "px-3" })}
          >
            {section.label}
          </Link>
        ))}
      </nav>
      <ReportList title="שיעורים שמחכים לדיווח" action="דיווח" items={dashboard.pendingReports} />
      <ReportList title="מסירת תרגול שטרם הושלמה" action="בדיקת המסירה" items={dashboard.pendingDeliveries} />
      {selected === "overview" && (
        <>
          <section className="rounded-2xl border border-border bg-card p-4 sm:p-6">
            <h2 className="text-xl font-bold">השיעור הבא</h2>
            <p className="mt-2 text-muted-foreground">
              {student.nextLesson ? <><bdi>{formatDateTime(student.nextLesson.start)}</bdi>{student.nextLesson.tutor && ` · עם ${student.nextLesson.tutor}`}</> : "טרם נקבע שיעור"}
            </p>
          </section>
          <RecordProfile key="progress" detail={detail} tutors={dashboard.tutors} owner={dashboard.role === "owner"} progressOnly />
          <StudentActivity key={detail.code} code={detail.code} showHomework={false} />
          <Preparations items={dashboard.nativePreparations} authoring={dashboard.nativeAuthoringEnabled} reviewId={dashboard.nativeWorkspace?.reviewId} />
          <RecordGameResults profile={detail} />
        </>
      )}
      {selected === "learning-plan" && <RecordPlan profile={detail} />}
      {selected === "payments" && <StudentPayments key={detail.code} code={detail.code} />}
      {selected === "homework" && <StudentActivity key={`${detail.code}:homework`} code={detail.code} showHomework />}
      {selected === "profile" && <RecordProfile key="profile" detail={detail} tutors={dashboard.tutors} owner={dashboard.role === "owner"} />}
      <PortalAccess detail={detail} />
      {showLegacyLink && <div><a className={buttonVariants({ variant: "ghost" })} href={`${base}?tab=${selected}&legacy=1`}>תיק התלמיד/ה הקודם</a></div>}
    </main>
  );
}
