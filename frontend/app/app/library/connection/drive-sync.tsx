"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { DriveSyncData } from "../../../../../src/lib/frontend-tutor-contract";
import { staffPanel } from "../../dashboard/staff-ui";
import { safeHttpsUrl } from "@/lib/safe-url";

const stages: Record<string, string> = {
  archiving: "מאמתים את הארכיון ומכינים את מרחב ההוראה…",
  reading: "קוראים את חומרי הלמידה…",
  profiles: "מעדכנים את תיקי התלמידים…",
  index: "מעדכנים את גיליון הרישום…",
};

const timestamp = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", dateStyle: "medium", timeStyle: "short" });

export function DriveSync({ initial }: { initial: DriveSyncData }) {
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const running = status.phase === "running";

  useEffect(() => {
    if (!running || busy) return;
    const controller = new AbortController();
    let refreshing = false;
    const timer = window.setInterval(async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await fetch("/api/central-drive", { signal: controller.signal });
        if (!response.ok) throw new Error();
        const result: DriveSyncData = await response.json();
        if (!controller.signal.aborted) {
          setStatus(result);
          setIssue("");
        }
      } catch {
        if (!controller.signal.aborted) setIssue("מצב הסנכרון לא התעדכן. רעננו את הדף כדי לבדוק שוב.");
      } finally {
        refreshing = false;
      }
    }, 2500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [busy, running]);

  async function sync(action: "sync" | "pause" | "resume") {
    if (busy) return;
    setBusy(true);
    setIssue("");
    try {
      const response = await fetch("/api/central-drive", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      const result = await response.json() as DriveSyncData;
      if (!response.ok) {
        setIssue(result.message ?? "הפעולה לא הושלמה. אפשר לנסות שוב.");
        return;
      }
      setStatus(result);
    } catch {
      setIssue("הפעולה לא הושלמה. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  const state = !status.connected ? "ממתין לחיבור" : !status.enabled ? "מושהה" :
    running ? "מסנכרנים…" : status.phase === "failed" ? "נדרשת בדיקה" : status.lastSuccess ? "מעודכן" : "מוכן לסנכרון";

  return (
    <section className={staffPanel + " grid gap-3"} aria-labelledby="drive-sync-heading" data-central-drive>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="drive-sync-heading" className="text-xl font-semibold">האחסון המרכזי ב־Google Drive</h2>
        <p role="status" className="text-sm font-semibold text-primary">{state}</p>
      </div>
      {status.account && <p><bdi dir="ltr">{status.account}</bdi></p>}
      {running ? <>
        <p role="status">{stages[status.stage ?? ""] ?? (status.total ? `${status.done} מתוך ${status.total} קבצים נבדקו` : "מתחברים לתיקייה המרכזית…")}</p>
        {status.total > 0 && <progress className="w-full accent-primary" value={status.done} max={status.total} aria-label="התקדמות סנכרון הקבצים" />}
      </> : status.lastSuccess ? <p>סנכרון מלא אחרון <bdi>{timestamp.format(new Date(status.lastSuccess))}</bdi>{status.phase === "complete" && ` · ${status.uploaded} קבצים חדשים, ${status.reused} ללא שינוי.`}</p> :
        status.connected && <p>הסנכרון הראשון יעתיק גם את החומרים שכבר קיימים באתר. אפשר להמשיך לעבוד בזמן הזה.</p>}
      {(issue || status.message) && <p role="alert" className="text-destructive">{issue || status.message}</p>}
      <div className="flex flex-wrap gap-2">
        {!status.connected && <Button asChild><a href="/app/library/connection">חיבור האחסון עם Google</a></Button>}
        {status.connected && (status.enabled ? <>
          <Button variant="outline" disabled={busy || running} onClick={() => void sync("sync")}>{status.phase === "failed" ? "לנסות שוב" : "סנכרון עכשיו"}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => void sync("pause")}>השהיית הסנכרון</Button>
        </> : <Button disabled={busy} onClick={() => void sync("resume")}>{status.lastSuccess ? "המשך סנכרון אוטומטי" : "הפעלת סנכרון אוטומטי"}</Button>)}
        {status.indexUrl && <Button asChild variant="outline"><a href={safeHttpsUrl(status.indexUrl)} target="_blank" rel="noopener noreferrer">פתיחת רישום הלמידה</a></Button>}
        {status.folderUrl && <Button asChild variant="ghost"><a href={safeHttpsUrl(status.folderUrl)} target="_blank" rel="noopener noreferrer">התיקייה המרכזית</a></Button>}
      </div>
      <p className="text-sm text-muted-foreground">תיקי התלמידים נשארים לעריכה חופשית ב־Docs. לשוניות האתר מתעדכנות ב־Sheets.</p>
    </section>
  );
}
