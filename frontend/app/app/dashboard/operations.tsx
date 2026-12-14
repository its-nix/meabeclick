"use client";

import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatDateTime } from "../../../../src/lib/dates";
import { readIssueWords } from "../../../../src/lib/calendar-words";
import type { TutorCalendarStatus, TutorDashboard, TutorDriveStatus } from "../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest } from "./dashboard-api";
import { staffPanel } from "./staff-ui";

const alertBox = "rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950";
const ordinals = ["הראשון", "השני", "השלישי", "הרביעי", "החמישי", "השישי", "השביעי", "השמיני", "התשיעי", "העשירי"];
const engineReasons: Record<string, string> = {
  "engine-quota": "נגמרה המכסה של מנוע יצירת השיעורים (Codex)",
  "engine-auth": "החיבור למנוע יצירת השיעורים (Codex) נותק. צריך להתחבר אליו מחדש בשרת",
  "engine-missing": "מנוע יצירת השיעורים (Codex) לא מותקן בשרת",
};

export function CalendarNotices({ engine }: { engine: TutorDashboard["engineAlert"] }) {
  const [calendar, setCalendar] = useState<TutorCalendarStatus>({ failures: [], sourceIssues: [] });
  const [saving, setSaving] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    dashboardRequest<TutorCalendarStatus>("/api/calendar-failures")
      .then(result => { if (active) setCalendar(result); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  async function resolveFailure(id: number) {
    setSaving(id);
    setError("");
    try {
      await dashboardRequest(`/api/calendar-failures/${id}/resolve`, "POST");
      setCalendar(current => ({ ...current, failures: current.failures.filter(failure => failure.id !== id) }));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו לסמן שהשיעור נוסף ליומן. אפשר לנסות שוב.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <>
      {engine && (
        <section className={alertBox} role="status">
          <h2 className="font-bold">יצירת שיעורים אוטומטית לא זמינה</h2>
          <p>{engineReasons[engine.kind] ?? "מנוע השיעורים לא זמין"}{engine.until && <> עד <bdi>{formatDateTime(engine.until)}</bdi></>}.</p>
          <p>אפשר להכין את השיעור ידנית ב<a className="underline" href="/app/library">מרחב ההוראה</a>.</p>
          {engine.affected.length > 0 && <ul className="mt-2 list-disc ps-5">{engine.affected.map(item => (
            <li key={`${item.student}-${item.lessonAt}`}>{item.student} <bdi>{formatDateTime(item.lessonAt)}</bdi></li>
          ))}</ul>}
        </section>
      )}
      {calendar.failures.length > 0 && (
        <section className={alertBox}>
          <h2 className="font-bold">שיעורים שצריך להוסיף ידנית ליומן</h2>
          <ul className="mt-2 divide-y divide-amber-200">
            {calendar.failures.map(failure => (
              <li key={failure.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{failure.name} <bdi>{formatDateTime(failure.start)}</bdi></span>
                <Button type="button" variant="outline" disabled={saving !== null} onClick={() => resolveFailure(failure.id)}>
                  {saving === failure.id ? "מעדכנים…" : "הוספתי ליומן"}
                </Button>
              </li>
            ))}
          </ul>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      {calendar.sourceIssues.length > 0 && (
        <section className={alertBox} role="alert">
          <h2 className="font-bold">קריאת יומן נכשלה</h2>
          {calendar.sourceIssues.some(issue => !issue.calendarMode) && (
            <p>ייתכן ששעות תפוסות מוצגות כפנויות בטופס ההזמנה. בדקו ידנית עד שהיומן יחזור להתעדכן.</p>
          )}
          {calendar.sourceIssues.some(issue => issue.calendarMode) && (
            <p>מורים שהזמינות שלהם נקראת מהיומן לא מוצעים בטופס ההזמנה עד שהיומן יחזור להתעדכן.</p>
          )}
          <ul className="mt-2 list-disc ps-5">
            {calendar.sourceIssues.map(issue => (
              <li key={`${issue.tutorId}-${issue.index}`}>
                היומן {issue.total > 1 ? `${ordinals[issue.index - 1] ?? issue.index} ` : ""}של {issue.tutorName}: {readIssueWords(issue.reason)} <bdi>{formatDateTime(issue.at)}</bdi>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function DriveStatus({ initial }: { initial: TutorDriveStatus }) {
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (status.phase !== "running" || busy) return;
    let active = true;
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const refreshed = await dashboardRequest<TutorDriveStatus>("/api/central-drive");
        if (active) { setStatus(refreshed); setMessage(""); }
      } catch {
        if (active) setMessage("מצב הסנכרון לא התעדכן. רעננו את הדף כדי לבדוק שוב.");
      } finally {
        inFlight = false;
      }
    }, 2_500);
    return () => { active = false; window.clearInterval(timer); };
  }, [status.phase, busy]);

  async function update(action: "sync" | "pause" | "resume") {
    setBusy(true);
    setMessage("");
    try {
      setStatus(await dashboardRequest<TutorDriveStatus>("/api/central-drive", "POST", { action }));
    } catch (problem) {
      setMessage(problem instanceof Error ? problem.message : "לא הצלחנו לעדכן את הסנכרון. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  const label = !status.connected ? "ממתין לחיבור" : !status.enabled ? "מושהה" : status.phase === "running" ? "מסנכרנים…" : status.phase === "failed" ? "נדרשת בדיקה" : status.lastSuccess ? "מעודכן" : "מוכן לסנכרון";
  return (
    <section aria-label="סנכרון Drive" className={staffPanel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-lg font-bold">סנכרון Google Drive</h2><p role="status" className="text-sm text-muted-foreground">{label}</p></div>
        <div className="flex flex-wrap gap-2">
          {!status.connected && <a className={buttonVariants({ variant: "outline" })} href="/app/library/connection">חיבור ל־Drive</a>}
          {status.connected && status.enabled && (
            <>
              <Button variant="outline" disabled={busy || status.phase === "running"} onClick={() => update("sync")}>{status.phase === "failed" ? "לנסות שוב" : "סנכרון עכשיו"}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => update("pause")}>השהיית הסנכרון</Button>
            </>
          )}
          {status.connected && !status.enabled && <Button variant="outline" disabled={busy} onClick={() => update("resume")}>{status.lastSuccess ? "המשך סנכרון אוטומטי" : "הפעלת סנכרון אוטומטי"}</Button>}
        </div>
      </div>
      {(message || status.message) && <p role="alert" className="mt-3 text-sm text-destructive">{message || status.message}</p>}
    </section>
  );
}
