/**
 * Booking writes create one charge per reservation, but older schemas did not
 * enforce that rule. If duplicate live charges exist, index creation fails and
 * the migration rolls back. Reconcile the charges before retrying the deploy.
 * Historical paid rows have no known settlement timestamp.
 */
export const sql = `
ALTER TABLE payments ADD COLUMN paid_at TEXT;
ALTER TABLE payments ADD COLUMN paid_note TEXT;

CREATE UNIQUE INDEX idx_payments_live_booking ON payments(booking_id)
  WHERE booking_id IS NOT NULL AND status != 'void';

CREATE TABLE payment_events (
  id          INTEGER PRIMARY KEY,
  payment_id  INTEGER NOT NULL REFERENCES payments(id),
  from_status TEXT NOT NULL,
  to_status   TEXT NOT NULL,
  source      TEXT NOT NULL,
  actor       TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL
);
`;
