// Durable practice claims and a review retry budget independent of approval tokens.
export const sql = `
ALTER TABLE native_practice_candidates ADD COLUMN lease_until TEXT;
ALTER TABLE native_practice_candidates ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE native_practice_candidates ADD COLUMN claim_token TEXT;
ALTER TABLE learning_feedback_runs ADD COLUMN review_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE learning_feedback_runs ADD COLUMN apply_attempts INTEGER NOT NULL DEFAULT 0;
UPDATE learning_feedback_runs SET review_attempts=MIN(attempts,1) WHERE state='working';
UPDATE learning_feedback_runs SET apply_attempts=1 WHERE state='applying';
`;
