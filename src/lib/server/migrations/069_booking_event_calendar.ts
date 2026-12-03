import type {DatabaseSync} from 'node:sqlite';
import {sql as questionnaire} from './066_booking_questionnaires.ts';
export const sql = `
ALTER TABLE bookings_v2 ADD COLUMN event_calendar_id TEXT;
ALTER TABLE bookings_v2 ADD COLUMN event_create_pending INTEGER NOT NULL DEFAULT 0;

-- Earlier releases stored only the event id. Capture the best available
-- calendar before an assignment or tutor setting can change.
UPDATE bookings_v2 SET event_calendar_id = (
  SELECT calendar_id FROM teachers WHERE id = COALESCE(bookings_v2.teacher_id,
    (SELECT MIN(id) FROM teachers WHERE active = 1))
) WHERE calendar_event_id IS NOT NULL;
`;

/** Main released Calendar as 066 and feedback history as 067; the reviewed candidate owns different 066/067 identities.
 * Reconcile by schema, without deleting stamps, rows, or replaying ALTERs already applied by either lineage. */
export function apply(db:DatabaseSync){
 const columns=new Set(db.prepare('PRAGMA table_info(bookings_v2)').all().map(row=>String(row.name)));
 if(!columns.has('event_calendar_id')&&!columns.has('event_create_pending'))db.exec(sql);
 else if(!columns.has('event_calendar_id')||!columns.has('event_create_pending'))throw Error('incomplete booking Calendar schema');
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='booking_questionnaires'").get())db.exec(questionnaire);
 // The strict candidate 067 already backfilled every unresolved edit. Its
 // durable flags may since have been cleared by full-Doc review; never replay it.
 const strict=db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='learning_feedback_homework_hold'").get();
 if(!strict){
  // Released main's weaker backfill can miss historical edits. Wall-clock
  // order and a newer accepted run cannot prove clearance. Require an exact
  // durable full-Doc review receipt, otherwise retain the legacy uncertainty.
  db.exec(`UPDATE learning_feedback_runs AS r SET homework_edit_pending=1
   WHERE accepted_at IS NOT NULL
   AND (state<>'accepted' OR json_extract(result,'$.validation.status') IS NOT 'pass')
   AND json_array_length(proposal,'$.patches')>0
   AND EXISTS(SELECT 1 FROM learning_feedback_artifacts a WHERE a.file_id=r.file_id AND a.kind='homework')
   AND NOT EXISTS(
    SELECT 1 FROM learning_feedback_runs v,json_each(v.result,'$.homeworkReviewedRuns') proof
    WHERE v.file_id=r.file_id AND v.id>=r.id AND v.state='accepted' AND v.accepted_at IS NOT NULL
    AND json_extract(v.result,'$.validation.status')='pass' AND json_array_length(v.proposal,'$.patches')>0
    AND json_type(v.result,'$.revision')='text' AND length(json_extract(v.result,'$.revision'))>0
    AND json_type(v.result,'$.contentHash')='text' AND length(json_extract(v.result,'$.contentHash'))>0
    AND json_type(v.result,'$.homeworkReviewedRuns')='array'
    AND CASE WHEN proof.type='object' THEN
     json_type(proof.value,'$.id')='integer' AND json_type(proof.value,'$.attempt')='integer'
     AND json_extract(proof.value,'$.id')=r.id AND json_extract(proof.value,'$.attempt')=r.attempts
     ELSE 0 END
   )`);
 }
 db.exec('CREATE INDEX IF NOT EXISTS learning_feedback_homework_hold ON learning_feedback_runs(file_id) WHERE homework_edit_pending=1');
}
