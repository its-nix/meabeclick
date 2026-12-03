import type { DatabaseSync } from 'node:sqlite';
import { sql as coveragePractice } from './068_coverage_practice.ts';
import {sql} from './068_homework_assigner.ts';
export {sql};

export function apply(db: DatabaseSync) {
  // Released main stamped 068 for homework authorship, skipping the candidate's practice schema.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='native_practice_candidates'").get()) db.exec(coveragePractice);
  if (!db.prepare('PRAGMA table_info(homework)').all().some(row => row.name === 'assigned_by_teacher_id')) db.exec(sql);
}
