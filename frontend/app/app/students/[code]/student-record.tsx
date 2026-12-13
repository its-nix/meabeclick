import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDateTime } from "../../../../../src/lib/dates";
import type { TutorDashboard, TutorDashboardStudent, TutorStudentProfile } from "../../../../../src/lib/tutor-dashboard-frontend";
import { Preparations } from "../../dashboard/preparations";
import { ReportList } from "../../dashboard/workspace";
import { StaffPageHeading, staffContent, staffPanel } from "../../dashboard/staff-ui";
import { AttachedFiles } from "./attached-files";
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
    <main id="workspace-content" className={staffContent}>
      <StaffPageHeading title={<bdi>{detail.name}</bdi>} description={student.subjects || undefined} actions={
        <a href="/app/dashboard" className={buttonVariants({ variant: "outline" })}><span aria-hidden="true">→</span> כל התלמידים</a>
      } />
      <nav aria-label="תיק התלמיד/ה" className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-card p-1 sm:flex sm:flex-wrap">
        {sections.map(section => (
          <Link
            key={section.id}
            prefetch={false}
            href={section.id === "overview" ? base : `${base}?tab=${section.id}`}
            aria-current={section.id === selected ? "page" : undefined}
            className={cn(buttonVariants({ variant: section.id === selected ? "secondary" : "ghost" }), "min-w-0 px-1 text-center whitespace-normal sm:px-4")}
          >
            {section.label}
          </Link>
        ))}
      </nav>
      <ReportList title="שיעורים שמחכים לדיווח" action="דיווח" items={dashboard.pendingReports} />
      <ReportList title="מסירת תרגול שטרם הושלמה" action="בדיקת המסירה" items={dashboard.pendingDeliveries} />
      {selected === "overview" && (
        <>
          <section className={staffPanel}>
            <h2 className="text-xl font-bold">השיעור הבא</h2>
            <p className="mt-2 text-muted-foreground">
              {student.nextLesson ? <><bdi>{formatDateTime(student.nextLesson.start)}</bdi>{student.nextLesson.tutor && ` · עם ${student.nextLesson.tutor}`}</> : "טרם נקבע שיעור"}
            </p>
          </section>
          <AttachedFiles files={detail.attachedFiles} />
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
