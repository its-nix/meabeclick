/**
 * Tutor view of a student's native game results (grouped by game and round),
 * and the tutor's decision on open answers. Callers must already be the
 * authenticated tutor (requireAuth / apiAuthDenied); the student is chosen by
 * the route's code, and a decision is refused unless the result belongs to
 * that same student.
 */
import { handle } from '../db.ts';
import { BOOKING_TEACHER_SCOPE } from '../tutor-scope.ts';
import { nativeResultsForStudent, recordTutorReviewOutcome, type NativeOutcome, type NativeResult } from './results.ts';
import { rememberNativeGame } from '../student-memory/writers.ts';

export interface TutorRoundResult {
  id: number; roundId: string; prompt: string; outcome: NativeOutcome; attempts: number; seconds: number | null;
  skillTitle: string | null; difficulty: number | null; at: string;
}
export interface TutorGameResults { key: string; bookingId: number | null; gameId: string; gameTitle: string; rounds: TutorRoundResult[] }

/** Latest result per round, grouped by lesson and game, newest game first. No answers, hints or solutions are read. */
export function tutorNativeResults(studentId: number, teacherId: number | null = null): TutorGameResults[] {
  const db = handle();
  const titles = new Map<string, string>(), prompts = new Map<string, string>();
  for (const row of db.prepare(`SELECT g.booking_id, g.game_id, g.content_json FROM native_games g
    JOIN bookings_v2 b ON b.id=g.booking_id AND b.student_id=g.student_id
    WHERE g.student_id=? AND ${BOOKING_TEACHER_SCOPE}`).all(studentId, teacherId, teacherId)) {
    try {
      const game = JSON.parse(String(row.content_json)) as { title?: string; rounds?: Array<{ id?: string; prompt?: string }> };
      titles.set(`${row.booking_id}/${row.game_id}`, String(game.title ?? ''));
      for (const r of game.rounds ?? []) prompts.set(`${row.booking_id}/${row.game_id}/${r.id}`, String(r.prompt ?? ''));
    } catch { /* an unreadable approved copy shows ids only */ }
  }
  const skills = new Map<string, string>(db.prepare(`SELECT pn.id, pn.title FROM plan_nodes pn JOIN plans p ON p.id=pn.plan_id WHERE p.student_id=?`)
    .all(studentId).map(n => [String(n.id), String(n.title)] as [string, string]));
  const games = new Map<string, { game: TutorGameResults; latest: Map<string, NativeResult> }>();
  for (const r of nativeResultsForStudent(studentId, teacherId)) {
    const key = `${r.bookingId}/${r.gameId}`;
    const g = games.get(key) ?? { game: { key, bookingId: r.bookingId, gameId: r.gameId, gameTitle: titles.get(key) || r.gameId, rounds: [] }, latest: new Map() };
    g.latest.set(r.roundId, r); games.set(key, g);
  }
  return [...games.values()].map(({ game, latest }) => ({
    ...game,
    rounds: [...latest.values()].map(r => ({ id: r.id, roundId: r.roundId, prompt: prompts.get(`${game.key}/${r.roundId}`) ?? '', outcome: r.outcome,
      attempts: r.attempts, seconds: r.seconds, skillTitle: r.skillNodeId ? skills.get(r.skillNodeId) ?? null : null, difficulty: r.difficulty ?? null, at: r.at })),
  })).sort((a, b) => Math.max(...b.rounds.map(r => Date.parse(r.at))) - Math.max(...a.rounds.map(r => Date.parse(r.at))));
}

export class TutorResultError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s; } }

/** Records the tutor's final outcome for one awaiting-review result of this student. */
export function decideTutorReview(studentId: number, resultId: unknown, outcome: unknown, teacherId: number | null): NativeResult {
  if (!Number.isInteger(resultId) || typeof outcome !== 'string') throw new TutorResultError('בקשה לא תקינה', 400);
  const row = handle().prepare(`SELECT 1 FROM native_results r
    LEFT JOIN bookings_v2 b ON b.id=r.booking_id AND b.student_id=r.student_id
    WHERE r.id=? AND r.student_id=? AND (r.booking_id IS NULL OR b.id IS NOT NULL) AND ${BOOKING_TEACHER_SCOPE}`).get(resultId as number, studentId, teacherId, teacherId);
  if (!row) throw new TutorResultError('התוצאה לא נמצאה', 404);
  let decided: NativeResult;
  try { decided = recordTutorReviewOutcome({ resultId: resultId as number, outcome }); }
  catch (e) {
    const m = e instanceof Error ? e.message : '';
    throw new TutorResultError(/awaiting/.test(m) ? 'התוצאה כבר נבדקה' : 'בקשה לא תקינה', /awaiting/.test(m) ? 409 : 400);
  }
  rememberNativeGame(decided.studentId, decided.bookingId, decided.gameId);
  return decided;
}
