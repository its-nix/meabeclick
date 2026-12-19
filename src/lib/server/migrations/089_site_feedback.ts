/**
 * Migration 089 — messages from the public /feedback page.
 *
 * `site_feedback` holds the visitor's message, the page they were on, and the
 * state of filing it as a GitHub issue (`sent_at`, `issue_url`, `attempts`).
 * The message is saved here first, so a GitHub outage never loses it; unsent
 * rows with fewer than 5 attempts are retried on later submissions.
 *
 * The table never holds an IP, name or contact detail: the form has no such
 * field, and no cookie or session id is stored beside the message.
 * See docs/superpowers/specs/2026-12-17-site-feedback-form-design.md.
 */
export const sql = `
CREATE TABLE site_feedback (
  -- AUTOINCREMENT: a deleted row's id is never reused, so a request still in
  -- flight for a deleted row cannot write its result onto another visitor's row.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message TEXT NOT NULL,
  page TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  issue_url TEXT,
  attempts INTEGER NOT NULL DEFAULT 0
);
`;
