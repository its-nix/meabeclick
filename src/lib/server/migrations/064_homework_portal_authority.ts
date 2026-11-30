// Before native delivery, any written row made the table authoritative for
// that learner. Deleted rows have no history from which to recover task names.
export const sql = `
CREATE TABLE homework_portal_authority (
 student_id INTEGER PRIMARY KEY REFERENCES students_v2(id) ON DELETE CASCADE
);
INSERT INTO homework_portal_authority(student_id)
 SELECT DISTINCT h.student_id FROM homework h
 WHERE NOT EXISTS (SELECT 1 FROM native_homework_documents d WHERE d.homework_id = h.id)
 AND NOT EXISTS (SELECT 1 FROM native_homework_delivery d WHERE d.homework_id = h.id);
`;
