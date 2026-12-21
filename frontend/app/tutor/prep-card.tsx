"use client";

import { useState } from "react";
import { Copy, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { PrepCard as PrepCardData } from "@/lib/server/prep/lessons";
import { authLink } from "../(auth)/auth-card";
import { CancelLesson } from "./cancel-lesson";
import { TUTOR_PAGES_COPY as P } from "./pages-copy";

const COPIED = "הועתק.";
const COPY_FAILED = "לא הצלחנו להעתיק. פתחו את הפרומפט למטה והעתיקו אותו ידנית.";

/** One upcoming lesson: the ChatGPT Project name and prompt to copy, and the family's files. */
export function PrepCard({ card, when, plan, claimed = false }: { card: PrepCardData; when: string; plan: string; claimed?: boolean }) {
  const [status, setStatus] = useState("");

  async function copy(text: string) {
    setStatus("");
    try {
      await navigator.clipboard.writeText(text);
      setStatus(COPIED);
    } catch {
      setStatus(COPY_FAILED);
    }
  }

  return (
    <Card className="gap-4 py-5">
      <CardHeader className="gap-1">
        <p className="font-semibold">
          <bdi>{card.studentName}</bdi> · {when}
          {claimed && <span className="ms-2 inline-block rounded-full border border-border bg-secondary px-2 text-xs font-bold">{P.claimLabel}</span>}
        </p>
        <p className="text-sm text-muted-foreground">{plan}{card.topic ? <> · <bdi>{card.topic}</bdi></> : null}</p>
        <div className="pt-1"><CancelLesson bookingId={card.bookingId} back="/tutor" /></div>
      </CardHeader>
      <CardContent className="space-y-4">
        <h3 className="text-lg font-bold">הכנה ב־ChatGPT</h3>
        <div>
          <p className="text-sm text-muted-foreground">שם הפרויקט ב־ChatGPT</p>
          <p className="font-semibold"><bdi>{card.projectName}</bdi></p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" type="button" onClick={() => copy(card.projectName)}><Copy aria-hidden="true" />העתקת השם</Button>
          <Button size="sm" type="button" onClick={() => copy(card.prompt)}><Copy aria-hidden="true" />העתקת הפרומפט</Button>
        </div>
        <p aria-live="polite" className="min-h-6 text-sm">{status}</p>
        <details>
          <summary className="cursor-pointer font-semibold">הצגת הפרומפט</summary>
          <textarea readOnly value={card.prompt} rows={12} dir="rtl"
            className="mt-2 w-full border border-input bg-background p-3 text-sm" onFocus={e => e.currentTarget.select()} />
        </details>
        <div>
          <p className="flex items-center gap-2 font-semibold"><Paperclip size={17} aria-hidden="true" className="text-primary" />קבצים מהמשפחה</p>
          {card.files.length === 0
            ? <p className="text-sm text-muted-foreground">המשפחה לא צירפה קבצים.</p>
            : (
              <ul className="space-y-1">
                {card.files.map(f => (
                  <li key={f.id}><a className={authLink} href={`/files/${f.id}`} target="_blank" rel="noopener"><bdi>{f.name}</bdi></a></li>
                ))}
              </ul>
            )}
          {card.files.length > 1 && <a className={authLink} href={`/tutor/bookings/${card.bookingId}/files`}>הורדת כל הקבצים</a>}
        </div>
      </CardContent>
    </Card>
  );
}
