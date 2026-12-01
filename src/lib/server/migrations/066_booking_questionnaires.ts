/** One bounded model attempt and exact family answers per confirmed lesson. */
export const sql = `
CREATE TABLE booking_questionnaires (
 booking_id INTEGER PRIMARY KEY REFERENCES bookings_v2(id) ON DELETE CASCADE,
 student_id INTEGER NOT NULL REFERENCES students_v2(id) ON DELETE CASCADE,
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 evidence_json TEXT NOT NULL,
 evidence_hash TEXT NOT NULL,
 result_json TEXT NOT NULL,
 answers_json TEXT,
 created_at TEXT NOT NULL,
 answered_at TEXT
);
CREATE INDEX booking_questionnaires_account ON booking_questionnaires(account_id,created_at);
`;
