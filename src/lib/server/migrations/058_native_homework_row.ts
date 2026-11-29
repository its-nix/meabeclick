/**
 * A delivered native homework Doc becomes one row of the existing `homework`
 * table (so it can be submitted, graded and counted as plan evidence). This
 * column is the idempotency key: the delivery row remembers the homework row
 * made for it. No foreign key on purpose: if the tutor deletes that homework,
 * a later sync must not quietly make it again.
 */
export const sql = `
ALTER TABLE native_homework_delivery ADD COLUMN homework_id INTEGER;
-- Existing deliveries are published again with their homework row on the next sync.
UPDATE native_homework_delivery SET ready=0;
CREATE UNIQUE INDEX native_homework_delivery_homework ON native_homework_delivery(homework_id) WHERE homework_id IS NOT NULL;
`;
