export const sql = `
ALTER TABLE bookings_v2 ADD COLUMN calendar_occurrence_start TEXT;

-- Keep the linked occurrence's start when a booking moves. Existing links
-- acquire their anchor on the first move after this migration.
CREATE TRIGGER bookings_calendar_occurrence_start
AFTER UPDATE OF start, calendar_event_id ON bookings_v2
WHEN NEW.calendar_event_id IS NOT OLD.calendar_event_id
  OR (NEW.calendar_event_id IS NOT NULL AND OLD.calendar_occurrence_start IS NULL AND NEW.start IS NOT OLD.start)
BEGIN
  UPDATE bookings_v2 SET calendar_occurrence_start = CASE
    WHEN NEW.calendar_event_id IS NULL THEN NULL
    WHEN NEW.calendar_event_id IS NOT OLD.calendar_event_id THEN NEW.start
    ELSE OLD.start END
  WHERE id = NEW.id;
END;
`;
