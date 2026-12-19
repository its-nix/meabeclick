"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";
import { HydrationNotice } from "@/components/hydration-notice";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "../../../lib/shared/dates";
import type { TutorDashboardPreparation } from "../../../../src/lib/tutor-dashboard-frontend";
import { DashboardRequestError, dashboardRequest } from "./dashboard-api";
import { textInput } from "./new-student";
import { staffPanel } from "./staff-ui";
import { safeHttpsUrl } from "@/lib/safe-url";

const statusLabels: Record<string, string> = {
  queued: "בתור להכנה",
  preparing: "בהכנה",
  review: "טיוטה לבדיקה, עוד לא אושרה",
  failed: "ההכנה נכשלה",
  cancelled: "השיעור בוטל",
  "needs-preparation": "נדרשת הכנת מורה",
};

function PreparationForm({ preparation, retry = false }: { preparation: TutorDashboardPreparation; retry?: boolean }) {
  const router = useRouter();
  const [request, setRequest] = useState(preparation.brief?.request ?? "");
  const [knowledge, setKnowledge] = useState(preparation.brief?.priorKnowledge ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [expired, setExpired] = useState(false);
  // Until hydration the fields cannot update the form state, so they stay locked.
  const locked = !useHydrated();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!retry && (!confirmed || request.trim().length < 3 || knowledge.trim().length < 3))) return;
    setBusy(true);
    setMessage("");
    setExpired(false);
    try {
      const studentId = preparation.studentId;
      const body = retry ? { studentId, retryPreparation: true } : { studentId, preparation: { request, priorKnowledge: knowledge } };
      await dashboardRequest(`/api/native-lessons/${preparation.bookingId}`, "POST", body);
      setConfirmed(false);
      setMessage("בקשת ההכנה נשמרה. מצב הטיוטה יתעדכן כאן אוטומטית.");
      router.refresh();
    } catch (problem) {
      setMessage(problem instanceof Error ? problem.message : "לא הצלחנו לשמור את הבקשה. אפשר לנסות שוב.");
      setExpired(problem instanceof DashboardRequestError && problem.status === 401);
    } finally {
      setBusy(false);
    }
  }

  if (retry) return (
    <form className="mt-2" onSubmit={submit}>
      <Button type="submit" disabled={busy}>{busy ? "שומרים…" : "לנסות שוב"}</Button>
      {message && <p role="status">{message}</p>}
    </form>
  );

  return (
    <details className="mt-2 rounded-lg border border-border px-3">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">בקשת טיוטה לשיעור</summary>
      <form className="grid gap-3 pb-4" onSubmit={submit}>
        <HydrationNotice locked={locked} />
        <p className="text-sm text-muted-foreground">
          נכין טיוטת מצגת, שיעורי בית ומשחקים לפי מקצוע <bdi>{preparation.brief?.subject}</bdi>, רמה <bdi>{preparation.brief?.level}</bdi> ומשך <bdi>{preparation.brief?.durationMin}</bdi> דקות מההזמנה. הטיוטה נשארת פרטית עד שתיבדק ותאושר.
        </p>
        <label className="grid gap-1">
          מה מטרת השיעור?
          <textarea aria-describedby={`preparation-goal-${preparation.bookingId}`} readOnly={preparation.hasGenerated} disabled={locked} maxLength={1500} value={request} onChange={event => setRequest(event.target.value)} className={textInput} />
        </label>
        <p id={`preparation-goal-${preparation.bookingId}`} className="text-sm text-muted-foreground">נושא אחד או יותר מתכנית הלימודים, למשל: משוואות ממעלה ראשונה.</p>
        <label className="grid gap-1">
          מה כבר ברור ואיפה נתקעים?
          <textarea aria-describedby={`preparation-knowledge-${preparation.bookingId}`} readOnly={preparation.hasGenerated} disabled={locked} maxLength={1500} value={knowledge} onChange={event => setKnowledge(event.target.value)} className={textInput} />
        </label>
        <p id={`preparation-knowledge-${preparation.bookingId}`} className="text-sm text-muted-foreground">למשל: לא נבדק, או: מבין שברים ומתקשה באחוזים.</p>
        <label className="flex min-h-11 items-start gap-2 py-2">
          <input type="checkbox" className="mt-1 size-5 shrink-0" checked={confirmed} disabled={locked} onChange={event => setConfirmed(event.target.checked)} />
          <span>בדקתי שהמקצוע, הרמה והמשך מתאימים לשיעור. תיארתי את הידע הקודם לפי מה שידוע לי. אני מבקש/ת טיוטה פרטית לבדיקה.</span>
        </label>
        <div><Button type="submit" disabled={!confirmed || busy || request.trim().length < 3 || knowledge.trim().length < 3}>
          {busy ? "שומרים…" : preparation.hasGenerated ? "לשמור את הטיוטה שוב" : "הכנת טיוטה לבדיקה"}
        </Button></div>
        {/* Present before it has text, so screen readers announce the first answer too. */}
        <p role="status" className="empty:-mt-3">{message}</p>
        {expired && <a className="inline-flex min-h-11 items-center text-primary underline" href="/login?next=/app/dashboard">להתחברות</a>}
      </form>
    </details>
  );
}

export function Preparations({ items, authoring, reviewId }: {
  items: TutorDashboardPreparation[];
  authoring: boolean;
  reviewId?: string;
}) {
  const router = useRouter();
  const processing = items.some(item => item.state === "queued" || item.state === "preparing");

  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [processing, router]);

  if (!items.length) return null;

  return (
    <section className={staffPanel} aria-labelledby="native-preparations">
      <h2 id="native-preparations" className="text-xl font-bold">הכנת שיעורים</h2>
      <ul className="mt-3 divide-y divide-border">
        {items.map(preparation => (
          <li key={preparation.bookingId} className="py-3">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <strong>{preparation.studentName}</strong>
              <bdi className="text-sm text-muted-foreground">{formatDateTime(preparation.start)}</bdi>
              <span className="rounded-md bg-secondary px-2.5 py-0.5 text-sm leading-snug font-semibold text-primary">{statusLabels[preparation.state] ?? preparation.state}</span>
            </div>
            {(preparation.error || preparation.reason) && <p className="mt-1 text-sm text-muted-foreground">{preparation.error ?? preparation.reason} {preparation.nextStep}</p>}
            {preparation.validationFindings.length > 0 && (
              <details className="mt-2 px-2">
                <summary className="min-h-11 cursor-pointer py-2 font-semibold">מה צריך לתקן בטיוטה?</summary>
                <ul className="list-disc space-y-2 ps-5">
                  {preparation.validationFindings.map((finding, index) => <li key={index}>{finding.issue} {finding.requestedChange}</li>)}
                </ul>
              </details>
            )}
            {preparation.authoringRejections?.length > 0 && (
              <details className="mt-2 px-2">
                <summary className="min-h-11 cursor-pointer py-2 font-semibold">פרטי ניסיונות היצירה שנדחו</summary>
                <ul className="list-disc space-y-2 ps-5">
                  {preparation.authoringRejections.map(rejection => (
                    <li key={rejection.phase + rejection.attempt} className="wrap-anywhere">
                      {rejection.phase === "initial" ? "יצירה" : "תיקון בעקבות בדיקה"} · ניסיון {rejection.attempt} · <bdi>{rejection.model}</bdi> · <bdi>{rejection.cliVersion}</bdi> · <bdi>{rejection.elapsedMs} ms</bdi>
                      {rejection.diagnostic.kind === "lesson_contract" ? (
                        <ul className="list-disc ps-5">
                          {rejection.diagnostic.violations.map(finding => (
                            <li key={JSON.stringify(finding)}><bdi><code>{finding.rule}</code> · <code>{finding.path}</code></bdi> · <bdi>{finding.reason}</bdi></li>
                          ))}
                        </ul>
                      ) : <p><bdi><code>{rejection.diagnostic.kind}</code> · <code>{rejection.diagnostic.path}</code> · {rejection.diagnostic.reason}</bdi></p>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {preparation.canRetry && authoring && <PreparationForm preparation={preparation} retry />}
            {preparation.canBind && authoring && <PreparationForm preparation={preparation} />}
            <div className="flex flex-wrap gap-3">
              {preparation.links?.slides && <a className="inline-flex min-h-11 items-center text-primary underline" href={safeHttpsUrl(preparation.links.slides.url)} target="_blank" rel="noopener noreferrer">מצגת והערות למורה</a>}
              {preparation.links?.homework && <a className="inline-flex min-h-11 items-center text-primary underline" href={safeHttpsUrl(preparation.links.homework.url)} target="_blank" rel="noopener noreferrer">שיעורי בית לבדיקה</a>}
            </div>
          </li>
        ))}
      </ul>
      {reviewId && <a className="inline-flex min-h-11 items-center text-primary underline" href={`https://drive.google.com/drive/folders/${encodeURIComponent(reviewId)}`} target="_blank" rel="noopener noreferrer">פתיחת טיוטות לבדיקה ב־Drive</a>}
    </section>
  );
}
