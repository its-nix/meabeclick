export const sql = `
ALTER TABLE bookings_v2 ADD COLUMN event_calendar_id TEXT;
ALTER TABLE bookings_v2 ADD COLUMN event_create_pending INTEGER NOT NULL DEFAULT 0;

-- Earlier releases stored only the event id. Capture the best available
-- calendar before an assignment or tutor setting can change.
UPDATE bookings_v2 SET event_calendar_id = (
  SELECT calendar_id FROM teachers WHERE id = COALESCE(bookings_v2.teacher_id,
    (SELECT MIN(id) FROM teachers WHERE active = 1))
) WHERE calendar_event_id IS NOT NULL;
`;
