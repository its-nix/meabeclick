/** Reviewer findings posted as private Drive comments, the tutor's disposition of each,
 * reviewer counterexamples (append-only) and the single review-only recheck per request. */
export const sql = `
CREATE TABLE review_finding_comments (
 finding_id TEXT PRIMARY KEY,
 scope TEXT NOT NULL,
 booking_id INTEGER REFERENCES bookings_v2(id),
 run_id INTEGER REFERENCES learning_feedback_runs(id),
 file_id TEXT NOT NULL,
 finding TEXT NOT NULL,
 anchor TEXT NOT NULL,
 evidence TEXT NOT NULL,
 comment_id TEXT,
 state TEXT NOT NULL DEFAULT 'posting' CHECK(state IN ('posting','posted')),
 disposition TEXT NOT NULL DEFAULT 'pending' CHECK(disposition IN ('pending','accepted','disputed','correction')),
 tutor_reply_id TEXT,
 tutor_reply TEXT,
 acknowledged_reply_id TEXT,
 created_at TEXT NOT NULL,
 posted_at TEXT,
 disposition_at TEXT,
 updated_at TEXT NOT NULL,
 UNIQUE(file_id,comment_id)
);
CREATE INDEX review_finding_comments_scope ON review_finding_comments(scope);
CREATE TABLE review_finding_counterexamples (
 id INTEGER PRIMARY KEY,
 finding_id TEXT NOT NULL REFERENCES review_finding_comments(finding_id),
 scope TEXT NOT NULL,
 finding TEXT NOT NULL,
 evidence TEXT NOT NULL,
 tutor_reply_id TEXT NOT NULL,
 tutor_reply TEXT NOT NULL,
 created_at TEXT NOT NULL,
 UNIQUE(finding_id,tutor_reply_id)
);
CREATE TABLE review_finding_rechecks (
 run_id INTEGER NOT NULL UNIQUE REFERENCES learning_feedback_runs(id),
 scope TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'granted' CHECK(state IN ('granted','started','completed')),
 outcome TEXT,
 notified_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
`;
