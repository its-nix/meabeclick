/**
 * Reading the old database's values: statuses with their corrections, grade labels, bagrut levels and names.
 * Pure; the import (import.ts) is the only caller.
 */
import type { MarkColor } from '../../tree/colors.ts';
import type { Level } from '../../tree/master.ts';

export type OldStatus = 'not_checked' | 'started' | 'guided' | 'with_help' | 'independent' | 'needs_review';
export interface OldStatusEvent { id: number; nodeId: number; status: OldStatus; corrects: number | null; at: string }
export interface OldCurrent { status: OldStatus; at: string; eventId: number }

/**
 * Each node's current old status, by node id. Ported from the old backend's effectiveStatusEvents and
 * currentStatus: a correction takes the place (id) of the event it corrects and drops out of its own; a chain
 * resolves to its newest correction at the original place (a cycle stops the chain); the highest place wins.
 * Only events whose `corrects` names an event in the list are corrections. Nodes now `not_checked` are left out.
 */
export function currentOldStatuses(events: OldStatusEvent[]): Map<number, OldCurrent> {
  const byNode = new Map<number, OldStatusEvent[]>();
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    const list = byNode.get(e.nodeId);
    if (list) list.push(e); else byNode.set(e.nodeId, [e]);
  }
  const out = new Map<number, OldCurrent>();
  for (const [nodeId, mine] of byNode) {
    const byId = new Map(mine.map(e => [e.id, e]));
    const isCorrection = (e: OldStatusEvent) => e.corrects !== null && byId.has(e.corrects);
    const correctedBy = new Map<number, OldStatusEvent>();
    for (const e of mine) if (isCorrection(e)) correctedBy.set(e.corrects as number, e);
    let best: { place: number; event: OldStatusEvent } | null = null;
    for (const e of mine) {
      if (isCorrection(e)) continue;
      let resolved = e;
      const seen = new Set<number>([e.id]);
      while (correctedBy.has(resolved.id)) {
        const next = correctedBy.get(resolved.id)!;
        if (seen.has(next.id)) break;
        seen.add(next.id);
        resolved = next;
      }
      if (!best || e.id > best.place) best = { place: e.id, event: resolved };
    }
    if (best && best.event.status !== 'not_checked') {
      out.set(nodeId, { status: best.event.status, at: best.event.at, eventId: best.event.id });
    }
  }
  return out;
}

/** The spec's mapping: independent green; with help, guided or started yellow; needs review red. */
export function colorForOldStatus(s: OldStatus): MarkColor | null {
  switch (s) {
    case 'independent': return 'green';
    case 'with_help': case 'guided': case 'started': return 'yellow';
    case 'needs_review': return 'red';
    default: return null;
  }
}

const LETTERS: Record<string, number> = {
  'א': 1, 'ב': 2, 'ג': 3, 'ד': 4, 'ה': 5, 'ו': 6, 'ז': 7, 'ח': 8, 'ט': 9, 'י': 10, 'יא': 11, 'יב': 12,
};
/** Bands (`א–ב`, `ג–ד`, `ה–ו`) count as their upper grade. */
const BANDS: Record<string, number> = { 'א–ב': 2, 'ג–ד': 4, 'ה–ו': 6 };
const TEMPLATE_GRADE: Record<string, number> = { 'math-1-2': 2, 'math-3-4': 4, 'math-5-6': 6, 'math-7': 7, 'math-8': 8, 'math-9': 9 };

/**
 * The grade from an old label (`כיתה ז`, a bare `יא`, digits 1–12, a band with `–` or `-`), else from the first
 * of the student's plan templates that names one grade. High-school templates name none. Otherwise null.
 */
export function parseOldGrade(label: string | null, templateIds: string[]): number | null {
  const raw = (label ?? '').trim().replace(/^כיתה\s*/, '').replace(/[׳״'"]/g, '').replace(/\s*[-–]\s*/, '–').trim();
  if (/^\d{1,2}$/.test(raw)) {
    const n = Number(raw);
    if (n >= 1 && n <= 12) return n;
  } else if (raw) {
    const g = BANDS[raw] ?? LETTERS[raw];
    if (g) return g;
  }
  for (const id of templateIds) {
    const g = TEMPLATE_GRADE[id];
    if (g) return g;
  }
  return null;
}

/**
 * Bagrut levels for grades 10–12: the old bagrut units when 3–5, else a single `3`/`4`/`5` beside `יח` in the
 * maths enrollment's level text, else all three ("not sure"), marked as a guess. Younger grades have none.
 */
export function levelsFor(grade: number, bagrutUnits: number | null, enrollmentLevel: string | null): { levels: Level[]; guessed: boolean } {
  if (grade < 10) return { levels: [], guessed: false };
  if (bagrutUnits === 3 || bagrutUnits === 4 || bagrutUnits === 5) return { levels: [bagrutUnits], guessed: false };
  const m = /([345])\s*יח/.exec(enrollmentLevel ?? '');
  if (m) return { levels: [Number(m[1]) as Level], guessed: false };
  return { levels: [3, 4, 5], guessed: true };
}

/** First word, then the rest. Fewer than two words, or a part over 60 characters, gives null. */
export function splitName(full: string): { firstName: string; lastName: string } | null {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const firstName = words[0], lastName = words.slice(1).join(' ');
  if (firstName.length > 60 || lastName.length > 60) return null;
  return { firstName, lastName };
}
