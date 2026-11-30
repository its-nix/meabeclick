// Old manual tasks contain no reliable evidence of which tutor wrote them.
export const sql = `
ALTER TABLE homework ADD COLUMN assigned_by_teacher_id INTEGER REFERENCES teachers(id);
`;
