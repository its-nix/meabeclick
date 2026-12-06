"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  buildImportPayload, computeImportCandidates, type ImportCandidate, type LocalStudentProfile, type RosterEntry,
} from "../../../../src/lib/import-candidates";
import { dashboardRequest } from "./dashboard-api";
import { staffPanel } from "./staff-ui";

const storageKey = "tutor_dashboard_v2";
type StoredProfiles = { students?: LocalStudentProfile[]; importedProfilesAt?: string };
type ImportResult = { code: string; result: string; fields?: string[] };

function readStoredProfiles(): StoredProfiles | null {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) as StoredProfiles : null;
  } catch {
    return null;
  }
}

export function ProfileImport({ roster }: { roster: RosterEntry[] }) {
  const [rows, setRows] = useState<ImportCandidate[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [alreadyImported, setAlreadyImported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const saved = readStoredProfiles();
    if (!Array.isArray(saved?.students)) return;
    const profiles = saved.students.filter(student => student && typeof student.name === "string");
    setRows(computeImportCandidates(profiles, roster));
    setAlreadyImported(Boolean(saved.importedProfilesAt));
  }, [roster]);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const entries = buildImportPayload(rows.filter((_, index) => selected.has(index)));
      const payload = await dashboardRequest<{ results: ImportResult[] }>("/api/students/import-local", "POST", { entries });
      setResults(payload.results);
      setSelected(new Set());
      try {
        const saved = readStoredProfiles();
        if (saved) localStorage.setItem(storageKey, JSON.stringify({ ...saved, importedProfilesAt: new Date().toISOString() }));
      } catch {
        // Server import already completed. Browser storage is only a reminder flag.
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "לא הצלחנו להעביר את הכרטיסים. אפשר לנסות שוב.");
    } finally {
      setBusy(false);
    }
  }

  if (!rows.length) return null;
  return (
    <details className={staffPanel}>
      <summary className="min-h-11 cursor-pointer py-2 text-lg font-bold">מידע שמור בדפדפן</summary>
      <p className="text-sm text-muted-foreground">בדקו את ההתאמה לפני בחירה והעברה. רק מידע שתבחרו לשלוח יישמר בתיקי התלמידים.</p>
      {alreadyImported && <p className="mt-2 text-sm text-muted-foreground">כבר בוצעה העברה מהדפדפן הזה. העברה נוספת עשויה להחליף עדכונים שנשמרו מאז.</p>}
      <ul className="my-3 divide-y divide-border">
        {rows.map((row, index) => {
          const result = results?.find(entry => entry.code === row.code);
          return (
            <li key={`${row.localName}-${index}`} className="py-3">
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" className="size-5" checked={selected.has(index)} disabled={row.status !== "matched" || busy} onChange={event => {
                  const checked = event.target.checked;
                  setSelected(previous => {
                    const next = new Set(previous);
                    if (checked) next.add(index);
                    else next.delete(index);
                    return next;
                  });
                }} />
                <strong>{row.localName}</strong>
                <span className="text-sm text-muted-foreground">
                  {row.status === "matched" ? `תיק תואם: ${row.matchName}` : row.status === "ambiguous" ? "יש יותר מתיק אחד בשם הזה" : "לא נמצא תיק תואם"}
                </span>
              </label>
              <dl className="grid gap-2 break-words ps-7 text-sm sm:grid-cols-2">
                {row.goals && <div><dt className="font-semibold">מטרות</dt><dd>{row.goals}</dd></div>}
                {row.style && <div><dt className="font-semibold">סגנון למידה</dt><dd>{row.style}</dd></div>}
                {row.notes && <div><dt className="font-semibold">הערות</dt><dd>{row.notes}</dd></div>}
                {row.progressNote && <div><dt className="font-semibold">התקדמות</dt><dd>{row.progressNote}</dd></div>}
                {row.progress > 0 && <div><dt className="font-semibold">התקדמות שנשמרה</dt><dd><bdi>{row.progress}%</bdi></dd></div>}
              </dl>
              {result && <p role="status" className="mt-1 ps-7 text-sm">{result.result === "updated" ? "הועבר לתיק" : "לא נשמר שינוי בתיק"}</p>}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mb-2 text-destructive">{error}</p>}
      <Button type="button" disabled={busy || !selected.size} onClick={submit}>{busy ? "מעבירים…" : "העברת הכרטיסים שנבחרו"}</Button>
    </details>
  );
}
