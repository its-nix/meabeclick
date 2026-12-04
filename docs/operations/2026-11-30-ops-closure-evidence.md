# O1/N1 focused follow-up — 2026-11-30


This follow-up preserves the original acceptance criteria and historical audit
observations. It does not award product or live runtime acceptance.

- The 20:13 UTC read-only review supplied to the implementation task reported
  production/staging BUILD `c927aca`, zero failed user units, retired Drive timer
  not found, and report-prompt active/enabled with exit 0 at 20:02. These newer
  observations supersede the earlier failed/retired-unit inventory for current
  operations; they do not retroactively change the audit snapshot.
- At 20:20 UTC, direct correct-user inspection confirmed ops-health **enabled
  but inactive**, with no next calendar elapse or last trigger. The existing
  timer has `Persistent=true`. At 20:39 UTC, the authorized O1 repair created
  its current-time persistence baseline and started **only the existing timer**.
  It then reported active/waiting, next elapse **2026-12-01 06:03:41 UTC**
  (08:03:41 Israel). The service remained inactive/success with an empty
  `ExecMainStartTimestamp`: no catch-up service or alert POST was triggered.
  `LastTriggerUSec=2026-11-30 20:39:18 UTC` reflects the baseline; it is not
  evidence that a health check ran. Scheduled future execution remains unverified.
- The compatibility Origin headers in the reused PR198 source do **not** prove
  the earlier timer failure was CSRF. The deployed check excludes
  `application/json`; the original causal claim is unsupported. The server
  runbook now states this explicitly. Cron authentication remains required.
- Bounded read-only worker evidence still reports `ready=false` and
  `buffer_rate_limited`, `feedback_sync_failed`, `release_review_sync`,
  `daily_calendar_gaps`. The saved Buffer cooldown is active. The two sync
  problem templates identify **UncertainWrite**, and the calendar report counts
  **seven missing verified Buffer slots**. Only fixed exception categories,
  booleans and a count were emitted; no raw logs, environment, private feedback,
  student bodies, identifiers, tokens or remote response bodies were printed.
- `google_sync.py` retains uncertain write intents and refuses automatic
  resubmission; `sync_releases` also fences prior uncertain Releases writes.
  This is a reconciliation blocker, **not proof of an external outage**.
  The bounded category evidence cannot establish the original remote write
  outcome or which intent matches current remote decisions. An operator must
  reconcile retained intents against the authorized remote state before any
  retry; deleting intents, bypassing fences, refreshing approvals, or issuing
  publication writes is not an authorized repair here. Calendar gaps cannot
  be credited closed without verified approved publishing slots. Cooldown
  expiry alone does not establish recovered publisher readiness.
- Source now supplies a dedicated sanitized producer export, matching read-only
  production/staging directory mounts, bounded/schema-checked reader,
  allowlisted identities/codes/states, conservative freshness/count semantics,
  request-stamp naming, and a separate GET-only observer capability. The live
  containers still need the documented deployment/mount and independently
  provisioned observer credential. **No deployment or credential provisioning
  was performed. Live binding and observer access remain unverified.**
- Canonical Hermes host, board, dispatcher/profile ownership and full accepted/
  rejected improvement evidence are still unknown. No topology was invented,
  no scheduler was added, and no NixOS change was made. O1 remains partially
  blocked by marketing reconciliation/outcomes; N1 has a source status contract
  but lacks live deployment and canonical topology acceptance.

Source verification for this follow-up (synthetic/local, no live acceptance):

```sh
node --test tests/unit/runtime-health.test.mjs tests/unit/ops-health.test.mjs tests/unit/native-lesson-worker.test.mjs tests/unit/learning-feedback-workflow.test.mjs tests/characterization/ops-health.test.mjs
# Original printed command passed 46 checks but omitted the native worker (mistyped filename).
# Corrected independent Node22 run including native-lesson-worker: 65 passed, 0 failed.
python3 -m unittest discover -s marketing/content-library -p 'test_*.py'
# 465 passed; focused test_vps_runtime.py rerun after final producer edit: 8 passed
npm run build
# exit 0
npm run check
# exit 0: 0 errors, 3 existing warnings in unchanged UI files
git diff --check
# exit 0
```

Observed regressions before fixes: null-root crash; invalid identity leakage;
future heartbeat reported healthy; unknown DB state returned verbatim; missing
request-stamp API; missing producer export and app directory mounts; observer
GET returned 401. The valid 10 MiB JSON regression was also run against the
reused PR198 reader: it incorrectly returned `available=true`; restoring the
bounded reader passed. The integration test runs the real Python heartbeat
producer and TypeScript reader across atomic replacements, refuses a symlink,
and proves the app reader never falls back to the worker's private state.
