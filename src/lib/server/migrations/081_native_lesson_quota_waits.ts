export const sql = `
ALTER TABLE native_lesson_jobs ADD COLUMN quota_waits INTEGER NOT NULL DEFAULT 0 CHECK (quota_waits >= 0);
`;
