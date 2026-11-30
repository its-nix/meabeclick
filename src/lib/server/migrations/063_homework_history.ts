export const sql = `
CREATE TABLE native_homework_documents (
 student_id INTEGER NOT NULL REFERENCES students_v2(id) ON DELETE CASCADE,
 material_id TEXT NOT NULL,
 doc_id TEXT NOT NULL,
 homework_id INTEGER NOT NULL UNIQUE,
 PRIMARY KEY (student_id, material_id, doc_id)
);
INSERT INTO native_homework_documents(student_id,material_id,doc_id,homework_id)
 SELECT student_id,material_id,doc_id,homework_id FROM native_homework_delivery WHERE homework_id IS NOT NULL;

CREATE TABLE deleted_written_homework (
 student_id INTEGER NOT NULL REFERENCES students_v2(id) ON DELETE CASCADE,
 task TEXT NOT NULL,
 PRIMARY KEY(student_id, task)
);
`;
