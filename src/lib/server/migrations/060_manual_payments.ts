export const sql = `
ALTER TABLE payment_events ADD COLUMN note TEXT;
ALTER TABLE payments ADD COLUMN paid_method TEXT
  CHECK (paid_method IN ('cash', 'bit', 'transfer', 'paybox', 'other'));
ALTER TABLE payments ADD COLUMN manual_added_at TEXT;
ALTER TABLE payments ADD COLUMN manual_added_as TEXT
  CHECK (manual_added_as IN ('owed', 'paid'));
`;
