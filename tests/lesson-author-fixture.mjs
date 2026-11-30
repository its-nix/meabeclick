import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { visualDeckFixture } from './visual-deck-fixture.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Like authorNativeLesson, the candidate is stored on the job as snapshot.authored: the report, delivery and
 *  homework paths read it from there, and they require its version to be the bundle's own content hash. */
export async function prepareReviewedNativeLesson(job) {
  const bundle = visualDeckFixture();
  const authored = { version: hash(bundle), bundle, kind: 'fresh-booking-generation', model: 'fixture', sources: [] };
  const db = new DatabaseSync(process.env.DB_PATH, { timeout: 5000 });
  try {
    db.prepare("UPDATE native_lesson_jobs SET snapshot=json_set(snapshot,'$.authored',json(?)) WHERE id=?").run(JSON.stringify(authored), job.id);
  } finally { db.close(); }
  return authored;
}
