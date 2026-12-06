export const sql = `
ALTER TABLE booking_questionnaires ADD COLUMN generation_started_at TEXT;
ALTER TABLE booking_questionnaires ADD COLUMN generation_failure TEXT;
`;
