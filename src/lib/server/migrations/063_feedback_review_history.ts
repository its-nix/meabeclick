/** Preserve the decision on an exact attempt when a tutor retries the same input. */
export const sql = `ALTER TABLE learning_feedback_runs ADD COLUMN prior_reviews TEXT NOT NULL DEFAULT '[]';`;
