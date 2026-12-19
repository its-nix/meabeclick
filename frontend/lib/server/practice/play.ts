/**
 * Game plays, graded on the server (ported from the old actionInStore, with its state in game_plays.state).
 * The browser gets rounds without answers, posts each attempt, and the server records the result once every round
 * has been attempted. A round counts as correct when its first attempt was; a pass is correct ÷ rounds ≥ 0.8.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { inScope } from '../../tree/colors.ts';
import { gradeDeckTask } from '../../practice/deck.ts';
import type { GameContent } from '../../practice/formats.ts';
import { allow } from '../auth/rate-limit.ts';
import { inTransaction } from '../db.ts';
import type { DriveApi } from '../drive/api.ts';
import { loadGame } from '../library/store.ts';
import { readStudentTree, recordTreeEvents } from '../tree-store.ts';
import { getAssignment, type Assignment } from './assignments.ts';

export const PASS_RATIO = 0.8, PLAYS_PER_DAY = 30;
const PLAY_MAX_AGE_MS = 6 * 3_600_000, EVENTS_MAX = 512;
const EVENT_ID = /^[a-zA-Z0-9-]{1,80}$/;

export interface PublicRound { id: string; title: string; prompt: string; givens: string; kind: 'choice' | 'number'; options: string[] }

/** Rebuilt objects: never the answer, hints, solution, success or retry. */
export function publicRounds(content: GameContent): PublicRound[] {
  return content.rounds.map(r => ({
    id: r.id, title: r.title, prompt: r.prompt, givens: r.givens,
    kind: r.check?.kind === 'choice' ? 'choice' : 'number', options: [...(r.check?.options ?? [])],
  }));
}

export type PlayAction = 'attempt' | 'hint' | 'solution';
export type PlayRefusal = 'not-found' | 'forbidden' | 'rate' | 'stale' | 'invalid' | 'attempt-first' | 'unavailable';
export interface PlayResult { resultId: number; correct: number; total: number; passed: boolean }
type Refused = { kind: 'refused'; code: PlayRefusal };
type Answer = { kind: 'ok'; correct: boolean | null; message: string; finished: PlayResult | null };
interface RoundState { attempts: number; hints: number; revealed: boolean; first: boolean | null }
interface PlayState { rounds: Record<string, RoundState>; events: Record<string, Answer> }

const refused = (code: PlayRefusal): Refused => ({ kind: 'refused', code });

function gameAssignment(db: DatabaseSync, studentId: number, assignmentId: number): Assignment | Refused {
  const a = Number.isInteger(assignmentId) ? getAssignment(db, assignmentId) : null;
  if (!a || a.kind !== 'game') return refused('not-found');
  if (a.studentId !== studentId) return refused('forbidden');
  return a;
}

export function startPlay(
  deps: { db: DatabaseSync; now: () => Date }, a: { studentId: number; assignmentId: number },
): { kind: 'started'; playId: number } | Refused {
  const { db } = deps;
  const assignment = gameAssignment(db, a.studentId, a.assignmentId);
  if ('code' in assignment) return assignment;
  const now = deps.now();
  if (!allow(db, `play:${assignment.id}`, PLAYS_PER_DAY, 86_400_000, now)) return refused('rate');
  const state: PlayState = { rounds: {}, events: {} };
  const r = db.prepare('INSERT INTO game_plays (assignment_id, state, started_at) VALUES (?, ?, ?)').run(assignment.id, JSON.stringify(state), now.toISOString());
  return { kind: 'started', playId: Number(r.lastInsertRowid) };
}

type PlayRow = { id: number; assignment_id: number; state: string; started_at: string; finished_at: string | null };
const playRow = (db: DatabaseSync, playId: number) =>
  (Number.isInteger(playId) ? db.prepare('SELECT * FROM game_plays WHERE id = ?').get(playId) : undefined) as PlayRow | undefined;

export async function playAction(
  deps: { db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; now: () => Date },
  a: { studentId: number; assignmentId: number; playId: number; roundId: string; action: PlayAction; input: unknown; eventId: string },
): Promise<Answer | Refused> {
  const { db, master } = deps;
  const assignment = gameAssignment(db, a.studentId, a.assignmentId);
  if ('code' in assignment) return assignment;
  const fresh = (row: PlayRow | undefined, now: Date) =>
    !!row && Number(row.assignment_id) === assignment.id && now.getTime() - Date.parse(row.started_at) < PLAY_MAX_AGE_MS;
  if (!fresh(playRow(db, a.playId), deps.now())) return refused('stale');
  if (typeof a.eventId !== 'string' || !EVENT_ID.test(a.eventId) || typeof a.roundId !== 'string' || a.roundId.length > 80) return refused('invalid');
  if (a.action !== 'attempt' && a.action !== 'hint' && a.action !== 'solution') return refused('invalid');

  const game = await loadGame({ db, drive: deps.drive(), master, now: deps.now() }, assignment.versionId);
  if (!game) return refused('unavailable');
  const rounds = game.content.rounds;
  const task = rounds.find(r => r.id === a.roundId);
  if (!task) return refused('invalid');
  if (a.action === 'attempt' && !(typeof a.input === 'number' || (typeof a.input === 'string' && a.input.length <= 80))) return refused('invalid');

  const now = deps.now();
  return inTransaction(db, (): Answer | Refused => {
    const row = playRow(db, a.playId);
    if (!fresh(row, now)) return refused('stale');
    const state = JSON.parse(row!.state) as PlayState;
    const eventKey = `${task.id}:${a.eventId}`;
    const known = state.events[eventKey];
    if (known) return known;
    const finishedBefore = row!.finished_at !== null;
    if (!finishedBefore && Object.keys(state.events).length >= EVENTS_MAX) return refused('stale');

    const round: RoundState = { ...(state.rounds[task.id] ?? { attempts: 0, hints: 0, revealed: false, first: null }) };
    let correct: boolean | null = null, message: string;
    if (a.action === 'attempt') {
      correct = gradeDeckTask(task, a.input);
      round.attempts++;
      if (round.first === null) round.first = correct;
      message = correct ? task.success : task.retry;
    } else {
      if (round.attempts === 0) return refused('attempt-first');
      if (a.action === 'hint') {
        message = task.hints[Math.min(round.hints, task.hints.length - 1)];
        round.hints++;
      } else {
        round.revealed = true;
        message = task.solution;
      }
    }
    // After the result is recorded, the play still answers but writes nothing.
    if (finishedBefore) return { kind: 'ok', correct, message, finished: null };

    state.rounds[task.id] = round;
    let finished: PlayResult | null = null;
    if (rounds.every(r => state.rounds[r.id] && state.rounds[r.id].first !== null)) {
      const right = rounds.filter(r => state.rounds[r.id].first === true).length;
      const passed = right / rounds.length >= PASS_RATIO;
      db.prepare('UPDATE game_plays SET finished_at = ? WHERE id = ?').run(now.toISOString(), row!.id);
      const resultId = Number(db.prepare('INSERT INTO game_results (assignment_id, play_id, correct, total, passed, at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(assignment.id, row!.id, right, rounds.length, passed ? 1 : 0, now.toISOString()).lastInsertRowid);
      if (passed) {
        db.prepare("UPDATE assignments SET status = 'passed' WHERE id = ?").run(assignment.id);
        const skillKey = game.tags.skills[0];
        const skill = master.topics.flatMap(t => t.skills).find(s => s.key === skillKey);
        const tree = readStudentTree(db, assignment.studentId, master);
        if (skill && inScope(skill, tree.scope) && tree.computed.skills[skillKey]?.color !== 'green') {
          recordTreeEvents(db, assignment.studentId, master, [{
            nodeKey: skillKey, color: 'green', source: 'game', actorTutorId: null, ref: `game-result:${resultId}`, at: now.toISOString(),
          }]);
        }
      }
      finished = { resultId, correct: right, total: rounds.length, passed };
    }
    const answer: Answer = { kind: 'ok', correct, message, finished };
    state.events[eventKey] = answer;
    db.prepare('UPDATE game_plays SET state = ? WHERE id = ?').run(JSON.stringify(state), row!.id);
    return answer;
  });
}

/** The best result of the assignment: a pass first, then the most right. */
export function bestResult(db: DatabaseSync, assignmentId: number): { correct: number; total: number; passed: boolean } | null {
  const r = db.prepare('SELECT correct, total, passed FROM game_results WHERE assignment_id = ? ORDER BY passed DESC, correct DESC, id LIMIT 1')
    .get(assignmentId) as { correct: number; total: number; passed: number } | undefined;
  return r ? { correct: Number(r.correct), total: Number(r.total), passed: Number(r.passed) === 1 } : null;
}
