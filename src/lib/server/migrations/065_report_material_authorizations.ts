// A confirmed report may authorize a registered material independently of its Sheet coordinates.
// Keep revoked decisions so a later retry cannot resurrect a tutor's withdrawal.
export const sql = `
CREATE TABLE report_material_authorizations (
 workspace TEXT NOT NULL,
 material_id TEXT NOT NULL,
 booking_id INTEGER NOT NULL REFERENCES bookings_v2(id) ON DELETE CASCADE,
 receipt_release TEXT NOT NULL,
 signature TEXT NOT NULL,
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
 PRIMARY KEY (workspace,material_id)
);
`;
