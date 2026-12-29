/** The agent routes wired to the real database, Drive and key. */
import { database } from '../db.ts';
import { connectedDriveApi } from '../drive/api.ts';
import { driveConfig } from '../drive/connection.ts';
import { masterTree } from '../master.ts';
import { createAgentHandlers } from './handlers.ts';

let handlers: ReturnType<typeof createAgentHandlers> | null = null;

export function agentHandlers(): ReturnType<typeof createAgentHandlers> {
  handlers ??= createAgentHandlers({
    db: database(), master: masterTree(), key: process.env.LESSON_AGENT_KEY?.trim() || undefined, now: () => new Date(),
    drive: () => connectedDriveApi({ db: database(), config: driveConfig(), now: () => new Date() }),
  });
  return handlers;
}
