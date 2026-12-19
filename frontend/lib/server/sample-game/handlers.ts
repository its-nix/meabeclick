/**
 * The home page's sample quiz: one seeded game, no student data, graded on the server so answers never reach
 * the page. Sessions are anonymous, in memory, capped and short; nothing is stored.
 *
 * Ported from the old backend's public sample (its route went with it at the cutover). Help (a hint or the
 * solution) comes only after a first try, and a repeated event id gets the same answer.
 */
import { randomUUID } from 'node:crypto';
import { gradeDeckTask, type DeckTask } from '../../practice/deck.ts';

export interface SampleGameDeps {
  game: { rounds: DeckTask[] };
  version: string;
  now: () => number;
  secure: boolean;
}

interface TaskState { attempts: number; hints: number }
interface Session { expires: number; tasks: Map<string, TaskState>; events: Map<string, Record<string, unknown>> }

const COOKIE = 'mea_sample_game';
const TTL_MS = 60 * 60 * 1000;
const MAX_SESSIONS = 500;
const MAX_EVENTS = 512;
const MAX_BODY = 4000;
const HEADERS = { 'Cache-Control': 'private, no-store' };

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...HEADERS, ...extra } });

function cookieValue(req: Request): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

class Refusal extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export function createSampleGameHandlers(deps: SampleGameDeps) {
  const sessions = new Map<string, Session>();

  function live(id: string | null): Session | null {
    const s = id ? sessions.get(id) : undefined;
    return s && s.expires >= deps.now() ? s : null;
  }

  function start(): string {
    const now = deps.now();
    for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
    while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
    const id = randomUUID();
    sessions.set(id, { expires: now + TTL_MS, tasks: new Map(), events: new Map() });
    return id;
  }

  function action(session: Session, body: unknown): Record<string, unknown> {
    const d = body as { version?: unknown; taskId?: unknown; action?: unknown; input?: unknown; eventId?: unknown } | null;
    if (!d || typeof d !== 'object' || typeof d.taskId !== 'string' || typeof d.action !== 'string' || typeof d.eventId !== 'string'
      || !/^[a-zA-Z0-9-]{1,80}$/.test(d.eventId) || !['attempt', 'hint', 'solution'].includes(d.action)) {
      throw new Refusal('בקשה לא תקינה', 400);
    }
    if (d.version !== deps.version) throw new Refusal('הגרסה התחלפה. טענו את הדף מחדש.', 409);
    const task = deps.game.rounds.find((r) => r.id === d.taskId);
    if (!task) throw new Refusal('המשימה לא נמצאה', 404);
    const key = `${task.id}:${d.eventId}`;
    const seen = session.events.get(key);
    if (seen) return seen;
    if (session.events.size >= MAX_EVENTS) throw new Refusal('המשחק התחדש. טענו את הדף מחדש.', 409);
    const state = session.tasks.get(task.id) ?? { attempts: 0, hints: 0 };
    let result: Record<string, unknown>;
    if (d.action === 'attempt') {
      const input = d.input;
      if (task.grading === 'tutor-review') {
        if (typeof input !== 'string' || !input.trim() || input.length > 2000) throw new Refusal('בדקו את התשובה שהקלדתם.', 400);
      } else if (!['string', 'number'].includes(typeof input) || String(input).length > 80) {
        throw new Refusal('בדקו את התשובה שהקלדתם.', 400);
      }
      state.attempts++;
      const correct = gradeDeckTask(task, input);
      const message = task.grading === 'tutor-review' ? 'ההסבר מיועד לבדיקה עם המורה.' : correct ? task.success : task.retry;
      result = { correct, message, attempts: state.attempts };
    } else {
      if (!state.attempts) throw new Refusal('נסו קודם בעצמכם, ואז אפשר לבקש עזרה.', 409);
      if (d.action === 'hint') {
        const at = Math.min(state.hints, task.hints.length - 1);
        state.hints++;
        result = { message: task.hints[at] ?? '', assisted: true };
      } else {
        result = { message: task.solution, assisted: true };
      }
    }
    session.tasks.set(task.id, state);
    session.events.set(key, result);
    return result;
  }

  return {
    /** Opens (or keeps) the anonymous grading session. */
    open(req: Request): Response {
      const id = live(cookieValue(req)) ? cookieValue(req)! : start();
      const cookie = `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL_MS / 1000}${deps.secure ? '; Secure' : ''}`;
      return json({ version: deps.version }, 200, { 'Set-Cookie': cookie });
    },
    /** Grades one action. */
    async act(req: Request): Promise<Response> {
      const session = live(cookieValue(req));
      if (!session) return json({ error: 'טענו את הדף מחדש.' }, 409);
      let body: unknown;
      try {
        const raw = await req.text();
        if (raw.length > MAX_BODY) throw new Error('too long');
        body = JSON.parse(raw);
      } catch {
        return json({ error: 'בקשה לא תקינה' }, 400);
      }
      try {
        return json(action(session, body));
      } catch (e) {
        if (e instanceof Refusal) return json({ error: e.message }, e.status);
        throw e;
      }
    },
  };
}
