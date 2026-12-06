"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import type { TutorBookingSettings, TutorStudentProfile } from "../../../../../src/lib/tutor-dashboard-frontend";
import { dashboardRequest } from "../../dashboard/dashboard-api";
import { textInput } from "../../dashboard/new-student";
import { staffPanel as panel } from "../../dashboard/staff-ui";

type AccessScope = "account" | "student";

function AccessLink({ scope, name, code }: { scope: AccessScope; name: string; code: string }) {
  const [link, setLink] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const duration = scope === "account" ? "15 דקות" : "48 שעות";
  const label = scope === "account" ? "הכנת קישור למשפחה" : "הכנת קישור לתלמיד/ה בלבד";
  const who = scope === "account" ? `למשפחה של ${name}` : `ל${name} בלבד`;

  async function issue() {
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const access = await dashboardRequest<{ link: string }>(`/api/students/${encodeURIComponent(code)}/link`, "POST", { scope });
      setLink(access.link);
      setConfirming(false);
      setReveal(false);
      setMessage(`הקישור מוכן ${who}.`);
    } catch {
      setFailure("לא הצלחנו להכין קישור חדש. בדקו שיש לכם גישה לתיק ונסו שוב.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setMessage("הקישור הועתק.");
    } catch {
      setReveal(true);
      setMessage("לא הצלחנו להעתיק. הקישור מוצג בשדה, ואפשר להעתיק אותו ידנית.");
    }
  }

  return (
    <div className="grid gap-2 rounded-xl border border-border p-3 sm:p-4">
      <h3 className="font-bold">{label}</h3>
      <p className="text-sm text-muted-foreground">קישור חד־פעמי לכניסה {who}. תקף ל־{duration}.</p>
      {link ? (
        <div className="flex flex-wrap gap-2">
          <a className={buttonVariants({ variant: "outline" })} href={`https://wa.me/?text=${encodeURIComponent(`כניסה אישית ${who} במאה בקליק:\n${link}\nהקישור תקף ל־${duration} ולכניסה אחת.`)}`} target="_blank" rel="noopener noreferrer">שליחה בוואטסאפ</a>
          <Button type="button" variant="outline" onClick={copy}>העתקת קישור</Button>
          <Button type="button" variant="ghost" onClick={() => setReveal(value => !value)}>{reveal ? "הסתרת הקישור" : "הצגת הקישור"}</Button>
        </div>
      ) : confirming ? (
        <>
          <p className="text-sm">קישורים קודמים שעדיין לא שימשו יפסיקו לעבוד.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={issue}>{busy ? "מכינים…" : "הכנת קישור חדש"}</Button>
            <Button type="button" disabled={busy} variant="outline" onClick={() => setConfirming(false)}>ביטול</Button>
          </div>
        </>
      ) : <div><Button type="button" variant="outline" onClick={() => setConfirming(true)}>{label}</Button></div>}
      {reveal && <input className={textInput} dir="ltr" readOnly value={link} aria-label="קישור לכניסה" onFocus={event => event.target.select()} />}
      {message && <p role="status" className="text-sm">{message}</p>}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
    </div>
  );
}

export function PortalAccess({ detail }: { detail: TutorStudentProfile }) {
  return (
    <section className={panel} aria-labelledby="record-portal">
      <h2 id="record-portal" className="text-xl font-bold">כניסה לדף האישי</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <AccessLink scope="account" name={detail.accountName} code={detail.code} />
        <AccessLink scope="student" name={detail.name} code={detail.code} />
      </div>
    </section>
  );
}

export function RecordProfile({ detail, tutors, owner, progressOnly }: {
  detail: TutorStudentProfile; tutors: TutorBookingSettings[]; owner: boolean; progressOnly?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const path = `/api/students/${encodeURIComponent(detail.code)}`;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const saved = { style: detail.style, notes: detail.notes, goals: detail.goals, progressNote: detail.progressNote };
    const patch = Object.fromEntries(Object.entries(saved).flatMap(([key, value]) => {
      const next = values.get(key);
      return typeof next === "string" && next !== (value ?? "") ? [[key, next]] : [];
    }));
    if (!Object.keys(patch).length) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await dashboardRequest(path, "PATCH", patch);
      setMessage("נשמר.");
      router.refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו לשמור את השינויים. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  async function reassign(id: number, teacherId: number, select: HTMLSelectElement, previous: number | null) {
    if (!teacherId) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await dashboardRequest(`/api/enrollments/${id}`, "PATCH", { teacherId });
      const tutor = tutors.find(entry => entry.id === teacherId);
      setMessage(tutor?.missing.length
        ? "השיבוץ נשמר. כדי שהמשפחה תראה שעות פנויות, צריך להשלים את הגדרות היומן של המורה."
        : "השיבוץ נשמר. שיעורים שכבר נקבעו נשארים כפי שהם.");
      router.refresh();
    } catch (problem) {
      select.value = previous == null ? "" : String(previous);
      setError(problem instanceof Error ? problem.message : "לא הצלחנו לשמור את השיבוץ. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`למחוק את התיק של ${detail.name}?`)) return;
    setBusy(true);
    setError("");
    try {
      await dashboardRequest(path, "DELETE");
      window.location.assign("/app/dashboard");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו למחוק את התיק.");
      setBusy(false);
    }
  }

  return (
    <section className={panel}>
      <h2 className="text-xl font-bold">{progressOnly ? "הערת התקדמות להורים" : "פרופיל"}</h2>
      {!progressOnly && (
        <>
          <dl className="my-3 grid gap-3 sm:grid-cols-3">
            <div><dt className="text-sm text-muted-foreground">הורה / חשבון</dt><dd>{detail.accountName}</dd></div>
            <div><dt className="text-sm text-muted-foreground">טלפון</dt><dd><bdi dir="ltr">{detail.accountPhone || "—"}</bdi></dd></div>
            <div className="break-words"><dt className="text-sm text-muted-foreground">מייל</dt><dd><bdi dir="ltr">{detail.accountEmail || "—"}</bdi></dd></div>
          </dl>
          {owner && detail.enrollments.length > 0 && (
            <fieldset className="my-4 grid gap-2">
              <legend className="font-semibold">שיבוץ מורים</legend>
              {detail.enrollments.map(enrollment => {
                const activeTutorId = tutors.find(tutor => tutor.id === enrollment.teacherId)?.id ?? null;
                return <label key={enrollment.id} className="grid max-w-md gap-1">{enrollment.subject}
                  <select id={`enrollment-tutor-${enrollment.id}`} className={textInput} defaultValue={activeTutorId ?? ""} disabled={busy} onChange={event => reassign(enrollment.id, Number(event.target.value), event.currentTarget, activeTutorId)}>
                    <option value="" disabled>{enrollment.teacherId !== null && activeTutorId === null ? "— מורה שכבר לא פעיל/ה —" : "בחירת מורה"}</option>
                    {tutors.map(tutor => <option key={tutor.id} value={tutor.id}>{tutor.name}{tutor.missing.length ? " (עוד אי אפשר לקבוע שיעורים)" : ""}</option>)}
                  </select>
                </label>;
              })}
            </fieldset>
          )}
        </>
      )}
      <form onSubmit={save} className="mt-3 grid gap-3">
        {progressOnly ? (
          <label className="grid gap-1">הערה שרק ההורים יכולים לקרוא
            <textarea className={textInput} rows={3} name="progressNote" defaultValue={detail.progressNote ?? ""} />
          </label>
        ) : (
          <>
            <label className="grid gap-1">סגנון למידה
              <select className={textInput} name="style" defaultValue={detail.style ?? ""}>
                <option value="">לא נבחר</option>
                {Array.from(new Set([...(detail.style ? [detail.style] : []), "ויזואלי", "שמיעתי", "קינסתטי", "קריאה/כתיבה"])).map(style => (
                  <option key={style}>{style}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">מטרות<textarea className={textInput} rows={3} name="goals" defaultValue={detail.goals ?? ""} /></label>
            <label className="grid gap-1">הערות כלליות<textarea className={textInput} rows={3} name="notes" defaultValue={detail.notes ?? ""} /></label>
          </>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="submit" disabled={busy}>שמירה</Button>
          {!progressOnly && owner && <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={remove}>מחיקת התיק</Button>}
        </div>
      </form>
      {message && <p role="status" className="mt-2">{message}</p>}
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    </section>
  );
}
