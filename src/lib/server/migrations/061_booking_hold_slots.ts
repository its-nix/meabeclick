export const sql = `
ALTER TABLE pending_bookings ADD COLUMN validated_intake TEXT;
CREATE TABLE booking_hold_slots (
  hold_id INTEGER NOT NULL REFERENCES pending_bookings(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES students_v2(id) ON DELETE SET NULL,
  start TEXT NOT NULL,
  "end" TEXT NOT NULL,
  PRIMARY KEY (hold_id, start)
);
INSERT INTO booking_hold_slots (hold_id, student_id, start, "end")
SELECT p.id, s.id, p.start, p."end" FROM pending_bookings p
LEFT JOIN students_v2 s ON s.account_id = p.account_id AND s.name = trim(json_extract(p.body, '$.name'))
WHERE p.status = 'pending';
`;
