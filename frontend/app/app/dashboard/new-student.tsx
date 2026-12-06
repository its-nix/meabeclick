"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dashboardRequest } from "./dashboard-api";

const levels = ["מתחיל", "בינוני", "מתקדם", "מצטיין"];
const styles = ["ויזואלי", "שמיעתי", "קינסתטי", "קריאה/כתיבה"];
const field = "grid gap-1.5 text-sm font-semibold";
export const textInput = "min-w-0 min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 text-base font-normal";

export function NewStudent({ role }: { role: "owner" | "tutor" }) {
  const router = useRouter();
  const nameInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ name: string; code?: string; warning?: string } | null>(null);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError("");
    const form = new FormData(event.currentTarget);
    const read = (key: string) => String(form.get(key) ?? "").trim();
    const name = read("name");
    if (!name) {
      setError("חסר שם. כתבו את שם התלמיד/ה.");
      event.currentTarget.querySelector<HTMLInputElement>("#ns-name")?.focus();
      return;
    }

    setSaving(true);
    try {
      const result = await dashboardRequest<{ student?: { code: string } }>("/api/students", "POST", {
        name, subject: read("subject"), level: read("level"), email: read("email"), phone: read("phone"),
      });
      const code = result?.student?.code;
      const goals = read("goals");
      const style = read("style");
      let warning: string | undefined;
      if (code && (goals || style)) {
        try {
          await dashboardRequest(`/api/students/${encodeURIComponent(code)}`, "PATCH", {
            ...(goals ? { goals } : {}),
            ...(style ? { style } : {}),
          });
        } catch {
          warning = "התיק נוצר, אבל המטרות או סגנון הלמידה לא נשמרו. אפשר להוסיף אותם בלשונית ״פרופיל״.";
        }
      }
      setCreated({ name, code, warning });
      setOpen(false);
      router.refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו ליצור את התיק. אפשר לנסות שוב.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Dialog.Root open={open} onOpenChange={next => { if (!saving) { setError(""); setOpen(next); } }}>
        <Dialog.Trigger asChild>
          <Button type="button"><Plus aria-hidden="true" /> הוספת תלמיד/ה</Button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/45" />
          <Dialog.Content
            className="fixed inset-0 z-50 m-auto h-fit max-h-[calc(100dvh-1.5rem)] w-[min(29rem,calc(100%-1.5rem))] overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-xl"
            onOpenAutoFocus={event => { event.preventDefault(); nameInput.current?.focus(); }}
            onEscapeKeyDown={event => { if (saving) event.preventDefault(); }}
            onPointerDownOutside={event => { if (saving) event.preventDefault(); }}
          >
            <form className="grid max-h-[calc(100dvh-1.5rem)] grid-rows-[auto_minmax(0,1fr)_auto]" onSubmit={create}>
              <div className="flex items-start justify-between border-b border-border p-4 sm:px-6">
                <div>
                  <Dialog.Title className="text-xl font-bold">הוספת תלמיד/ה</Dialog.Title>
                  <Dialog.Description className="text-sm text-muted-foreground">ניצור תיק חדש. את הקישור האישי למשפחה מכינים מתוך התיק.</Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button disabled={saving} type="button" variant="ghost" size="icon" aria-label="סגירת הוספת תלמיד/ה"><X aria-hidden="true" /></Button>
                </Dialog.Close>
              </div>
              <div className="grid gap-4 overflow-auto px-4 py-5 sm:px-6">
                <label className={field} htmlFor="ns-name">
                  <span>שם התלמיד/ה <span className="font-normal text-muted-foreground">(חובה)</span></span>
                  <input ref={nameInput} id="ns-name" name="name" aria-required="true" aria-invalid={Boolean(error)} aria-describedby={error ? "student-create-error" : undefined} className={textInput} placeholder="שם מלא" autoComplete="name" />
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className={field} htmlFor="ns-subject">מקצוע
                    <input id="ns-subject" name="subject" className={textInput} placeholder="למשל, מתמטיקה" />
                  </label>
                  <label className={field} htmlFor="ns-level">רמה
                    <select id="ns-level" name="level" className={textInput} defaultValue={levels[0]}>
                      {levels.map(level => <option key={level}>{level}</option>)}
                    </select>
                  </label>
                </div>
                <label className={field} htmlFor="ns-email">מייל לחשבון
                  <input id="ns-email" name="email" type="email" autoComplete="email" className={textInput} dir="ltr" aria-describedby="ns-email-hint" />
                  <span id="ns-email-hint" className="font-normal text-muted-foreground">
                    {role === "owner" ? "המייל שאיתו נכנסים לחשבון: של ההורה או של התלמיד/ה. לא חובה." : "אפשר לכתוב מייל של משפחה שכל ילדיה כבר לומדים אצלך. למשפחה חדשה משאירים ריק."}
                  </span>
                </label>
                <label className={field} htmlFor="ns-phone">טלפון
                  <input id="ns-phone" name="phone" type="tel" autoComplete="tel" className={textInput} dir="ltr" />
                </label>
                <details className="rounded-lg border border-border px-3">
                  <summary className="flex min-h-11 cursor-pointer items-center font-semibold">מטרות וסגנון למידה</summary>
                  <div className="grid gap-3 pb-4">
                    <label className={field} htmlFor="ns-style">סגנון למידה
                      <select id="ns-style" name="style" className={textInput} defaultValue="">
                        <option value="">לא נבחר</option>
                        {styles.map(style => <option key={style}>{style}</option>)}
                      </select>
                    </label>
                    <label className={field} htmlFor="ns-goals">מטרות
                      <textarea id="ns-goals" name="goals" className={textInput} placeholder="מה נרצה להשיג יחד?" />
                    </label>
                  </div>
                </details>
                {error && <p role="alert" id="student-create-error" className="text-sm font-medium text-destructive">{error}</p>}
              </div>
              <div className="flex justify-end gap-2 border-t border-border p-4 sm:px-6">
                <Dialog.Close asChild><Button type="button" variant="outline" disabled={saving}>ביטול</Button></Dialog.Close>
                <Button type="submit" disabled={saving}>{saving ? "מוסיפים…" : "הוספת תלמיד/ה"}</Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {created && (
        <div role="status" className="basis-full rounded-xl border border-border bg-card p-3">
          <p>התיק של {created.name} נוצר. את הקישור האישי למשפחה מכינים מתוך התיק.</p>
          {created.warning && <p className="text-destructive">{created.warning}</p>}
          {created.code && <a className="inline-flex min-h-11 items-center font-semibold text-primary underline" href={`/app/students/${encodeURIComponent(created.code)}`}>פתיחת התיק</a>}
        </div>
      )}
    </>
  );
}
