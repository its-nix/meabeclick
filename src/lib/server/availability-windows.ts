/**
 * Helpers for the tagged "available to teach" windows.
 *
 * mergeWindows joins windows that touch or overlap, so two back-to-back
 * events read as one stretch of bookable time. windowsOnDay clips them to a
 * single Israel calendar day (the caller passes that day's start and end
 * in ms), so a 22:00–02:00 window belongs to both nights.
 *
 * PURE: no database and no network.
 */
import type { BusyInterval } from './calendar.ts';

export function mergeWindows(ws: BusyInterval[]): BusyInterval[] {
  const sorted = ws
    .map(w => ({ w, s: Date.parse(w.start), e: Date.parse(w.end) }))
    .sort((a, b) => a.s - b.s || a.e - b.e);
  const out: { s: number; e: number; w: BusyInterval }[] = [];
  for (const cur of sorted) {
    const last = out.at(-1);
    if (last && cur.s <= last.e) {
      if (cur.e > last.e) { last.e = cur.e; last.w = { start: last.w.start, end: cur.w.end }; }
    } else {
      out.push({ ...cur });
    }
  }
  return out.map(o => ({ start: o.w.start, end: o.w.end }));
}

export function windowsOnDay(windows: BusyInterval[], dayStartMs: number, dayEndMs: number): [number, number][] {
  const out: [number, number][] = [];
  for (const w of windows) {
    const s = Math.max(Date.parse(w.start), dayStartMs);
    const e = Math.min(Date.parse(w.end), dayEndMs);
    if (e > s) out.push([s, e]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}
