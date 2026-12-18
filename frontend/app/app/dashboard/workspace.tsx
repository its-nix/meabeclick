"use client";

import { useState } from "react";
import { CalendarDays, ChevronDown, ClipboardList, Search, UsersRound } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDateTime } from "../../../../src/lib/dates";
import { formatAgorot } from "../../../../src/lib/plans";
import type { TutorDashboard, TutorDashboardReport } from "../../../../src/lib/tutor-dashboard-frontend";
import { NewStudent } from "./new-student";
import { CalendarNotices, DriveStatus } from "./operations";
import { Preparations } from "./preparations";
import { ProfileImport } from "./profile-import";
import { OwnerFinance } from "./owner-finance";
import { StaffPageHeading, staffContent, staffPanel } from "./staff-ui";
import { TutorSettings } from "./tutor-settings";
import { safeHttpsUrl } from "@/lib/safe-url";

const link = "inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline";

function studentHref(code: string, tab?: string) {
  return `/app/students/${encodeURIComponent(code)}${tab ? `?tab=${tab}` : ""}`;
}

export function ReportList({ title, action, items }: { title: string; action: string; items: TutorDashboardReport[] }) {
  if (!items.length) return null;
  return (
    <section className={staffPanel}>
      <h3 className="text-lg font-bold">{title}</h3>
      <ul className="mt-2 divide-y divide-border">
        {items.map(report => (
          <li key={report.bookingId} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div>
              <strong className="block">{report.studentName}{report.subject ? ` · ${report.subject}` : ""}</strong>
              <bdi className="text-sm text-muted-foreground">{formatDateTime(report.start)}</bdi>
            </div>
            <a className={buttonVariants({ variant: "outline" })} href={`/app/report/${report.bookingId}`}>{action}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DashboardWorkspace({ dashboard, showLegacyLink }: { dashboard: TutorDashboard; showLegacyLink: boolean }) {
  const [search, setSearch] = useState("");
  const students = dashboard.students.filter(student => [student.name, student.subjects, ...student.tutorNames]
    .join(" ").toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const upcoming = dashboard.students
    .flatMap(student => student.nextLesson ? [{ ...student.nextLesson, code: student.code, name: student.name }] : [])
    .sort((first, second) => first.start.localeCompare(second.start));
  const homework = dashboard.students.filter(student => student.pendingHomework > 0);
  const stackedPanels = homework.length > 0 && dashboard.role === "owner";
  const balances = dashboard.students.flatMap(student => student.dueAgorot ? [{ ...student, due: student.dueAgorot }] : []);
  const pending = dashboard.pendingReports.length + dashboard.pendingDeliveries.length;
  const overview = [
    { label: "תלמידים", value: dashboard.students.length, href: "#student-roster", Icon: UsersRound },
    { label: "תלמידים עם שיעור קרוב", value: upcoming.length, href: "#tutor-upcoming", Icon: CalendarDays },
    { label: "דיווחים ומסירות לטיפול", value: pending, href: pending ? "#tutor-today" : undefined, Icon: ClipboardList },
  ];

  return (
    <main id="workspace-content" className={staffContent}>
      <StaffPageHeading title="לוח בקרה" eyebrow={dashboard.dateLabel}
        actions={<div className="flex flex-wrap gap-2">
          {dashboard.role === 'owner' && <a href="/app/quiz-content" className={buttonVariants({ variant: "outline" })}>אישור משחקים</a>}
          <NewStudent role={dashboard.role} />
        </div>} />
      {dashboard.role === "owner" && <CalendarNotices engine={dashboard.engineAlert} />}

      <dl className="grid grid-cols-3 gap-2 sm:gap-4">
        {overview.map(({ label, value, href, Icon }) => (
          <Card key={label} className="min-w-0 justify-between gap-1.5 rounded-xl p-3 sm:p-4">
            <dt className="flex items-center gap-2 text-xs leading-snug font-medium text-muted-foreground sm:text-sm">
              <Icon className="hidden size-4 shrink-0 text-primary sm:block" aria-hidden="true" />
              {href ? <a href={href} className="underline-offset-4 hover:text-primary hover:underline">{label}</a> : label}
            </dt>
            <dd className="text-2xl leading-none font-bold tabular-nums sm:text-3xl">{value}</dd>
          </Card>
        ))}
      </dl>

      {pending > 0 && (
        <section aria-labelledby="tutor-today" className="grid gap-3">
          <h2 id="tutor-today" className="scroll-mt-4 text-xl font-bold">לטיפול היום</h2>
          <div className={dashboard.pendingReports.length && dashboard.pendingDeliveries.length ? "grid gap-3 lg:grid-cols-2" : "grid gap-3"}>
            <ReportList title={dashboard.pendingReports.length === 1 ? "שיעור אחד מחכה לדיווח" : "שיעורים שמחכים לדיווח"} action="דיווח" items={dashboard.pendingReports} />
            <ReportList title="מסירת תרגול שטרם הושלמה" action="בדיקת המסירה" items={dashboard.pendingDeliveries} />
          </div>
        </section>
      )}

      <div className={`grid items-start gap-3 lg:grid-cols-2 ${stackedPanels ? "lg:grid-rows-[auto_1fr]" : ""}`}>
        <section className={staffPanel + (stackedPanels ? " lg:row-span-2" : "")} aria-labelledby="tutor-upcoming">
          <h2 id="tutor-upcoming" className="scroll-mt-4 text-lg font-bold">השיעורים הקרובים</h2>
          {upcoming.length ? (
            <ul className="mt-2 divide-y divide-border">
              {upcoming.map(lesson => (
                <li key={lesson.code} className="flex flex-wrap items-center justify-between gap-x-3 py-1">
                  <a className={link} href={studentHref(lesson.code)}>{lesson.name}</a>
                  <span className="text-sm text-muted-foreground"><bdi>{formatDateTime(lesson.start)}</bdi>{lesson.tutor ? ` · ${lesson.tutor}` : ""}</span>
                  {lesson.quizBookingId && <a className={`${link} basis-full`} href={`/app/report/${lesson.quizBookingId}?returnTo=%2Fapp%2Fdashboard`}>תשובות מהמשחק</a>}
                </li>
              ))}
            </ul>
          ) : <p className="pt-2 text-muted-foreground">אין שיעורים קרובים. כשייקבע שיעור, הוא יופיע כאן.</p>}
        </section>
        {homework.length > 0 && (
          <section className={staffPanel}>
            <h2 className="text-lg font-bold">שיעורי בית שמחכים לבדיקה</h2>
            <ul className="mt-2 divide-y divide-border">
              {homework.map(student => (
                <li key={student.code} className="flex flex-wrap items-center justify-between gap-x-3 py-1">
                  <a className={link} href={studentHref(student.code, "homework")}>{student.name}</a>
                  <span className="text-sm text-muted-foreground">{student.pendingHomework} לבדיקה</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {dashboard.role === "owner" && (
          <details className={staffPanel + " group"}>
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
              <h2 className="text-lg font-bold">מעקב תשלומים</h2>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                {dashboard.balanceDueAgorot !== null && <><bdi>{formatAgorot(dashboard.balanceDueAgorot)}</bdi> לגבייה</>}
                <ChevronDown size={17} aria-hidden="true" className="group-open:rotate-180" />
              </span>
            </summary>
            <OwnerFinance finance={dashboard.finance} />
            {dashboard.finance && (balances.length ? (
              <ul className="mt-2 divide-y divide-border">
                {balances.map(student => (
                  <li key={student.code} className="flex flex-wrap items-center justify-between gap-x-3 py-1">
                    <a className={link} href={studentHref(student.code, "payments")}>{student.name}</a>
                    <span className="text-sm text-muted-foreground"><bdi>{formatAgorot(student.due)}</bdi> לתשלום עכשיו</span>
                  </li>
                ))}
              </ul>
            ) : <p className="pt-2 text-muted-foreground">אין יתרות פתוחות</p>)}
          </details>
        )}
      </div>

      <section id="student-roster" className={staffPanel + " scroll-mt-4"} aria-labelledby="student-roster-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="student-roster-title" className="text-xl font-bold">תלמידים <span className="ms-1 text-sm font-medium text-muted-foreground">{dashboard.students.length}</span></h2>
          <label className="flex w-full items-center gap-2 rounded-lg border border-input bg-background px-3 focus-within:border-ring sm:w-auto">
            <Search size={18} aria-hidden="true" className="shrink-0 text-muted-foreground" />
            <input className="min-h-11 min-w-0 flex-1 bg-transparent text-base sm:min-w-56" type="search" aria-label="חיפוש תלמידים" placeholder="חיפוש לפי שם, מורה או מקצוע" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
        </div>
        {students.length > 0 ? (
          <table className="roster-table mt-3 w-full table-fixed text-start text-sm">
            <caption className="sr-only">תלמידים ופרטי השיעור הבא</caption>
            <thead className="border-y border-border text-muted-foreground">
              <tr><th scope="col" className="w-[42%] py-2 text-start">תלמיד/ה</th><th scope="col" className="w-[22%] py-2 text-start">מורה</th><th scope="col" className="py-2 text-start">השיעור הבא</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {students.map(student => {
                const material = dashboard.nativePreparations.filter(preparation => preparation.studentId === student.id && (preparation.links?.slides || preparation.links?.homework));
                return (
                  <tr className="align-top focus-within:bg-muted/60 hover:bg-muted/60" key={student.code}>
                    <td className="py-2 pe-2 [overflow-wrap:anywhere]">
                      <a className={link} href={studentHref(student.code)}>{student.name}</a>
                      {student.subjects && <p className="text-muted-foreground">{student.subjects}</p>}
                      {material.length > 0 && (
                        <details>
                          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-primary">חומרי שיעור</summary>
                          {material.map(lesson => <div key={lesson.bookingId} className="mb-2">
                            <bdi className="block text-muted-foreground">{formatDateTime(lesson.start)}</bdi>
                            <div className="flex flex-wrap gap-x-2">
                              {lesson.links?.slides && <a className={link} href={safeHttpsUrl(lesson.links.slides.url)} target="_blank" rel="noopener noreferrer">מצגת</a>}
                              {lesson.links?.homework && <a className={link} href={safeHttpsUrl(lesson.links.homework.url)} target="_blank" rel="noopener noreferrer">שיעורי בית</a>}
                            </div>
                          </div>)}
                        </details>
                      )}
                    </td>
                    <td className="pt-5 pe-1 [overflow-wrap:anywhere]">{student.tutorNames.length ? student.tutorNames.join(", ") : "טרם שויך"}</td>
                    <td className="py-5 [overflow-wrap:anywhere]">
                      {student.nextLesson ? <bdi>{formatDateTime(student.nextLesson.start)}</bdi> : <span className="text-muted-foreground">טרם נקבע</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p role="status" className="mt-5 text-muted-foreground">{search.trim() ? "אין תלמידים שמתאימים לחיפוש. נסו שם, מורה או מקצוע אחרים." : "עוד אין תלמידים. תיקים שתוסיפו ב״הוספת תלמיד/ה״ יופיעו כאן."}</p>
        )}
      </section>

      <Preparations items={dashboard.nativePreparations} authoring={dashboard.nativeAuthoringEnabled} reviewId={dashboard.nativeWorkspace?.reviewId} />
      {dashboard.nativeWorkspace?.feedbackIndexId && (
        <a className={link} href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(dashboard.nativeWorkspace.feedbackIndexId)}/edit`} target="_blank" rel="noopener noreferrer">משוב ובדיקת חומרים</a>
      )}
      {dashboard.centralDrive && <DriveStatus initial={dashboard.centralDrive} />}
      <section className="grid gap-3" aria-labelledby="tutor-management">
        <h2 className="text-xl font-bold" id="tutor-management">ניהול סביבת העבודה</h2>
        {dashboard.role === "owner" && <ProfileImport roster={dashboard.students} />}
        <TutorSettings tutors={dashboard.tutors} owner={dashboard.role === "owner"} googleReady={dashboard.googleReady} />
      </section>
      {showLegacyLink && <a className={link} href="/app/dashboard?legacy=1">לוח הבקרה הקודם</a>}
    </main>
  );
}
