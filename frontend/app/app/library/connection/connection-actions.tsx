"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { DriveConnectionAction, DriveConnectionActionResult } from "../../../../../src/lib/frontend-tutor-contract";

const connectionPath = "/app/library/connection";
const fallbackMessage = "הפעולה לא הושלמה. אפשר לנסות שוב.";

export function ConnectionActions({ canVerify }: { canVerify: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<DriveConnectionAction | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    function resetRestoredPage(event: PageTransitionEvent) {
      if (!event.persisted) return;
      setPending(null);
      setMessage("");
    }
    window.addEventListener("pageshow", resetRestoredPage);
    return () => window.removeEventListener("pageshow", resetRestoredPage);
  }, []);

  async function submit(action: DriveConnectionAction) {
    if (pending) return;
    setPending(action);
    setMessage("");
    try {
      const response = await fetch(`/api/frontend/library/connection?action=${action}`, {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (response.status === 401) {
        window.location.assign(`/login?next=${encodeURIComponent(connectionPath)}`);
        return;
      }

      const result: DriveConnectionActionResult = await response.json();
      if (!response.ok) {
        const isActionFailure = response.status === 429 || response.status === 503;
        setMessage(isActionFailure && "message" in result ? result.message : fallbackMessage);
        if (isActionFailure && action === "verify") router.refresh();
        setPending(null);
        return;
      }
      if ("destination" in result) {
        if (action === "verify" && result.destination === connectionPath) {
          window.location.assign(connectionPath);
          return;
        }
        if (action === "connect" && new URL(result.destination).origin === "https://accounts.google.com") {
          window.location.assign(result.destination);
          return;
        }
      }
      setMessage(fallbackMessage);
    } catch {
      setMessage(fallbackMessage);
    }
    setPending(null);
  }

  return <>
    <div className="flex flex-wrap gap-2" aria-busy={pending !== null}>
      <Button type="button" disabled={pending !== null} onClick={() => void submit("connect")}>
        {pending === "connect" ? "מתחברים ל־Google…" : canVerify ? "חיבור מחדש עם Google" : "חיבור עם Google"}
      </Button>
      {canVerify && <Button type="button" variant="outline" disabled={pending !== null} onClick={() => void submit("verify")}>
        {pending === "verify" ? "בודקים את החיבור…" : "בדיקת החיבור עכשיו"}
      </Button>}
    </div>
    {message && <p role="alert" className="text-destructive">{message}</p>}
  </>;
}
