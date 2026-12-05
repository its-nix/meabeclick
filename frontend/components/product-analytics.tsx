"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  analyticsPage, analyticsPath, preference, setPreference,
  recordingDocument, trackProduct, trackRageClicks, watchAnalyticsPreference, type AnalyticsPreference,
} from "../../src/lib/product-analytics";

const choices = [
  ["off", "ללא מדידה"],
  ["events", "מדידת פעולות ותקלות"],
  ["replay", "מדידה וגם הקלטה מוסווית ומפת לחיצות בדף הבית"],
] as const;

export function ProductAnalytics({ websiteId }: { websiteId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const path = usePathname();
  const search = useSearchParams();
  const payments = path === "/app/parent" && search.get("v") === "payments";
  const previousPage = useRef<{ path: string; payments: boolean } | null>(null);
  const [selected, setSelected] = useState<AnalyticsPreference>("off");
  const [adult, setAdult] = useState(false);
  const [status, setStatus] = useState("");

  useLayoutEffect(() => {
    const previous = previousPage.current;
    if (previous && previous.path !== path && recordingDocument) {
      location.reload();
      return;
    }
    previousPage.current = { path, payments };
    if (!previous || previous.path !== path) {
      void analyticsPage(websiteId, path, previous === null);
    } else if (payments && !previous.payments) {
      void trackProduct("payment_viewed");
    }
  }, [websiteId, path, payments]);

  useEffect(() => {
    const stopClicks = trackRageClicks();
    const stopPreferences = watchAnalyticsPreference();
    return () => { stopClicks(); stopPreferences(); };
  }, []);

  if (!analyticsPath(path)) return null;

  function show() {
    setSelected(preference());
    setAdult(false);
    setStatus("");
    dialog.current?.showModal();
  }

  function save() {
    if (selected !== "off" && !adult) return;
    const previous = preference();
    if (!setPreference(selected)) {
      setStatus("לא הצלחנו לשמור את ההגדרה בדפדפן הזה");
    } else if (previous !== preference()) {
      location.reload();
    } else {
      setStatus("ההגדרה נשמרה");
    }
  }

  return (
    <footer data-analytics-block className={`mx-auto max-w-2xl px-4 py-4 ${path === "/app/parent" ? "pb-[calc(5rem+env(safe-area-inset-bottom))]" : ""}`}>
      <Button type="button" variant="link" onClick={show}>הגדרות מדידת שימוש</Button>
      <dialog ref={dialog} aria-label="הגדרות מדידת שימוש" className="m-auto w-[min(30rem,calc(100%-2rem))] rounded-xl bg-card p-5 text-foreground backdrop:bg-black/50">
        <fieldset className="grid gap-3">
          <legend className="pb-2 text-lg font-bold">הגדרות מדידת שימוש</legend>
          <p>מדידה עוזרת לנו למצוא בעיות באתר. הבחירה לא משפיעה על השימוש בשירות.</p>
          {choices.map(([value, label]) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="radio" name="analytics-preference" checked={selected === value} onChange={() => setSelected(value)} />
              {label}
            </label>
          ))}
          {selected !== "off" && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="checkbox" checked={adult} onChange={event => setAdult(event.target.checked)} />
              אני בגיר/ה ומשתמש/ת באתר עבור עצמי או כחשבון הורה
            </label>
          )}
          <div className="flex gap-2">
            <Button type="button" onClick={save} disabled={selected !== "off" && !adult}>שמירה</Button>
            <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>סגירה</Button>
          </div>
          {status && <p role="status">{status}</p>}
        </fieldset>
      </dialog>
    </footer>
  );
}
