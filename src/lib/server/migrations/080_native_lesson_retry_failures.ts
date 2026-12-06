import type { DatabaseSync } from 'node:sqlite';

export const sql = `
ALTER TABLE native_lesson_jobs ADD COLUMN retry_failures INTEGER NOT NULL DEFAULT 0 CHECK (retry_failures >= 0);
`;

export function apply(db: DatabaseSync) {
  // Development builds may have included this column in migration 079.
  if (!db.prepare('PRAGMA table_info(native_lesson_jobs)').all().some(row => row.name === 'retry_failures')) db.exec(sql);
}
