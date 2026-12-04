/**
 * Curated, evidence-tagged student learning memory (learning-loops spec, package 7).
 *
 * Numbered 074: 072 (rule levels) and 073 (review finding comments) are
 * allocated to other open PRs, and the runner applies whichever is missing in
 * any order.
 *
 * An item is one statement about one student. Its tier says how much it can be
 * trusted, its section says who may read it, and its source says where it came
 * from. Model-inferred items are inserted only as `proposed` (enforced by a
 * trigger, so no code path can insert a pre-confirmed hypothesis) and there is
 * at most one inferred row per student and normalized text, so a statement is
 * proposed once across all runs and a rejected one is never proposed again.
 * Measured evidence (grades, game results) is never student-visible.
 *
 * Consolidation never deletes: it records a proposal, with a snapshot of the
 * items it was computed from, that the tutor accepts or rejects. An acceptance
 * whose items no longer match the snapshot goes `stale` and changes nothing.
 *
 * Memory is derived data, so it cascades with the student: memory rows alone
 * never block deleting a student, while lesson and payment history still do.
 */
export const sql = `
CREATE TABLE student_memory_items (
 id INTEGER PRIMARY KEY,
 student_id INTEGER NOT NULL REFERENCES students_v2(id) ON DELETE CASCADE,
 tier TEXT NOT NULL CHECK (tier IN ('confirmed','measured','family','inferred')),
 section TEXT NOT NULL CHECK (section IN ('student-visible','tutor-private')),
 text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
 text_key TEXT NOT NULL,
 source_kind TEXT NOT NULL CHECK (source_kind IN ('report','plan','homework','native-result','intake','tutor','generation','review','chat')),
 source_ref TEXT NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 200),
 subject_key TEXT,
 state TEXT NOT NULL CHECK (state IN ('proposed','confirmed','rejected','retired')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 decided_at TEXT,
 decided_by TEXT,
 CHECK (NOT (tier = 'measured' AND section = 'student-visible')),
 CHECK (tier = 'inferred' OR state <> 'proposed'),
 CHECK (tier <> 'inferred' OR section = 'tutor-private'),
 CHECK ((tier = 'inferred') = (source_kind IN ('generation','review','chat')))
);
CREATE UNIQUE INDEX student_memory_items_dedupe ON student_memory_items(student_id, tier, text_key, source_kind, source_ref);
CREATE UNIQUE INDEX student_memory_items_hypothesis ON student_memory_items(student_id, text_key) WHERE tier = 'inferred';
CREATE INDEX student_memory_items_student ON student_memory_items(student_id, state, section);
CREATE INDEX student_memory_items_source ON student_memory_items(student_id, source_kind, source_ref);
CREATE TRIGGER student_memory_items_inferred_proposed BEFORE INSERT ON student_memory_items
 WHEN NEW.tier = 'inferred' AND NEW.state <> 'proposed'
 BEGIN SELECT RAISE(ABORT, 'inferred memory items are inserted only as proposed'); END;
CREATE TABLE student_memory_changes (
 id INTEGER PRIMARY KEY,
 student_id INTEGER NOT NULL REFERENCES students_v2(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK (kind IN ('merge','retire')),
 keep_item_id INTEGER REFERENCES student_memory_items(id) ON DELETE CASCADE,
 item_ids TEXT NOT NULL,
 snapshot TEXT NOT NULL,
 reason TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','accepted','rejected','stale')),
 created_at TEXT NOT NULL,
 decided_at TEXT,
 decided_by TEXT,
 UNIQUE (student_id, kind, item_ids, snapshot)
);
`;
