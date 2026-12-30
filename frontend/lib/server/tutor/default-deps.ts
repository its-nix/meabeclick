/** The tutor-loop handlers and the job runner, wired to the real database, Drive, Gmail and clock. */
import { database } from '../db.ts';
import { connectedDriveApi } from '../drive/api.ts';
import { driveConfig } from '../drive/connection.ts';
import { startJobRunner } from '../jobs/runner.ts';
import { gmailMailer } from '../mail.ts';
import { masterTree } from '../master.ts';
import { practiceJobHandlers } from '../practice/default-deps.ts';
import { homeworkMailHandler } from '../practice/homework-mail.ts';
import { notesUploadHandler } from '../reports/notes-job.ts';
import { createTutorLoopHandlers, type TutorLoopHandlers } from './handlers.ts';

/**
 * Next bundles instrumentation.ts apart from the routes, so each gets its own copy of this module.
 * The runner lives on globalThis, where both copies find the one the process started.
 */
const RUNNER = Symbol.for('meabeclick.jobRunner');
type Runner = { kick(): void; stop(): Promise<void> };
const runner = () => (globalThis as { [RUNNER]?: Runner })[RUNNER];

const drive = () => {
  const db = database();
  return connectedDriveApi({ db, config: driveConfig(), now: () => new Date() });
};

let handlers: TutorLoopHandlers | null = null;

export function tutorLoopHandlers(): TutorLoopHandlers {
  if (handlers) return handlers;
  const siteUrl = process.env.SITE_URL?.trim();
  if (!siteUrl) throw new Error('SITE_URL is not set');
  handlers = createTutorLoopHandlers({
    db: database(), master: masterTree(), drive, mailer: gmailMailer(), now: () => new Date(), siteUrl,
    cronKey: process.env.CRON_KEY?.trim() || null,
    kick: () => runner()?.kick(),
  });
  return handlers;
}

/**
 * Once per process: two runners on the same database. Lesson PDFs and homework emails go out in one; the model jobs (games,
 * homework) run in the other, so a slow model never holds them up. A kick kicks both.
 */
export function startDefaultJobRunner(): void {
  if (runner()) return;
  const db = database(), now = () => new Date(), log = (line: string) => console.error(line);
  const uploads = startJobRunner({ db, now, log, handlers: {
    'report.notes': notesUploadHandler({ drive }),
    'homework.mail': homeworkMailHandler({ mailer: gmailMailer, siteUrl: process.env.SITE_URL?.trim() ?? '' }),
  } });
  const practice = startJobRunner({ db, now, log, handlers: practiceJobHandlers() });
  (globalThis as { [RUNNER]?: Runner })[RUNNER] = {
    kick() { uploads.kick(); practice.kick(); },
    async stop() { await Promise.all([uploads.stop(), practice.stop()]); },
  };
}
