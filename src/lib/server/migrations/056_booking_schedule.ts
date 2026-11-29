export const sql = `
ALTER TABLE bookings_v2 ADD COLUMN series_id INTEGER REFERENCES bookings_v2(id);
ALTER TABLE bookings_v2 ADD COLUMN calendar_event_id TEXT;
CREATE INDEX idx_bookings_v2_student ON bookings_v2(student_id);
`;
