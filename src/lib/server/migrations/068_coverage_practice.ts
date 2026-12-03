export const sql=`
CREATE TABLE native_practice_candidates (
 release_id TEXT PRIMARY KEY,
 booking_id INTEGER NOT NULL REFERENCES bookings_v2(id),
 state TEXT NOT NULL CHECK(state IN ('preparing','review','approved','failed')),
 candidate TEXT,
 preparation TEXT,
 error TEXT
);
`;
