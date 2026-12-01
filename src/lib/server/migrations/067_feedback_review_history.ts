/** Retain retry evidence and fence an unfinished native homework edit across worker restarts. */
export const sql = `
ALTER TABLE learning_feedback_runs ADD COLUMN prior_reviews TEXT NOT NULL DEFAULT '[]';
ALTER TABLE learning_feedback_runs ADD COLUMN homework_edit_pending INTEGER NOT NULL DEFAULT 0;
UPDATE learning_feedback_runs AS r SET homework_edit_pending=1
 WHERE accepted_at IS NOT NULL AND state NOT IN ('accepted','cancelled')
 AND json_array_length(proposal,'$.patches')>0
 AND EXISTS(SELECT 1 FROM learning_feedback_artifacts a WHERE a.file_id=r.file_id AND a.kind='homework')
 AND NOT EXISTS(SELECT 1 FROM native_homework_delivery d WHERE d.doc_id=r.file_id)
 AND NOT EXISTS(SELECT 1 FROM learning_feedback_runs n WHERE n.file_id=r.file_id AND n.id>r.id
   AND n.state='accepted' AND json_array_length(n.proposal,'$.patches')>0);
`;
