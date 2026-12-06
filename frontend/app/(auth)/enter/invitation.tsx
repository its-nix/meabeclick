"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { InvitationPreview, InvitationRedemption } from "../../../../src/lib/frontend-auth-contract";
import { AuthCard, authLink, fieldClass } from "../auth-card";
import { GoogleSignIn } from "../google-sign-in";
import { TUTOR_PHONE } from "../../../../src/lib/contact";

const expired = "הקישור כבר לא תקף. כתבו לנו ונשלח לכם קישור חדש.";

function safeDestination(path: string | null) {
  return path === "/app/parent" || path?.startsWith("/app/student?s=") ? path : null;
}

export function Invitation({ googleEnabled }: { googleEnabled: boolean }) {
  const token = useRef<string | null>(null);
  const started = useRef(false);
  const [busy, setBusy] = useState(true);
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const [switchDevice, setSwitchDevice] = useState(false);
  const [copyResult, setCopyResult] = useState<"copied" | "manual" | null>(null);

  async function requestInvitation(action: "inspect" | "redeem") {
    if (!token.current) {
      setError({ message: expired, retry: false });
      setBusy(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/access/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.current }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        setError({ message: expired, retry: false });
        return;
      }
      if (action === "inspect") {
        setPreview(await response.json() as InvitationPreview);
      } else {
        token.current = null;
        const body = await response.json() as InvitationRedemption;
        const destination = safeDestination(body.destination);
        location.replace(destination ?? "/portal");
      }
    } catch {
      setError({ message: "לא הצלחנו לפתוח את ההזמנה. בדקו שיש אינטרנט ונסו שוב.", retry: Boolean(token.current) });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    token.current = location.hash.slice(1);
    history.replaceState(history.state, "", location.pathname + location.search);
    void requestInvitation("inspect");
  }, []);

  function invitationUrl() {
    return `${location.origin}/enter#${token.current}`;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(invitationUrl());
      setCopyResult("copied");
    } catch {
      setCopyResult("manual");
    }
  }

  const destination = safeDestination(preview?.previewDestination ?? null);
  return (
    <AuthCard title={preview?.studentName ? `הדף של ${preview.studentName}` : "כניסה לדף האישי"}>
      {!error && <p className="text-muted-foreground">ההזמנה פותחת את הדף הקיים, עם כל מה שכבר יש בו.</p>}
      {error ? (
        <div className="space-y-3">
          <p role="alert" className="text-destructive">{error.message}</p>
          {error.retry && <Button onClick={() => void requestInvitation(preview ? "redeem" : "inspect")}>לנסות שוב</Button>}
          <a className={authLink} href={`https://wa.me/${TUTOR_PHONE}`} target="_blank" rel="noopener">כתבו לנו בוואטסאפ</a>
          <a className={authLink} href="/portal">לדף הכניסה</a>
        </div>
      ) : !preview ? (
        <p role="status">פותחים את ההזמנה…</p>
      ) : destination && !switchDevice ? (
        <div className="space-y-3">
          <p>המכשיר הזה כבר מחובר כהורה. אפשר לצפות בדף בלי להתנתק.</p>
          <Button asChild className="w-full"><a href={destination}>צפייה בדף שהתלמיד/ה רואה</a></Button>
          <Button className="w-full whitespace-normal" variant="outline" onClick={copy}>העתקת ההזמנה למכשיר של הילד/ה</Button>
          <Button className="w-full whitespace-normal" variant="ghost" onClick={() => setSwitchDevice(true)}>זה המכשיר של הילד/ה: החלפת כניסה</Button>
        </div>
      ) : (
        <div className="space-y-3">
          {googleEnabled && <>
            <GoogleSignIn token={token.current ?? undefined} disabled={busy} label="חיבור וכניסה עם Google" />
            <p className="text-sm text-muted-foreground">
              {preview.kind === "student" ? "בחרו את חשבון Google של התלמיד/ה. בפעם הבאה נכנסים איתו מכל מכשיר." : "בפעם הבאה נכנסים עם אותו חשבון Google, מכל מכשיר."}
            </p>
          </>}
          <Button className="w-full" variant={googleEnabled ? "outline" : "default"} disabled={busy} onClick={() => void requestInvitation("redeem")}>
            {busy ? "נכנסים…" : googleEnabled ? "כניסה במכשיר הזה בלי Google" : "כניסה לדף האישי"}
          </Button>
        </div>
      )}
      {preview && token.current && !error && <details className="rounded-xl border border-border p-3 text-sm">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">הקישור נפתח בתוך WhatsApp?</summary>
        <p>אם Google לא נפתח, העתיקו את הקישור ופתחו אותו ב־Safari או ב־Chrome.</p>
        <Button variant="ghost" className="mt-2" onClick={copy}>העתקת הקישור לדפדפן</Button>
      </details>}
      {copyResult === "copied" && <p role="status">הקישור הועתק. אפשר לפתוח אותו בדפדפן או במכשיר אחר.</p>}
      {copyResult === "manual" && token.current && <label className="block text-sm">הקישור להעתקה
        <input className={fieldClass} dir="ltr" readOnly value={invitationUrl()} onFocus={event => event.currentTarget.select()} />
      </label>}
    </AuthCard>
  );
}
