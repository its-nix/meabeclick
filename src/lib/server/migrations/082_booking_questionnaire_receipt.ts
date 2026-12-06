export const sql = `
ALTER TABLE booking_questionnaires ADD COLUMN fallback_presented_at TEXT;
ALTER TABLE booking_questionnaires ADD COLUMN generation_finished_at TEXT;
`;
