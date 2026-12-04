/** Reuse PR178's durable homework hold without changing assigned/history records. */
export const sql = `
ALTER TABLE learning_feedback_runs ADD COLUMN prior_reviews TEXT NOT NULL DEFAULT '[]';
ALTER TABLE learning_feedback_runs ADD COLUMN homework_edit_pending INTEGER NOT NULL DEFAULT 0;
UPDATE learning_feedback_runs AS r SET homework_edit_pending=1
 WHERE accepted_at IS NOT NULL
 AND (state<>'accepted' OR json_extract(result,'$.validation.status') IS NOT 'pass')
 AND json_array_length(proposal,'$.patches')>0
 AND EXISTS(SELECT 1 FROM learning_feedback_artifacts a WHERE a.file_id=r.file_id AND a.kind='homework');
CREATE INDEX learning_feedback_homework_hold ON learning_feedback_runs(file_id) WHERE homework_edit_pending=1;
`;
