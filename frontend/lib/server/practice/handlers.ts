/** The practice routes on web Request/Response: games and homework answers for a family, review and marking for a tutor. */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import type { Tutor } from '../accounts.ts';
import { readCookie, SESSION_COOKIE } from '../auth/cookies.ts';
import { readSession } from '../auth/sessions.ts';
import type { DriveApi } from '../drive/api.ts';
import { postGuard, respond, seeOther } from '../http.ts';
import { dismissNotice } from '../review/list.ts';
import { addAnswerFile, ANSWER_MAX_BYTES, removeAnswerFile, submitHomework } from './answers.ts';
import { parseHomeworkMarks, saveMarks } from './marking.ts';
import { playAction, startPlay, type PlayAction } from './play.ts';
import { dismissHomework, parseHomeworkEdit, saveHomework } from './review.ts';

export interface PracticeDeps {
  db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null;
  convertHeic: (bytes: Uint8Array) => Promise<Uint8Array>; now: () => Date; siteUrl: string;
}

/** One answer file at its limit, plus room for the multipart framing. */
export const ANSWER_BODY_MAX = ANSWER_MAX_BYTES + 1024 * 1024, JSON_BODY_MAX = 256 * 1024;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

const STATUS: Readonly<Record<string, number>> = Object.freeze({
  invalid: 400, question: 400, type: 400, size: 400, empty: 400, count: 400, heic: 400, 'attempt-first': 400,
  forbidden: 403, 'not-found': 404,
  stale: 409, closed: 409, approved: 409, dismissed: 409, 'not-submitted': 409, unreadable: 409,
  rate: 429, drive: 503, unavailable: 503,
});
const refusal = (code: string) => json(STATUS[code] ?? 400, { error: code });

const idOf = (raw: string): number | null => (/^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

class TooLarge extends Error {}

/** The body as text, refused past max bytes whatever Content-Length says. */
async function cappedText(req: Request, max: number): Promise<string> {
  const declared = req.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > max) throw new TooLarge();
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new TooLarge();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** The JSON body, or the Response that refuses it (413 too large, 400 not JSON). An empty body is {}. */
async function jsonBody(req: Request): Promise<unknown | Response> {
  let text: string;
  try {
    text = await cappedText(req, JSON_BODY_MAX);
  } catch (e) {
    return e instanceof TooLarge ? json(413, { error: 'size' }) : json(400, { error: 'invalid' });
  }
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return json(400, { error: 'invalid' });
  }
}

export function createPracticeHandlers(deps: PracticeDeps) {
  const site = new URL(deps.siteUrl);
  const session = (req: Request) => readSession(deps.db, readCookie(req.headers.get('cookie'), SESSION_COOKIE), deps.now());

  /** The guard, a family session with a student and a numeric id, or the Response that refuses. */
  const family = (req: Request, rawId: string): { studentId: number; id: number } | Response => {
    const refused = postGuard(req, site.origin);
    if (refused) return refused;
    const s = session(req);
    if (!s || s.kind !== 'family' || s.studentId === null) return json(403, { error: 'forbidden' });
    const id = idOf(rawId);
    if (id === null) return json(404, { error: 'not-found' });
    return { studentId: s.studentId, id };
  };
  const tutorOf = (req: Request): Tutor | Response => {
    const refused = postGuard(req, site.origin);
    if (refused) return refused;
    const s = session(req);
    return s && s.kind === 'tutor' ? s.tutor : json(403, { error: 'forbidden' });
  };
  const formOf = async (req: Request): Promise<FormData | null> => {
    try {
      return await req.formData();
    } catch {
      return null;
    }
  };

  return {
    async startPlay(req: Request, assignmentId: string): Promise<Response> {
      const who = family(req, assignmentId);
      if (who instanceof Response) return who;
      const r = startPlay(deps, { studentId: who.studentId, assignmentId: who.id });
      return r.kind === 'started' ? json(200, r) : refusal(r.code);
    },

    async playAction(req: Request, assignmentId: string): Promise<Response> {
      const who = family(req, assignmentId);
      if (who instanceof Response) return who;
      const body = await jsonBody(req);
      if (body instanceof Response) return body;
      if (!isObject(body) || typeof body.playId !== 'number' || typeof body.roundId !== 'string' || typeof body.eventId !== 'string'
        || !['attempt', 'hint', 'solution'].includes(body.action as string)) return refusal('invalid');
      const r = await playAction(deps, {
        studentId: who.studentId, assignmentId: who.id, playId: body.playId, roundId: body.roundId,
        action: body.action as PlayAction, input: body.input, eventId: body.eventId,
      });
      return r.kind === 'ok' ? json(200, r) : refusal(r.code);
    },

    async addFile(req: Request, assignmentId: string): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const length = req.headers.get('content-length');
      if (length === null || !/^\d+$/.test(length)) return respond(411);
      if (Number(length) > ANSWER_BODY_MAX) return json(413, { error: 'size' });
      const who = family(req, assignmentId);
      if (who instanceof Response) return who;
      const form = await formOf(req);
      if (!form) return refusal('invalid');
      const question = form.get('question'), file = form.get('file');
      const bytes = file instanceof File ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(0);
      const r = await addAnswerFile(deps, { studentId: who.studentId, assignmentId: who.id, questionId: typeof question === 'string' ? question : '', bytes });
      return r.kind === 'added' ? json(200, r) : refusal(r.code);
    },

    async removeFile(req: Request, assignmentId: string): Promise<Response> {
      const who = family(req, assignmentId);
      if (who instanceof Response) return who;
      const body = await jsonBody(req);
      if (body instanceof Response) return body;
      if (!isObject(body) || !Number.isInteger(body.file)) return refusal('invalid');
      const r = await removeAnswerFile(deps, { studentId: who.studentId, assignmentId: who.id, answerFileId: body.file as number });
      return r === 'removed' ? json(200, { kind: r }) : refusal(r);
    },

    async submit(req: Request, assignmentId: string): Promise<Response> {
      const who = family(req, assignmentId);
      if (who instanceof Response) return who;
      const r = await submitHomework(deps, { studentId: who.studentId, assignmentId: who.id });
      return r === 'submitted' ? json(200, { kind: r }) : refusal(r);
    },

    async saveHomework(req: Request, itemId: string): Promise<Response> {
      const tutor = tutorOf(req);
      if (tutor instanceof Response) return tutor;
      const id = idOf(itemId);
      if (id === null) return refusal('not-found');
      const body = await jsonBody(req);
      if (body instanceof Response) return body;
      const edit = parseHomeworkEdit(body);
      if (!edit) return refusal('invalid');
      const r = await saveHomework(deps, { tutor, itemId: id, edit });
      if (r.kind === 'saved') return json(200, r);
      return r.kind === 'invalid' ? json(400, r) : refusal(r.code);
    },

    async dismissHomework(req: Request, itemId: string): Promise<Response> {
      const tutor = tutorOf(req);
      if (tutor instanceof Response) return tutor;
      const id = idOf(itemId);
      if (id === null) return respond(404);
      dismissHomework(deps.db, tutor, id);
      return seeOther(site, '/tutor');
    },

    async saveMarks(req: Request, assignmentId: string): Promise<Response> {
      const tutor = tutorOf(req);
      if (tutor instanceof Response) return tutor;
      const id = idOf(assignmentId);
      if (id === null) return refusal('not-found');
      const body = await jsonBody(req);
      if (body instanceof Response) return body;
      const marks = parseHomeworkMarks(body);
      if (!marks) return refusal('invalid');
      const r = await saveMarks(deps, { tutor, assignmentId: id, marks });
      if (r.kind === 'saved') return json(200, r);
      return r.kind === 'invalid' ? json(400, r) : refusal(r.code);
    },

    async dismissNotice(req: Request): Promise<Response> {
      const tutor = tutorOf(req);
      if (tutor instanceof Response) return tutor;
      const form = await formOf(req);
      const id = idOf(String(form?.get('notice') ?? ''));
      if (id === null) return respond(404);
      dismissNotice(deps.db, tutor, id, deps.now());
      return seeOther(site, '/tutor');
    },
  };
}

export type PracticeHandlers = ReturnType<typeof createPracticeHandlers>;
