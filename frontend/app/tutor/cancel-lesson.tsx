"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CANCEL_ERRORS, TUTOR_PAGES_COPY as P } from "./pages-copy";

/**
 * "ביטול השיעור" on a lesson row: it opens an inline confirm, and "כן, לבטל" posts a plain form. The route answers
 * 303 back to `back` (a /tutor page) with ?cancelled=1|paid|claimed (plus &calendar=failed) or ?error=<refusal>.
 */
export function CancelLesson({ bookingId, back }: { bookingId: number; back: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);

  useEffect(() => {
    if (!open && closed.current) trigger.current?.focus();
  }, [open]);

  if (!open) {
    return <Button ref={trigger} size="sm" variant="outline" type="button" onClick={() => setOpen(true)}>{P.cancelButton}</Button>;
  }
  return (
    <form method="post" action={`/tutor/bookings/${bookingId}/cancel`} className="space-y-2 rounded-xl border border-border p-3">
      <input type="hidden" name="back" value={back} />
      <p className="font-semibold">{P.cancelConfirm}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="destructive" type="submit">{P.cancelYes}</Button>
        <Button size="sm" variant="outline" type="button" autoFocus onClick={() => { closed.current = true; setOpen(false); }}>{P.cancelNo}</Button>
      </div>
    </form>
  );
}

/** The line a cancel leaves on the page it went back to. */
export function CancelResult({ q }: { q: Record<string, string | string[] | undefined> }) {
  if (q.cancelled === "1" || q.cancelled === "paid" || q.cancelled === "claimed") {
    const line = q.cancelled === "paid" ? P.cancelledPaid : q.cancelled === "claimed" ? P.cancelledClaimed : P.cancelled;
    return (
      <div role="status" className="space-y-1">
        <p className="font-semibold">{line}</p>
        {q.calendar === "failed" && <p className="font-semibold text-destructive">{P.cancelCalendarFailed}</p>}
      </div>
    );
  }
  if (typeof q.error === "string" && Object.hasOwn(CANCEL_ERRORS, q.error)) {
    return <p role="status" className="font-semibold text-destructive">{CANCEL_ERRORS[q.error as keyof typeof CANCEL_ERRORS]}</p>;
  }
  return null;
}
