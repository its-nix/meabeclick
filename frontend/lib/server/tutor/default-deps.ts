/** The tutor-loop handlers and the job runner, wired to the real database, Drive, Gmail and clock. */
import { database } from '../db.ts';
import { connectedDriveApi } from '../drive/api.ts';
import { driveConfig } from '../drive/connection.ts';
import { startJobRunner } from '../jobs/runner.ts';
import { gmailMailer } from '../mail.ts';
import { masterTree } from '../master.ts';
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

/** Once per process. Kinds without a handler (games, homework: plan 5) stay queued. */
export function startDefaultJobRunner(): void {
  if (runner()) return;
  (globalThis as { [RUNNER]?: Runner })[RUNNER] = startJobRunner({
    db: database(), now: () => new Date(), log: line => console.error(line),
    handlers: { 'report.notes': notesUploadHandler({ drive }) },
  });
}
