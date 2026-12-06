"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { safeNext } from "../../../../src/lib/safe-next";
import { fieldClass } from "../auth-card";

export function PasswordForm({ destination }: { destination: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!input.current?.value || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: input.current.value }),
      });
      if (response.ok) {
        location.assign(safeNext(destination, location.origin));
        return;
      }
      const body = await response.json().catch(() => null);
      setError(body?.error || "סיסמה שגויה");
    } catch {
      setError("אין חיבור כרגע. נסו שוב בעוד רגע.");
    } finally {
      setBusy(false);
      if (input.current) {
        input.current.value = "";
        input.current.focus();
      }
    }
  }

  return (
    <form className="space-y-3" onSubmit={signIn}>
      <label className="block font-medium" htmlFor="tutor-password">סיסמה</label>
      <input className={fieldClass} dir="ltr" ref={input} id="tutor-password" type="password" autoComplete="current-password" required />
      <Button className="w-full" type="submit" disabled={busy}>{busy ? "נכנסים…" : "כניסה"}</Button>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </form>
  );
}
