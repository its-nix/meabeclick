/** The practice handlers and job handlers, wired to the real database, Drive, model and clock. */
import { codexModel } from '../ai/codex.ts';
import { database } from '../db.ts';
import { connectedDriveApi } from '../drive/api.ts';
import { driveConfig } from '../drive/connection.ts';
import type { JobHandler } from '../jobs/runner.ts';
import { masterTree } from '../master.ts';
import { reportCardsHandler } from './cards-job.ts';
import { practiceGameHandler, reportGamesHandler, type PracticeJobDeps } from './game-job.ts';
import { createPracticeHandlers, type PracticeHandlers } from './handlers.ts';
import { heicToJpeg } from './heic.ts';
import { reportHomeworkHandler } from './homework-job.ts';

const drive = () => connectedDriveApi({ db: database(), config: driveConfig(), now: () => new Date() });

let handlers: PracticeHandlers | null = null;

/** Built on first use. */
export function practiceHandlers(): PracticeHandlers {
  if (handlers) return handlers;
  const siteUrl = process.env.SITE_URL?.trim();
  if (!siteUrl) throw new Error('SITE_URL is not set');
  handlers = createPracticeHandlers({ db: database(), master: masterTree(), drive, convertHeic: heicToJpeg, now: () => new Date(), siteUrl });
  return handlers;
}

/** The model jobs: they run in their own runner, so a slow model never holds up the lesson-PDF uploads. */
export function practiceJobHandlers(): Record<'report.games' | 'report.cards' | 'report.homework' | 'practice.game', JobHandler> {
  const deps: PracticeJobDeps = {
    master: masterTree(), drive,
    model: codexModel({ env: process.env, model: process.env.PRACTICE_MODEL?.trim() || null, effort: 'medium' }),
  };
  return { 'report.games': reportGamesHandler(deps), 'report.homework': reportHomeworkHandler(deps), 'report.cards': reportCardsHandler(deps), 'practice.game': practiceGameHandler(deps) };
}

/** What the family pages read with: the real database, Drive, HEIC converter and clock. */
export function practicePageDeps() {
  return { db: database(), master: masterTree(), drive, convertHeic: heicToJpeg, now: () => new Date() };
}
