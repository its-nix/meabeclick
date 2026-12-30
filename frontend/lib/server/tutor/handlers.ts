/** The tutor loop's routes on web Request/Response: filing a report, retrying a job, files, the booking ZIP, the cron reminder. */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { prepareAgain } from '../agent/events.ts';
import { readCookie, SESSION_COOKIE } from '../auth/cookies.ts';
import { readSession, type Session } from '../auth/sessions.ts';
import { cronAuthorized } from '../cron.ts';
import type { DriveApi } from '../drive/api.ts';
import { serveBookingFiles, serveFile } from '../files/serve.ts';
import { postGuard, respond, seeOther } from '../http.ts';
import { retryJob } from '../jobs/queue.ts';
import type { Mailer } from '../mail.ts';
import { fileReport, parseMarks, PDF_MAX_BYTES, type FileReportResult } from '../reports/file.ts';
import { sendReportPrompts } from '../reports/reminder.ts';
import { canRetryJob } from '../review/list.ts';

export interface TutorLoopDeps {
  db: DatabaseSync; master: MasterTree; drive: () => DriveApi | null; mailer: Mailer | null;
  now: () => Date; siteUrl: string; cronKey: string | null; kick: () => void;
}

/** The PDF at its limit, plus room for the note, the marks and the multipart framing. */
export const MAX_REPORT_BYTES = PDF_MAX_BYTES + 1024 * 1024;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

const REFUSED_STATUS: Record<Extract<FileReportResult, { kind: 'refused' }>['code'], number> = {
  already: 409, 'not-started': 422, cancelled: 422, forbidden: 403, 'not-found': 404,
};

const idOf = (raw: string): number | null => (/^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : null);

export function createTutorLoopHandlers(deps: TutorLoopDeps) {
  const site = new URL(deps.siteUrl);
  const sessionOf = (req: Request): Session | null => readSession(deps.db, readCookie(req.headers.get('cookie'), SESSION_COOKIE), deps.now());
  const fileDeps = { db: deps.db, drive: deps.drive, now: deps.now };

  return {
    async submitReport(req: Request, bookingId: string): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const length = req.headers.get('content-length');
      if (length === null || !/^\d+$/.test(length)) return respond(411);
      if (Number(length) > MAX_REPORT_BYTES) return json(413, { kind: 'invalid', errors: ['pdf-size'] });
      const session = sessionOf(req);
      if (!session || session.kind !== 'tutor') return json(403, { kind: 'refused', code: 'forbidden' });
      const id = idOf(bookingId);
      if (id === null) return json(404, { kind: 'refused', code: 'not-found' });
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        return json(400, { kind: 'invalid', errors: [] });
      }
      const pdfField = form.get('pdf');
      const pdf = pdfField instanceof File && pdfField.size > 0 ? new Uint8Array(await pdfField.arrayBuffer()) : null;
      const note = form.get('note');
      const result = fileReport(deps, { tutor: session.tutor, bookingId: id, pdf, note: typeof note === 'string' ? note : '', marks: parseMarks(form.get('marks')) });
      if (result.kind === 'filed') {
        deps.kick();
        return json(200, result);
      }
      if (result.kind === 'invalid') return json(400, result);
      return json(REFUSED_STATUS[result.code], result);
    },

    async retryJob(req: Request): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const session = sessionOf(req);
      if (!session || session.kind !== 'tutor') return respond(403);
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        return respond(400);
      }
      const id = idOf(String(form.get('job') ?? ''));
      if (id === null || !canRetryJob(deps.db, session.tutor, id)) return respond(403);
      retryJob(deps.db, id, deps.now());
      deps.kick();
      return seeOther(site, '/tutor');
    },

    /** Asks the agent for a lesson again. The card on the dashboard shows what came of it. */
    async prepareLesson(req: Request, bookingId: string): Promise<Response> {
      const refused = postGuard(req, site.origin);
      if (refused) return refused;
      const session = sessionOf(req);
      if (!session || session.kind !== 'tutor') return respond(403);
      prepareAgain(deps.db, session.tutor.id, idOf(bookingId) ?? -1, deps.now());
      return seeOther(site, '/tutor');
    },

    async file(req: Request, fileId: string): Promise<Response> {
      if (req.method !== 'GET') return respond(405, { Allow: 'GET' });
      return serveFile(fileDeps, sessionOf(req), idOf(fileId) ?? -1);
    },

    async bookingFiles(req: Request, bookingId: string): Promise<Response> {
      if (req.method !== 'GET') return respond(405, { Allow: 'GET' });
      return serveBookingFiles(fileDeps, sessionOf(req), idOf(bookingId) ?? -1);
    },

    async reportPrompt(req: Request): Promise<Response> {
      if (req.method !== 'POST') return respond(405, { Allow: 'POST' });
      if (!cronAuthorized(req.headers.get('x-cron-key'), deps.cronKey)) return json(401, { error: 'unauthorized' });
      const counts = await sendReportPrompts(deps);
      return json(counts.failed > 0 && counts.emailed === 0 ? 503 : 200, counts);
    },
  };
}

export type TutorLoopHandlers = ReturnType<typeof createTutorLoopHandlers>;
