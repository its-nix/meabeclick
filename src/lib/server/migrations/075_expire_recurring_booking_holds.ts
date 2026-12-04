/** Release unconfirmed weekly series while keeping booked lessons and their receipts. */
export const sql = `
UPDATE pending_bookings
SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'pending'
  AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  AND CASE WHEN json_valid(body) THEN json_extract(body, '$.weeks') > 1 ELSE false END;
`;
