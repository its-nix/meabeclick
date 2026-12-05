# Feedback and independent review

Leave comments directly on registered private Google Slides or homework Docs.
Select the relevant text/object and describe what is confusing or what should
change. A slide number or exact quote helps when Google's comment anchor is
unavailable. The teaching index also accepts file-level comments about the process;
these can propose future guidance but never change student records.

In the existing teaching Sheet, open **Learning Reviews**. Its file titles link to
the corresponding artefact. The adjacent **Learning Feedback** tab gathers the
original comments, proposed wording and independent verification findings.

1. Finish a batch of comments, then select **מוכן לסוכן** in that file's action cell.
2. The worker proposes corrections. A fresh agent using the same model reviews
   the proposal without the creator's conversation, reasoning or self-rating.
3. Review the proposed old/new wording. Select **אישור · בדיקה N.A** to accept that
   exact review attempt. An offline selection for an older version cannot approve
   a newer proposal. Choose the token-specific request-changes action to reject it;
   add the missing feedback and submit Ready again.
4. Accepted text changes preserve native file IDs and presenter notes. The worker
   captures actual revised Google Slides thumbnails or a Docs-exported PDF and
   starts another fresh review. Threads resolve only after successful verification.
   If the file or comments changed during review, approval is blocked. A failed
   final check retains its findings and leaves the private file awaiting repair.
5. A suggested instruction for future generation needs its own explicit approval
   after the individual review has been accepted. Accepting a deck alone never
   changes future lessons. Approved instructions appear as separate policy rows,
   each with its own token-specific revoke action and retained audit history.

`STUDENT_MEMORY_SYNC_ENABLED` controls consolidation proposals and review in
the per-student `זיכרון למידה` Doc. It is off by default for the MVP.
`LEARNING_FEEDBACK_ENABLED` continues to control teaching feedback.
Existing learning-memory Docs are frozen at their last sync, including any
open proposal threads. Replies in those Docs are no longer processed while
sync is off. Tutors should use lesson reports and practice records for current
student history and continue sending teaching feedback on lesson files.
Rule replay uses candidates whose original verdict and replay use the same
factual memory inputs. Verdicts based on hypotheses remain in the audit history.

## Replay rollout and manual restore

Owner check, 2026-12-06. Production feedback and authoring are on. Staging
feedback is unset. Replay is unset and off in both. The runtime keeps reusable
rules pending while replay is off. With feedback enabled, runtime health reports
`feedback_policy_replay_disabled` when a rule is pending. Artifact corrections
can proceed with replay off. Enabling replay is a separate owner decision.
Activating a reusable rule still requires a passing replay and owner approval.

`feedback_restore_failed` — open the draft from **Learning Reviews**. Compare
the proposal and Google version history. Restore only the old wording and
preserve later edits. Use a replacement for delivered homework. Choose
**מוכן לסוכן** and keep delivery held until verification passes.

The collector runs every five minutes when LEARNING_FEEDBACK_ENABLED=true. It
polls at most 50 artefacts per cycle in rotation, processes a bounded serial batch,
and pauses new proposals after shared authentication/quota failure. Google API
errors and engine failures remain visible; they do not become approvals.
Notification retries use a durable outbox and stable thread markers. They never
regenerate a lesson or downgrade a verified file when a reply fails. New human
replies keep a thread open even if an older verification notification arrives late.

## Scope and safety

Current automatic edits are wording-only, with exact expected text, fixed API
operations, native revision guards and unchanged numeric/mathematical tokens.
Diagram, layout, executable game and code changes remain explicit generator-change
requests. Storing a suggestion does not mean an unsupported change was implemented.
The reviewer skill explains how an agent picks up these requests, changes the
shared mechanism, tests it and goes through the normal PR/deployment workflow.

Review previews for initial generation capture actual native drawing calls before
Google conversion and real student-player states at desktop and mobile sizes. Feedback verification captures current native Google output.
Both are static evidence; neither claims live animation playback was watched.
Deterministic mathematical/source checks remain mandatory. A model's approval is
additional evidence, not proof of learning quality. All student delivery remains
owner-review gated. No results, mastery, payment or assignment release is written.

A generated booking draft receives at most one automatic creator repair. Review
reports bind the exact candidate, model, review policy, renderer and image evidence.
Unpublished approvals are renewed after renderer/review-policy changes. A sealed
publication retry reuses its exact old files and matching original approval.

## Connection and operations

Use the existing personal Drive connection with restricted drive.file access. It
can access files created by the site; files imported through another OAuth client
are not implicitly granted to the site. The one-time private sample bootstrap
creates a site-managed review candidate without a fake student booking. Verify the
replacement before archiving a previous candidate; preserve existing comments.

Enable Drive, Sheets, Slides and Docs APIs in the website's Cloud project. Runtime
needs the installed Codex CLI and Poppler for bounded Docs PDF previews. Provider
credentials are unchanged; a separate Claude/Grok subscription is not required.

Tutor-only GET /api/learning-feedback exposes status; POST supports tick and the
idempotent bootstrap-sample action. It does not accept a client-supplied validation
or approval. Human control happens through token-bound Sheet actions. Operational
leases/audit are in SQLite; review content and controls remain in personal Drive.

The canonical skill is skills/meabeclick-learning-reviewer/SKILL.md. Runtime policy
is src/lib/learning/deck/review-rules.ts; installing a skill does not schedule jobs.

### Shareable evidence

The owner can export the JSON response from `GET /api/learning-feedback?view=evidence`.
This projection contains fixed topic, state and failure labels, review and patch counts,
hashes and source paths. The ordinary tutor view and the Google Sheet retain the
exact guidance, private comments, proposed wording, file IDs and native evidence.

- `openFeedback` counts unresolved human threads by material kind and current state.
  `reviews` identifies each exact attempt and distinguishes wording edits, future
  guidance and requests for a generator change. `failures` counts attempts per
  failure category and per failed reviewer check. A single attempt can fail multiple checks.
- `proposalReview` and `appliedReview` show independent decisions and image coverage
  before application and on the resulting native file. A null stage means no
  recorded evaluation. The private review contains individual findings.
- `baseRules` identifies shipped authoring, mathematical validation and review
  sources. A dynamic rule has a fixed topic, guidance digest, originating review,
  input fingerprint and active/revoked state. Legacy unlabelled proposals appear
  as unclassified. The rule topic describes the proposal broadly. Exact language
  can contain private details and stays with the tutor.
- `previousAttempts` retains blocked and rejected decisions when Ready retries
  identical input or a previously blocked application resumes. Editing the source
  preserves the failure category on the superseded review. Collection begins with migration 67. Historical retries
  overwritten before that migration cannot be reconstructed.
- `lessonsWithCurrentPolicy` counts persisted authored booking drafts bearing
  the current guidance-set digest. This measures policy uptake. It cannot
  establish student progress or isolate an individual rule's causal effect.
  `delivery` gives durable notification counts. `collector` shows whether
  the worker is running and its last completed cycle since process start.

The venture lead can use this export alongside the sanitized case history in
`docs/quality/learning-feedback.md`. Human teaching decisions and feedback actions
continue through the existing Sheet. Hermes can consume the exported evidence.

A booking remains in review after homework delivery. Before applying a correction to a booking file, the worker reads the native material and assignment rows. Only an unpublished draft is editable. The delivery ledger protects named and unlisted worksheets, including withdrawn copies with student work. Starting an edit reserves a private homework document against delivery. The reservation survives a failed native review, an amended comment and a restart. A subsequent correction supplies the earlier unresolved patches and comments to the fresh reviewer of the whole resulting document. A passing verification clears the covered attempts. The export reports the number of held documents in `homeworkHeldForVerification`.

If an owner selects release while a correction awaits verification, return the undelivered material and assignment to draft, complete verification, then approve the release. A worksheet already delivered to a student requires a separate replacement.
