/**
 * Curated, evidence-tagged student learning memory (learning-loops spec, package 7).
 *
 * An item is one statement about one student. Its tier says how much it can be
 * trusted, its section says who may read it, and its source says where it came
 * from. Model-inferred items start `proposed` and stay hypotheses until the tutor
 * confirms them. Measured evidence (grades, game results) is never student-visible.
 *
 * Consolidation never deletes: it records a proposal that the tutor accepts or
 * rejects. The Doc tables let the one-way Google sync skip unchanged writes and
 * make comment creation and dispositions replay-safe.
 */
export const sql = `
CREATE TABLE student_memory_items (
 id INTEGER PRIMARY KEY,
 student_id INTEGER NOT NULL REFERENCES students_v2(id),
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
 CHECK ((tier = 'inferred') = (source_kind IN ('generation','review','chat')))
);
CREATE UNIQUE INDEX student_memory_items_dedupe ON student_memory_items(student_id, tier, text_key, source_kind, source_ref);
CREATE INDEX student_memory_items_student ON student_memory_items(student_id, state, section);
CREATE INDEX student_memory_items_source ON student_memory_items(student_id, source_kind, source_ref);
CREATE TABLE student_memory_changes (
 id INTEGER PRIMARY KEY,
 student_id INTEGER NOT NULL REFERENCES students_v2(id),
 kind TEXT NOT NULL CHECK (kind IN ('merge','retire')),
 keep_item_id INTEGER REFERENCES student_memory_items(id),
 item_ids TEXT NOT NULL,
 reason TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','accepted','rejected')),
 created_at TEXT NOT NULL,
 decided_at TEXT,
 decided_by TEXT,
 UNIQUE (student_id, kind, item_ids)
);
CREATE TABLE student_memory_docs (
 student_id INTEGER PRIMARY KEY REFERENCES students_v2(id),
 file_id TEXT NOT NULL UNIQUE,
 content_hash TEXT,
 synced_at TEXT
);
CREATE TABLE student_memory_comments (
 file_id TEXT NOT NULL,
 target TEXT NOT NULL,
 comment_id TEXT NOT NULL,
 decided_reply_id TEXT,
 PRIMARY KEY (file_id, target)
);
`;
