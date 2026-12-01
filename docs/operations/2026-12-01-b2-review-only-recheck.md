# B2 one-time review-only recheck

Authorization source: the user's explicit instruction relayed to this implementation worker on 2026-12-01: “Allow one review-only recheck” of exhausted B2 after evidence revision, preserving all three failed attempts and repair history, with no creator call and all review/approval gates. This is an operational exception for this retained synthetic acceptance booking, not approval of its teaching content, release, delivery, or a general retry extension. The original independent acceptance audit and A/B/B2 live records remain unchanged; the old unknown handoff stays unknown.

Implementation/source and mocked regressions are **SIMULATED_VERIFIED**, not live acceptance. No model, Google, remote host, deployment, push, approval or delivery action was performed by this worker. The sanitized local references `<private-evidence-path>`, `FINAL-REVIEW.json` and `AUTHORED-CANDIDATE.json` supply historical identity only. Do not copy private runtime configuration, cookies, student/family prose or provider logs into this repository or API payload.

The default is OFF. There is no public UI or new endpoint. Normal preparation/retry caps stay at three. Only a current active owner can submit the distinct action on the existing API; assignment and role are checked again after reading the body, and the helper repeats owner and booking checks inside its write transaction. A historical NULL booking teacher also fences enrollment-assignment changes across the body await. Historical pre-request reassignment cannot be inferred from an old NULL snapshot; the current effective teacher establishes the reservation baseline.

## Parent's exact procedure (not executed by this worker)

1. Independently review and integrate this commit with the existing corrected renderer. Check both manifests and the focused suite. Preserve the isolated runtime's existing spend/isolation controls and all prior evidence. Do not reset/rebook B2, modify its cached candidate or refresh its study context.
2. With the ordinary authenticated owner GET `/api/native-lessons/3`, reconcile booking 3/student 3 against the retained actual records: future confirmed start `2026-12-04T09:00:00.000Z`, attempt 3, failed `native_review_revise`, retryAt/lease/bundle null, no approvals, assignments, games, pending publication or delivery. Enrollment, teacher, subject, level, duration and start must match the stored snapshot. Validate the cached body SHA-256 and exact version `6a1f151026df09e494309db7a72f1b770c8fb6113f07e8e8ebb1437be4ba0a17`, original context `fa91989452e6447cb4f816cc22a4b9193daedd9ac2612fd825603a7a13fc29dc`, authoring fingerprint `14ee1e083c885fcf75557a3a1016b5d8766f1e8c78c445e2d2cd2e6b51a67c15`, repair count 1, unchanged brief/readiness/Q1 and parent-repair history. The failed review binding must match the retained `FINAL-REVIEW.json`: old renderer `c253849d3e9417c8ad551a305ba779dcf688b37f2ec7b4132f89a99f0a6f6f78`, evidence `c7c949a777f136af85a0ae2800283edfaf13f784b8f940a07e037c9fd480d445`, review context `2896262d75dbfe09ada756421c9bf893c24b814bc0b38f52b6d42daa4e41db78`. Stop on any mismatch, past booking or pre-existing `snapshot.reviewRecheck`; do not repair the DB to satisfy a guard.
3. Only in that already isolated runtime, configure the single operational environment value below. This is a complete tuple, not a user-text flag or a wildcard. A missing/malformed value, extra fields, mismatched job/student/attempt/content, or non-current renderer/rules rejects the request. Do not apply this grant to another booking or revise it to obtain another review. The value must not be enabled as a deployment default.

```sh
NATIVE_REVIEW_RECHECK_GRANT='{"bookingId":3,"studentId":3,"attempt":3,"candidateVersion":"6a1f151026df09e494309db7a72f1b770c8fb6113f07e8e8ebb1437be4ba0a17","rendererHash":"a1a3cf1a151c995f32c0c1892bbd501e0a1f360e6b31a1aee8d77d46876cc08d","reviewRulesHash":"ceda85cdebebb7d8087f1294d061d99b93617ff5f3d26ecf7404e3eaeb3cee9b"}'
```

4. Submit exactly once through the normal authenticated same-origin owner POST. Use the existing owner session; do not put credentials or approval text into this payload.

```http
POST /api/native-lessons/3
Content-Type: application/json

{"action":"recheck-review","studentId":3,"attempt":3,"candidateVersion":"6a1f151026df09e494309db7a72f1b770c8fb6113f07e8e8ebb1437be4ba0a17","rendererHash":"a1a3cf1a151c995f32c0c1892bbd501e0a1f360e6b31a1aee8d77d46876cc08d"}
```

5. Retain the actual HTTP response and reconcile using the normal GET. Before work, the transaction stores `snapshot.reviewRecheck` with the exact grant, immutable snapshot hash, effective teacher, and the old failed summary/report/binding in `previous`. It leaves authored content, brief, Q1, old current validation/binding and repair lineage untouched. The ordinary claim increments 3 → 4, writes `claimedAt` atomically, and never refreshes this authored snapshot. At preparation entry a separate durable `startedAt` consumes execution before rendering or a model invocation. Queued/in-flight duplicate POSTs return the same job; they cannot create a second reservation, claim or review invocation.
6. Allow at most **one fresh independent review invocation**, using the cached candidate's model and the actual current native + student renderer evidence. No creator generation, engineInfo, automatic repair, old-pass reuse or new questionnaire/context/fallback is allowed. A valid new report replaces the current validation/binding, while `previous` preserves the failed one exactly. Revise/blocked/error stops. Even a zero repair counter cannot authorize repair. Record existing safe phase/failure-persistence diagnostics and actual receipts; do not infer success from missing output or invent a receipt. If a process dies after reservation/claim/start, stop and reconcile. Consumed preparing/failed markers cannot be reclaimed or automatically backed off, including quota resets. A queued unclaimed reservation may claim once. A crash or uncertain persistence does not authorize a second paid review.
7. A pass can continue only through the existing normal native publisher/register path into private owner review, with `studentDelivery=blocked-owner-review-required`. It grants no human teaching/rule approval and no student access. A publication/registration failure also stays consumed; retaining a sealed receipt is not permission to spend another review. Preserve actual findings and all old history even if the latest report passes.
8. Remove `NATIVE_REVIEW_RECHECK_GRANT` from the isolated runtime configuration after the response/reservation is retained (the durable marker itself carries the already granted authority). Retain the marker and all receipts permanently. Restore the existing isolation/spend controls using the parent's normal cleanup procedure. Never clear the marker, reset attempts, requeue attempt 4, or use the legacy preparation form to bypass it.

## Local evidence

RED: the new real route regression failed `400 !== 200` before implementation (`<private-evidence-path>`). GREEN: the focused suite uses real isolated SQLite and the actual owner route/helper/worker, with mocked generation/reviewer/render/Google boundaries. It covers closed grants, stale/foreign bindings, owner/tutor/role/activity and NULL effective-tutor races, unchanged authored/context/fingerprint/brief/repair history, concurrent duplicate POST/claim/execution, missing/mutated cache before creator engineInfo/generate, consumed expired leases, no repair even with counter zero, sealed/approved/assigned/delivery/legacy-form guards, fresh private publication with approval still null, safe failure tracing and uncertain persistence without another invocation. Existing generic retry and recovery tests remain intact.

Commands and final results are recorded in the implementation handoff. Logs are local scratch evidence, not a live acceptance receipt. Dependency packages are existing lockfile-identical ones; generated `$app` types, Vite caches, `.svelte-kit` and build output are isolated in this checkout. No dependency installation, bulk images, Docker or full-corpus run was needed. Real native visual acceptance, independent parent review and the actual single execution remain pending.

Final local verification (Node 26.8.1, existing locked dependencies):

```sh
node --test tests/unit/native-review-recheck.test.mjs tests/unit/native-preparation-retry.test.mjs tests/unit/native-lesson-jobs.test.mjs tests/unit/native-lesson-worker.test.mjs tests/unit/native-preparation-review.test.mjs tests/unit/native-booking-authoring-context.test.mjs tests/unit/native-preparation-brief.test.mjs
# 135 passed; 0 failed/skipped, including 14 new recheck tests
npm run build
# exit 0; this checkout's generated paths and output
npm run check
# 0 errors; 3 existing warnings
node scripts/native-authoring-manifest.mjs --check
node scripts/native-renderer-manifest.mjs --check
# renderer a1a3cf1a151c995f32c0c1892bbd501e0a1f360e6b31a1aee8d77d46876cc08d
git diff --check
```

Logs: `<private-evidence-path>`, `<private-evidence-path>`, `<private-evidence-path>`. The no-creator guard mutation check also failed as required: removing only the creator-boundary guard caused the missing-cache regression to observe one forbidden stub engineInfo invocation (`<private-evidence-path>`); restoring the guard returned the suite to green. No actual engine was invoked. The initial typecheck against shared generated route paths failed; it is superseded by the successful build/typecheck with checkout-local generated `$app` paths, without changing source tsconfig or dependencies.

## Independent reservation-contention correction

Independent review reproduced a deferred-transaction upgrade conflict: two SQLite processes reading the failed row before writing could return a lock error instead of the existing same reservation. Reservation now acquires the existing immediate transaction before reading, with a scoped two-second SQLite busy timeout. A contender whose wait resolves within that bound reads the committed reservation and returns the same job. A longer lock still fails closed, without model spend; there is no unlimited wait or automatic review retry. The prior connection timeout is restored on success and rejection; restoration failure is sanitized and cannot mask the reservation outcome.

The committed cross-process regression initializes connections separately, then starts both reservations concurrently and holds the first read briefly. This isolates reservation contention from unrelated simultaneous schema boot. It reproduced queued/lock-error against the deferred implementation, then returns the same queued job twice after correction, with unchanged authored evidence and timeout restored.139 combined checks passed after the correction; the final focused recheck suite also verifies timeout restoration on a rejected grant. Build and both manifest checks passed. No actual B2 reservation or model call occurred; independent correction review remains pending.
