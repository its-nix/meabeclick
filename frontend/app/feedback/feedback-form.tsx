"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

const MESSAGE_MAX = 2000;
// The route counts characters (an emoji is one), so the page does too; the
// textarea's own maxLength counts UTF-16 units and would cut emoji messages short.
const countChars = (text: string) => Array.from(text).length;
const field = "block min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const label = "block text-base font-semibold";

type Outcome = "idle" | "sent" | "rate" | "error";

/**
 * The page switches on the HTTP status only, never on the error text:
 * 200 is the thank-you (the route also answers 200 when GitHub is down and to
 * a filled honeypot), 429 is the rate limit, anything else - and a thrown
 * fetch - is a retry message that keeps the visitor's text. The client
 * enforces the same limits as the route (2000 characters, not blank) so a
 * message the route would refuse is never sent.
 */
export function FeedbackForm({ initialPage }: { initialPage: string }) {
  const [message, setMessage] = useState("");
  const [pagePath, setPagePath] = useState(initialPage);
  const [hpField, setHpField] = useState("");
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>("idle");

  const used = countChars(message);
  const tooLong = used > MESSAGE_MAX;
  // Over the limit the text is kept (never silently cut) and sending waits
  // until the visitor shortens it.
  const canSend = !sending && !tooLong && message.trim().length > 0;

  function changeMessage(event: ChangeEvent<HTMLTextAreaElement>) {
    setMessage(event.target.value);
  }
  function changePage(event: ChangeEvent<HTMLInputElement>) {
    setPagePath(event.target.value);
  }
  function changeHoneypot(event: ChangeEvent<HTMLInputElement>) {
    setHpField(event.target.value);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    setSending(true);
    setOutcome("idle");
    try {
      const path = pagePath.trim();
      const sentMessage = message;
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          page: path.startsWith("/") ? path : undefined,
          hp_field: hpField,
        }),
      });
      if (response.status === 200) {
        setOutcome("sent");
        // Keep anything typed while the request was in flight.
        setMessage((current) => (current === sentMessage ? "" : current));
      } else if (response.status === 429) {
        setOutcome("rate");
      } else {
        setOutcome("error");
      }
    } catch {
      setOutcome("error");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 grid gap-5">
      <div className="grid gap-1.5">
        <label htmlFor="feedback-message" className={label}>ההודעה</label>
        <textarea
          id="feedback-message"
          name="message"
          rows={7}
          maxLength={MESSAGE_MAX * 2}
          dir="auto"
          required
          aria-describedby="feedback-count"
          value={message}
          onChange={changeMessage}
          className={`${field} resize-y leading-relaxed`}
        />
        <div id="feedback-count" className={tooLong ? "text-sm font-semibold text-destructive" : "text-sm text-muted-foreground"}>
          <bdi>{used}</bdi> מתוך <bdi>{MESSAGE_MAX}</bdi>{tooLong ? " — ההודעה ארוכה מדי, צריך לקצר אותה כדי לשלוח" : ""}
        </div>
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="feedback-page" className={label}>
          באיזה עמוד זה קרה? <span className="font-normal text-muted-foreground">(לא חובה)</span>
        </label>
        <input
          id="feedback-page"
          name="page"
          type="text"
          dir="ltr"
          maxLength={200}
          placeholder="/booking"
          autoComplete="off"
          value={pagePath}
          onChange={changePage}
          className={field}
        />
      </div>

      {/* Honeypot: hidden from sight, keyboard and screen readers. A bot that
          fills every field fills this one and the route drops the message. It
          is clipped in place, not display:none (bots skip those) and not moved
          off-screen (in RTL that adds a sideways scroll). The name is not
          "website" or "url": browsers autofill those and would silently drop a
          real visitor's message. */}
      <div aria-hidden="true" className="pointer-events-none absolute size-px overflow-hidden opacity-0 [clip-path:inset(50%)]">
        <label htmlFor="feedback-hp-field">השאירו את השדה הזה ריק</label>
        <input
          id="feedback-hp-field"
          name="hp_field"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={hpField}
          onChange={changeHoneypot}
        />
      </div>

      <Button type="submit" size="lg" disabled={!canSend} className="w-full">
        {sending ? "שולחים…" : "שליחת המשוב"}
      </Button>

      <div role="status" className="min-h-6 font-semibold leading-relaxed">
        {outcome === "sent" && <span className="text-primary">תודה! קיבלנו את ההודעה.</span>}
        {outcome === "rate" && <span className="text-destructive">שלחתם הרבה הודעות בזמן קצר. ההודעה נשארה כאן, נסו שוב מאוחר יותר.</span>}
        {outcome === "error" && <span className="text-destructive">לא הצלחנו לשלוח את ההודעה. היא נשארה כאן, אפשר לנסות שוב בעוד רגע.</span>}
      </div>
    </form>
  );
}
