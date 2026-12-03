# Native preparation retry contract

Scope: recovery of a failed unpublished booking job through the existing native lesson endpoint and worker. This adds no scheduler, model call, Google call, delivery authorization or approval. The independent acceptance audit of 2026-11-30 remains authoritative and unchanged. Integration belongs in existing PR165.

## Normal authenticated action

An active owner or the booking's currently assigned tutor can submit:

```http
POST /api/native-lessons/<bookingId>
Content-Type: application/json

{"action":"retry","studentId":<stored student id>,"attempt":<observed job attempts>}
```

Use the ordinary authenticated application session and same-origin API. No preparation text, replacement brief, fabricated questionnaire answers or SQL mutation is needed. The dashboard exposes the same action only for eligible jobs while authoring is enabled.

The endpoint rechecks the tutor's current role/activity and booking scope after reading the request body. The helper repeats authorization inside the write transaction. The student must match the stored job. Only a terminal failed job, with `retryAt=null` and attempts 1 or 2, may move to queued. Future confirmed booking identity, enrollment, teacher, subject, level, start and duration must still match its snapshot. Existing bundle/publication state, approval markers, approved games, report material authorization, delivery intents and homework delivery records prevent reopening. Scheduled automatic backoff is left alone.

The action clears the current failure/lease fields and queues the same job; it never resets attempts or writes its snapshot. The observed attempt fences stale requests. A duplicate observing that queued retry or its live next lease returns the existing job without another transition. An old request after the new attempt fails cannot authorize a further attempt. Review/completed/sealed jobs are never reopened by this action.

The existing claim increments attempts, applies the existing horizon/student serialization/lease rules and refreshes only unauthored evidence. Cached authored snapshots retain their exact version, contextHash, authoringFingerprint, brief and unknown readiness. No target metadata is patched into a historical snapshot. The existing worker checks booking identity again at its checkpoints, including after awaited generation/publication/registration. Its normal rendering, fresh review, bounded repair, publication and private-review guards still apply. A local alignment correction can therefore send an unpublished cached candidate to fresh review; this action does not supply that correction or guarantee a review pass.

## Parent's safe single-retry procedure (not executed here)

1. Integrate the parallel goal-recognition correction with this change in PR165 and run the combined tests. Keep the original audit and all historical live receipts.
2. Before starting any live worker, reconcile the retained isolated synthetic environment and actual source identity against `<private-evidence-path>`, `AUTHORED-CANDIDATE.json` and `ALIGNMENT-REPLAY.json`. Do not rebook A, recreate its candidate or rewrite its saved brief. Retain B's queued/outside-horizon state and existing operational isolation/spend limits.
3. Through the ordinary authenticated GET for the exact existing booking, verify failed/native_review_blocked, attempt 1, null retryAt, null bundle, no approval/delivery, unchanged booking scope and the original cached authoring identity/readiness. If these facts differ or the booking is now past, stop and reconcile; do not relax guards or repair the DB manually.
4. Submit exactly one normal POST with action retry, the stored studentId and observed attempt 1. Retain its response. The existing worker may claim immediately; reconcile current state through the normal GET rather than treating the POST's queued response as a review success.
5. Verify attempt 2 reuses the cached candidate and original provenance, then retain actual renderer/reviewer/publication outcomes. A failure is a failure; do not loop retries. A successful private draft still needs actual visual inspection and human teaching approval before any delivery. Existing automatic transient backoff remains in force; the new explicit action does not disable it.

## Local verification and limitations

Red: the new ordinary POST returned 400 because it required preparation text; the role-change regression also failed. A separate red regression demonstrated publication after booking reassignment during awaited generation. Green after the changes:

```sh
node --test tests/unit/native-preparation-retry.test.mjs tests/unit/native-lesson-jobs.test.mjs tests/unit/native-lesson-worker.test.mjs tests/unit/native-preparation-review.test.mjs tests/unit/native-booking-authoring-context.test.mjs tests/unit/native-preparation-brief.test.mjs
# 111 passed, 0 failed, 0 skipped
npm run check
# 0 errors, 3 existing warnings
npm run build
node scripts/native-authoring-manifest.mjs --check
git diff --check
```

The new API tests use real temporary SQLite state and actual route authorization, stubbing only worker wakeup. Separate tests run the real worker and preparation-review flow with a cached synthetic fixture and canonical currently recognized goal, substituting renderer, reviewer and Google boundaries. They assert exact cached provenance, unknown readiness, one fresh review, private draft registration, duplicate/stale/attempt limits, unauthorized or changed scope, cancelled/rescheduled/changed-level bookings, sealed/approved/assigned/delivery/backoff guards, unauthored claim refresh and post-await reassignment fencing.

No live model, Google, credentials, private KB/student/pricing reads, production writes, browser visual approval, human approval changes, push or deployment occurred. These tests do not prove the actual saved A goal passes the parallel parser correction or that its real candidate renders/reviews successfully. Full live acceptance remains pending. The installed learning skill's older `docs/quality/presentation-standard.md` and `interactive-learning.md` paths are absent in this checkout; PRODUCT.md, current source contracts and the authoritative audit were used.

## Independent review corrections

Review of1966a0e reproduced two gaps: NULL booking teachers followed a reassigned enrollment across generation, and the legacy preparation payload could reopen exhausted or sealed failures. Both were reproduced red through actual temporary-DB route/worker tests, then corrected. The worker captures the current student-scoped effective tutor when its run begins and checks that identity at every existing checkpoint. This metadata is process-local and never rewrites immutable cached authoring. For historical NULL bookings there is no trustworthy historical tutor attribution in the cached snapshot: current authorized enrollment assignment establishes the new run's baseline, not proof that no reassignment happened before the retry. Unchanged historical bookings remain valid.

Legacy failed-job preparation requeues now require the same retry eligibility, attempt and unpublished/unapproved guards. Ineligible cached failures no longer expose the preparation form. An already sealed, unpublished receipt paused specifically in needs-preparation can retain the existing unchanged-context resume path; approved or assigned artifacts remain fenced. Registration failures with retained receipts continue through their existing automatic backoff, not a failed-job preparation bypass. The existing sealed-registration regression now explicitly rejects that bypass and exercises the preserved automatic retry instead.

Fresh combined checks:109 tests passed across retry, worker, jobs, preparation review and actual authoring-context suites. The adversarial NULL-tutor test covers unchanged, generation, publication and registration boundaries; both POST payload branches are covered for exhausted/sealed/approved failures. Full build passed. No live retry has run; independent correction re-review subsequently passed at2e59a2e:117 focused tests and15 independent probes including48 payload/state combinations. This remains source/simulated evidence; real resumption is separate.
