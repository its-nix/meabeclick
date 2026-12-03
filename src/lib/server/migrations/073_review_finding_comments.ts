/** Reviewer findings posted as private Drive comments, the tutor's disposition of each,
 * reviewer counterexamples (append-only) and the single review-only recheck per lesson candidate. */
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
 write_pending INTEGER NOT NULL DEFAULT 0 CHECK(write_pending IN (0,1)),
 state TEXT NOT NULL DEFAULT 'posting' CHECK(state IN ('posting','posted')),
 disposition TEXT NOT NULL DEFAULT 'pending' CHECK(disposition IN ('pending','accepted','disputed','correction')),
 tutor_reply_id TEXT,
 tutor_reply_created_at TEXT,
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
 UNIQUE(finding_id,tutor_reply_id,tutor_reply)
);
-- The historical run keeps the consumed budget even when a newer run replaces it.
ALTER TABLE learning_feedback_runs ADD COLUMN recheck_lineage TEXT;
ALTER TABLE learning_feedback_runs ADD COLUMN recheck_scope TEXT;
ALTER TABLE learning_feedback_runs ADD COLUMN recheck_state TEXT CHECK(recheck_state IN ('started','completed'));
ALTER TABLE learning_feedback_runs ADD COLUMN recheck_outcome TEXT;
ALTER TABLE learning_feedback_runs ADD COLUMN recheck_notified_at TEXT;
ALTER TABLE learning_feedback_runs ADD COLUMN recheck_decisions TEXT;
CREATE UNIQUE INDEX learning_feedback_recheck_lineage ON learning_feedback_runs(recheck_lineage)
 WHERE recheck_lineage IS NOT NULL;
`;
