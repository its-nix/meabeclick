export const sql = `
ALTER TABLE native_lesson_jobs ADD COLUMN lease_expiries INTEGER NOT NULL DEFAULT 0 CHECK (lease_expiries >= 0);
`;
