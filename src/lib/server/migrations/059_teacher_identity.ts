export const sql = `
ALTER TABLE teachers ADD COLUMN email TEXT COLLATE NOCASE;
CREATE UNIQUE INDEX teachers_email_unique ON teachers(email);
ALTER TABLE teachers ADD COLUMN role TEXT NOT NULL DEFAULT 'tutor' CHECK (role IN ('owner', 'tutor'));

UPDATE teachers SET role = 'owner'
WHERE id = (SELECT MIN(id) FROM teachers WHERE active = 1)
  AND NOT EXISTS (SELECT 1 FROM teachers WHERE role = 'owner');

-- Keep inactive staff disabled while preserving the existing administrator password login.
INSERT INTO teachers(name, active, role)
SELECT 'מנהל המערכת', 1, 'owner'
WHERE NOT EXISTS (SELECT 1 FROM teachers WHERE active = 1);

-- A booking whose calendar write failed (broken Service Account) used to
-- fail completely or fail silently — the booking is still saved and the
-- tutor emailed either way, but this is what lets the dashboard show her
-- an unmissable banner instead of relying on her reading every email.
CREATE TABLE IF NOT EXISTS calendar_failures (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  name     TEXT NOT NULL,
  start    TEXT NOT NULL,
  message  TEXT,
  at       TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE calendar_failures ADD COLUMN teacher_id INTEGER REFERENCES teachers(id);
`;
