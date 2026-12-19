# Site feedback form → GitHub issue (design)

Status: approved by the owner on 2026-12-17 (in conversation).

## Intent
Visitors can leave feedback on the site. Each submission becomes a GitHub
issue in this repo with no manual copying. The visitor never sees GitHub.

## Goals
- A Hebrew `/feedback` page, linked from the footer.
- `POST /api/feedback` creates an issue labelled `site-feedback`.
- No feedback is lost if GitHub is down.

## Non-goals
- Replying to the visitor, accounts, attachments, a triage UI.
- Moving feedback to any other repo (the owner chose this public repo).

## Anti-goals
- A student or parent identifier reaching the public issue tracker.
- The form becoming an open spam or abuse channel.

## Constraints
- **The repo is public.** Issues are world-readable and may be indexed.
  `CLAUDE.md` forbids customer identifiers on GitHub, so the owner's choice
  is honoured with safeguards, not by ignoring the rule:
  - Fields: message (required, max 2000 chars) and page (optional). No
    name, email or phone field.
  - A visible warning not to write names or phone numbers.
  - Server-side redaction of phone-number-like and email-like strings
    before the issue is created. Redaction is best effort, not a guarantee.
  - The issue holds no IP, no cookie id and no session data.
- The GitHub token needs only "Issues: write" on this one repo. It is read
  from an environment variable on the server (`GITHUB_FEEDBACK_TOKEN`) and
  never committed. If it is unset, the endpoint still stores the message.
- Public endpoint: honeypot field, per-IP rate limit (same in-memory
  pattern as `events-rate-limit.ts`), global hourly cap.

## Approaches
1. **Server creates the issue directly (chosen).** The endpoint stores the
   message in the database first, then calls the GitHub API. Simple, one
   moving part, nothing lost on failure.
2. Queue plus background worker. More robust retries, but a new worker for
   a low-volume form. Rejected as too much.
3. Third-party form service that makes issues. Sends visitor text to an
   outside service; rejected on privacy grounds.

## Behaviour
- Success or GitHub failure both show "תודה!" to the visitor. A failure is
  logged and the stored row is marked unsent so it can be retried.
- Issue title: first line of the redacted message, cut to 80 chars. Body:
  redacted message and page. Label: `site-feedback`.

## Left to the builder
Exact wording and styling (follow the existing site style and RTL rules),
table name and migration number, retry mechanism for unsent rows (a
simple retry on the next submission is enough), test layout.
