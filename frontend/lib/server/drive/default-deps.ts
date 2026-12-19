import { database } from '../db.ts';
import { driveConfig } from './connection.ts';
import { createDriveHandlers, type DriveHandlers } from './handlers.ts';

let handlers: DriveHandlers | null = null;

/** The Drive handlers wired to the real database, Google and clock. Built on first use. */
export function driveHandlers(): DriveHandlers {
  if (handlers) return handlers;
  const siteUrl = process.env.SITE_URL?.trim();
  if (!siteUrl) throw new Error('SITE_URL is not set');
  handlers = createDriveHandlers({ db: database(), config: driveConfig(), fetchImpl: fetch, now: () => new Date(), siteUrl });
  return handlers;
}
