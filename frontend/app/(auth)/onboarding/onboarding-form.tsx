"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { fieldClass } from "../auth-card";

const draftKey = "maab-booking-google-draft";
const levels = ["כיתה ז", "כיתה ח", "כיתה ט", "כיתה י", "כיתה יא", "כיתה יב", "השלמת בגרויות", "אחר"];
type Role = "" | "learner" | "parent";

function bookingDraft(): Record<string, unknown> | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
    return typeof draft?.at === "number" && Date.now() - draft.at < 30 * 60_000 ? draft : null;
  } catch {
    return null;
  }
}

export function OnboardingForm({ googleName }: { googleName: string }) {
  const [role, setRole] = useState<Role>("");
  const [name, setName] = useState("");
  const [level, setLevel] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const draft = bookingDraft();
    if (!draft) return;
    if (typeof draft.isSelf === "boolean") setRole(draft.isSelf ? "learner" : "parent");
    if (typeof draft.name === "string") setName(draft.name.slice(0, 100));
    if (typeof draft.level === "string") setLevel(draft.level.slice(0, 60));
  }, []);

  return (
    <form method="POST" action="/onboarding" className="space-y-4" onSubmit={() => {
      try {
        const draft = bookingDraft();
        if (draft) sessionStorage.setItem(draftKey, JSON.stringify({ ...draft, name, level, isSelf: role === "learner" }));
      } catch {
        // Browsers can block optional draft storage.
      }
      setBusy(true);
    }}>
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="mb-2 font-semibold">למי פותחים דף?</legend>
        {([["learner", "אני לומד/ת"], ["parent", "לילד/ה שלי"]] as const).map(([value, label]) =>
          <label key={value} className="flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-input px-3 has-checked:bg-secondary">
            <input type="radio" name="role" value={value} checked={role === value} required onChange={() => {
              setRole(value);
              setName(value === "learner" ? googleName : "");
            }} />
            {label}
          </label>,
        )}
      </fieldset>
      {role && <>
        <label className="block"> {role === "learner" ? "השם שלך" : "שם הילד/ה"}
          <input className={fieldClass} name="name" value={name} onChange={event => setName(event.target.value)} autoComplete={role === "learner" ? "name" : "off"} maxLength={100} required />
        </label>
        <label className="block">כיתה או רמה
          <select className={fieldClass} name="level" value={level} onChange={event => setLevel(event.target.value)} required>
            <option value="" disabled>בחירה</option>
            {level && !levels.includes(level) && <option>{level}</option>}
            {levels.map(item => <option key={item}>{item}</option>)}
          </select>
        </label>
        <p className="text-sm text-muted-foreground">{role === "learner" ? "הדף שלך נפתח ישירות. אין צורך בחשבון של הורה." : "אחרי פתיחת הדף תוכלו לשלוח לילד/ה הזמנה בוואטסאפ."}</p>
      </>}
      <Button size="lg" type="submit" className="w-full" disabled={busy || !role}>{busy ? "מכינים את הדף…" : "פתיחת הדף האישי"}</Button>
    </form>
  );
}
