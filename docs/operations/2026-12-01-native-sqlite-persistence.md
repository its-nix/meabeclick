# Native preparation SQLite persistence correction

Base: `f9efd41` (executed runtime source `205ee83`). This is isolated implementation/regression evidence, **not acceptance**, deployment, a recovered report or authority for another B2 invocation. The original acceptance audit and once-only recheck procedure are unchanged. No live DB, VPS, Google, provider, human approval, push or deployment was used by this worker. B2's live preparing/attempt-4/started marker and old report remain untouched; its new verdict is **UNKNOWN**. The old 247 handoff remains unknown.

## Observed facts and certainty

The supplied local `RESULT.md`, `DIAGNOSTICS.json`, `VERIFIED-RESULT.json` under `/tmp/mea-live-205ee83-recheck/` record a reviewer exit 0 and validated output followed by report `.run()` error 5 at 19:23:49.146, then failure `UPDATE … RETURNING .get()` logging `persisted` at 19:23:49.179. Fresh independent read-only connections found neither new report nor failed state durable. The parent additionally reports DB mtime at claim time, same configured DB path/mount and no later drain-failure event. Historical inode identity was not recorded, so replacement is not conclusively excluded. There is no retained new raw report to reconstruct.

Correction to the earlier operational narrative: **a hung event loop/failure catch is not established**. The supervisor accepts preparing state and only rejects failure-persistence null/throw; after a false persisted event it could continue monitoring normally until the external stop. No OOM was reported. Current absence of locks/journal/container says nothing conclusive about the historical holder.

On the existing Darwin arm64 **Node 22.23.5** binary, file-backed DELETE journal and busy timeout 0, a separate process holding `BEGIN; SELECT … .all()` reproduces:

1. Implicit report `UPDATE .run()` throws SQLite code 5 and leaves the old row.
2. Implicit failure `UPDATE … RETURNING .get()` **returns a changed row without throwing**, but local SELECT and fresh external connections still read the old row. `isTransaction` is false before and after: it tracks explicit transactions and does not establish that a returned row committed.
3. `.all()` steps through completion and exposes code 5. A subsequent explicit `COMMIT` after the implicit failure says no transaction is active; it cannot retroactively make the returned row durable. Reexecuting the statement after lock release is a new write, not recovery of the prior write.
4. Node 26.8.1 throws on the same `.get()` failure instead of returning the false row.

This **proves a matching failure/log mechanism**, not the historical lock holder or a complete historical cause. The minimal initial probe `/tmp/mea-sqlite-probe.mjs` used two connections plus an external process read; the committed regression uses a genuinely separate lock-holder process. No alternate SQLite bindings, downloads or Docker were needed.

The supervisor's locally supplied source was inspected only at its SQLite/polling seams: one long-lived readonly `DatabaseSync`, `busy_timeout=5000`, get/all polling every 250 ms, whole job JSON, no iterate/BEGIN. `capture()` scans files/processes. A separate process with that long-lived get/all polling pattern did **not** reproduce a retained lock, and three interleaved writes were externally visible. Artificial explicit read transactions reproduce the failure deterministically; they are not claimed to exist in the actual supervisor.

Source inspection/TypeScript AST inventory enumerated all inTransaction call sites, no async callbacks or await expressions; the named `claimNext` body is synchronous. Existing direct BEGIN/COMMIT/ROLLBACK paths in plan storage, migrations and homework publication are synchronous. Central inventory `.iterate()` is consumed in a synchronous for-of before filesystem awaits; its other queries use `.all()`. No async transaction misuse, leaked BEGIN or unfinished iterator was established as this event's cause. This static inventory is not historical runtime instrumentation.

## Small change

Only report save and public failure persistence gain an explicit existing `inTransaction(..., 'immediate')` boundary. Success returns after `COMMIT`, so a commit error reaches the worker instead of a false truthy RETURNING row. Existing rollback preserves the thrown error object. Failure recording inside the claim transaction still uses its original internal path, owned by that outer transaction.

The helper temporarily sets the connection busy timeout to 2000 ms, then restores its exact prior value on success, rejection, BEGIN failure or COMMIT failure. It uses no JS retry, model retry, scheduler, WAL or global timeout change. SQLite can wait at BEGIN and COMMIT separately; the bound is per lock wait, not a two-second wall-clock promise for the entire operation. A failed timeout restoration is separately sanitized and cannot mask the write's primary outcome. An already-open explicit transaction is rejected: returning from a nested transaction cannot truthfully promise durability.

After acquiring the write transaction, report save repeats current lease/job, review-recheck and context checks before updating the exact candidate. This prevents a context writer that commits during lock acquisition from installing a now-stale report. The original SQL candidate/attempt/lease/confirmed-booking fences remain. Old authored content, repair lineage, marker/history, source-version, approvals, authorization and publication gates are unchanged. A consumed attempt is never reclaimed or automatically reviewed again.

## Report retention proposal — not implemented

No existing private operational report checkpoint was found in the application. The apparent nearby checkpoint API is Google central-sync state; the native caller passes no-op callbacks. Reusing it for private reviewer output would introduce a new storage contract. This correction therefore **does not prevent raw-report loss if the bounded DB write still fails**. It prevents short-lock loss and false persistence claims; it does not claim recovery from permanent locks, disk failure or process death.

Before implementing any new retention mechanism, the proposed scope is one private owner-only operational checkpoint for an already validated report, atomically written before cleanup, bounded in bytes and count, directory 0700/file 0600, binding job/attempt/student, exact candidate and generation context, submitted review context, evidence digest/image identities, renderer/rules, and same-model/provider/fresh-session identity. It would be explicitly failed-write diagnostic evidence, with no load-to-approve, automatic publication, requeue, retry or report-backfill path. Ownership/symlink checks, cleanup policy and explicit reconciliation semantics must be specified first. This is a proposal only; no journal, loader, checkpoint file or lost-report reconstruction was added. No further B2 action is authorized.

## Regressions and verification

Initial RED: `node22 --test tests/unit/native-persistence-lock.test.mjs` against unchanged implementation: 4 failures, including missing expected exception for the Node-22 false RETURNING row and existing-transaction return. Early fixture setup errors were corrected before this red run; they are not counted as bug evidence. Log: `/tmp/mea-persistence-red.log`.

Final commands (node22 is `/Users/liornisimov/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin/node`; ordinary node is 26.8.1):

```sh
/Users/liornisimov/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin/node --test tests/unit/native-persistence-lock.test.mjs tests/unit/native-lesson-worker.test.mjs
node --test tests/unit/native-persistence-lock.test.mjs tests/unit/transaction.test.mjs tests/unit/native-review-recheck.test.mjs tests/unit/native-preparation-retry.test.mjs tests/unit/native-lesson-jobs.test.mjs tests/unit/native-lesson-worker.test.mjs tests/unit/native-preparation-review.test.mjs tests/unit/native-booking-authoring-context.test.mjs tests/unit/native-preparation-brief.test.mjs
npm run build
npm run check
node scripts/native-authoring-manifest.mjs --check
node scripts/native-renderer-manifest.mjs --check
git diff --check
```

Regression coverage: real cross-process reader and writer locks, COMMIT and BEGIN failure/rollback, exact external readback, short-lock recovery, timeout restoration to both zero and nonzero, original error object, reject nested transaction, actual report binding and context-write race, truthful worker persisted/throw diagnostics with primary/secondary errors separated, unchanged cache/history/consumed recheck marker and no automatic recheck. The worker fixture date now advances across month boundaries because the new cases exceeded its July-only day numbering. All generation/review/publishing boundaries remain inert synthetic stubs.

Final results: Node 22.23.5 lock/worker suite **34 passed, 0 failed/skipped**; Node 26.8.1 focused suite **151 passed, 0 failed/skipped**. Build exited 0; typecheck exited 0 with **0 errors and 3 existing warnings**. Both manifest checks and diff whitespace checks exited 0. Renderer fingerprint remains `a1a3cf1a151c995f32c0c1892bbd501e0a1f360e6b31a1aee8d77d46876cc08d`; the authoring manifest now includes the new persistence helper and was regenerated. The original audit and recheck procedure have no diff against the base. Logs: `/tmp/mea-persistence-green22.log`, `/tmp/mea-persistence-focused.log`, `/tmp/mea-persistence-build.log`, `/tmp/mea-persistence-check.log`. Existing lockfile-identical dependencies were linked individually into a local node_modules directory; `$app` generated types/config, Vite caches, `.svelte-kit` and build output are checkout-local. No dependency installation, bulk export, full corpus or visual browser suite was run for this persistence-only change. The installed skill's two old quality-document paths are absent; the current canonical implementation map and product contract were used.

## Independent-review correction

The first independent review reproduced two remaining defects on `ca8000f`: ordinary preparation could save a stale pass after waiting for a writer that changed booking start, approval or authored context; rollback-error logging could replace the original SQLite exception. These are source/regression findings, not proof of downstream delivery.

The acquired report transaction now also checks the original and current booking identity, unreleased state, effective tutor captured before asynchronous work, and the complete exact authored candidate. Existing lease, attempt, submitted-context and review-only checks remain. Rollback logging is nonthrowing and retains the primary exception.

New regressions reproduced stale persistence and error masking before the correction. The effective-tutor case uses a genuine NULL booking-tutor fallback; changing enrollment under an explicit booking tutor correctly does not change that tutor. Four post-wait mutations now reject before report persistence. A rollback trigger plus throwing logger preserves SQLite error 1811, restores transaction/timeout state and permits a later successful transaction.

Fresh results: Node 22.23.5 lock/worker command above **36 passed**; Node 26.8.1 focused command above **153 passed**, zero failures/skips. Build passed; full typecheck reported **0 errors, 3 existing warnings**. Logs: `/tmp/mea-persistence-postwait-green22.log`, `/tmp/mea-persistence-postwait-focused.log`, `/tmp/mea-persistence-postwait-build.log`, `/tmp/mea-persistence-postwait-type.log`. These remain synthetic external-boundary tests. No live B2 write, reviewer invocation, approval or verdict recovery occurred.

Independent bounded recheck of `37e717e` versus `ee47144`: PASS. Reviewer independently reproduced both base defects and reran 36 Node22 and 153 Node26 checks, both manifests and whitespace checks. Nine additional cases covered authored model/CLI/rules, snapshot identity, approval/sealed bundle, lease/attempt rejection and valid explicit-booking-tutor behavior. No edits or live actions; build/typecheck were not repeated by the reviewer. Historical lock holder and new live verdict remain UNKNOWN.

Scope reconciliation: owner explicitly confirmed the platform-only PR165 rewrite `ebcade4`. Only tutoring persistence source/tests and this evidence were reapplied; marketing/operations changes and the full original audit were not restored. The prior complete candidate is preserved by local tag `acceptance-closure-before-platform-scope-e192a43`.

Reconciled platform-only candidate verification: 36 Node22 checks and117 additional Node26 checks passed, zero failures/skips; both manifests and whitespace passed. Build and full typecheck passed (0 errors,3 existing warnings) after an initial ENOSPC packaging failure. No excluded marketing/ops source or audit text was restored.
