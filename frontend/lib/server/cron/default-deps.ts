/** The cron handlers wired to the real database, Gmail, CallMeBot, the backup folder and the cron key. */
import { resolve } from 'node:path';
import { database } from '../db.ts';
import { gmailMailer } from '../mail.ts';
import { callMeBot } from './remind-calendar.ts';
import { createCronHandlers } from './handlers.ts';

let handlers: ReturnType<typeof createCronHandlers> | null = null;

export function cronHandlers(): ReturnType<typeof createCronHandlers> {
  handlers ??= createCronHandlers({
    db: database(),
    mailer: gmailMailer(),
    whatsapp: callMeBot(process.env),
    backupDir: process.env.BACKUP_DIR || resolve(process.env.DATA_DIR || './data', 'backups'),
    lessonAgent: Boolean(process.env.LESSON_AGENT_KEY),
    cronKey: process.env.CRON_KEY?.trim() || undefined,
    now: () => new Date(),
  });
  return handlers;
}
