# Marketing and operations acceptance audit excerpt

Audit date: **2026-11-30**, observations approximately **16:51–17:15 UTC** (Asia/Jerusalem UTC+2). Repository: [its-nix/meabeclick](https://github.com/its-nix/meabeclick). Verifier-only audit; **release acceptance withheld**.

## 1. Executive verdict

Marketing contains workflow machinery, but a reproduced outcome-import defect accepts metrics for a merely scheduled post and treats a supplied matching UTM string as attribution. The live worker is Docker-healthy while reporting `ready=false` and four blocker categories. Failed and retired timer evidence prevents operational acceptance. The audit demonstrated no real marketing improvement cycle.

## 2. Baseline and evidence rules

| Subject | Exact identity | What it establishes |
|---|---|---|
| Deployed production and staging; initial fetched main | `325afa62b5786e1fc3059f996b370997b21df253` (**M**) | Both running app processes report this BUILD_SHA. Independently inspected image digest below. |
| Production + staging app image | `ghcr.io/its-nix/meabeclick@sha256:46f10ce71db83ee0f406cf625f956f442490a8a4fc4d095e211c976a3bf5c820` | Same running image, separate environments. Production was never credited with staging service results. |
| Integration candidate | `40cec35e996780a972a44c6b840eba414bfa118b` (**I**), [#165](https://github.com/its-nix/meabeclick/pull/165) | Unmerged, conflicting at observed remote snapshot. Candidate synthetic results cannot establish production functionality. |
| OS governance source | `641b9c49d6485845cd29ede865bdbb243e5bddf2` | Current local OS governance exists. October documentation claiming absence is historical, not current runtime evidence. |
Each matrix row has exactly one status per subject. `SIMULATED_VERIFIED` means relevant behavior was exercised with synthetic data and substituted external boundaries, never a live acceptance pass. `IMPLEMENTED_UNVERIFIED` means implementation was inspected without sufficient functional evidence. `PARTIALLY_IMPLEMENTED` means some required behavior exists but required behavior is missing. `NOT_IMPLEMENTED` means the inspected path does not implement that capability. `FAILED` requires a demonstrated behavior/readiness failure. `BLOCKED_EXTERNAL_DEPENDENCY` names an actual external/human blocker. `LIVE_VERIFIED` applies only to the precise runtime subcheck observed, in its named environment.

### Overall requirements

| Requirement | Status | Acceptance conclusion |
|---|---|---|
| I Marketing continuous improvement | PARTIALLY_IMPLEMENTED | Workflow exists; publication/attribution trust gate fails and live loop is not ready. |
| J Nix OS operational readiness | FAILED | Actual worker blockers, failed services, retired timer drift and unavailable canonical Hermes topology. |

### I/J — Marketing learning and operations

| Requirement | Status | Exact basis / scope |
|---|---|---|
| I hypothesis → generation → independent review → human correction/approval | IMPLEMENTED_UNVERIFIED | Implemented boundaries plus synthetic tests; no actual reviewed content cycle inspected. C/I. |
| Exact-approved Buffer scheduling/publication readback | IMPLEMENTED_UNVERIFIED | Synthetic gates/readbacks pass; no live schedule/publication was requested or made. Worker currently reports Buffer rate limit. |
| Publication-backed attributed outcomes | FAILED | Synthetic attack reproduction imports metrics for scheduled-only receipt, labels supplied matching UTM as artifact_utm. Not measured outcomes. C/I. |
| Outcomes influence future creative decisions | PARTIALLY_IMPLEMENTED | Stored outcome summaries enter future ideation; trust gate flawed and next_experiment fixed text. No measured lift demonstrated. |
| J sanitized operational visibility | PARTIALLY_IMPLEMENTED | Health/category surfaces exist; feedback API carries content and is unsuitable as external sanitized view. Missing unified scoped evidence of journeys, decisions and gaps. |
| J current worker/scheduler readiness | FAILED | Actual ready=false blockers, failed retired Drive/report-prompt units, absent expected ops-health timer in inspected scope. C/J. |
| J canonical Hermes role/dispatcher inventory | BLOCKED_EXTERNAL_DEPENDENCY | Accessible local default profile is not the canonical venture runtime; no Hermes binary on mea. No live project board/dispatcher attested. |
| J transfer candidates and duplicated responsibility inventory | PARTIALLY_IMPLEMENTED | Existing timers, feedback intervals/content worker and smoke auxiliaries inventoried; ownership reconciliation still needed. No worker removed. C/J. |

## 4. Prioritized defects and smallest closure work

| ID / priority | Reproduction and observed result | Smallest necessary closure / acceptance proof |
|---|---|---|
| M1 / P1 | Scratch import_results with only status:scheduled receipt plus supplied metrics/UTM stores observation and calls it artifact_utm. `machine.py:462–477`, `ops.py:118`. | Require trusted published receipt, compatible post-publication window and analytics provenance. Keep caller-declared metrics distinct; one regression prevents scheduled-only input influencing future decisions. |
| O1 / P1 | Read worker health: status ok, ready false; four blocker codes. Correct-user failed-unit inventory shows retired Drive sync and report-prompt failures. | Operator resolves existing blockers/failed units, reconciles retired timer and expected health coverage. Recheck actual outcomes privately; no new scheduler. |
| N1 / P2 | No canonical Hermes project runtime/board inventory accessible; content-bearing APIs cannot serve sanitized venture oversight. | Supply canonical runtime and expose minimal read-only aggregates from existing state/status paths; reconcile dispatcher ownership and accepted/rejected improvements. Do not add an orchestration layer. |

## 5. Passing tests that do not prove the vision

Fresh results are per command, with overlapping tests across commands; **do not add them as unique coverage**.

| Subject / command scope | Fresh result | Why it cannot prove acceptance |
|---|---|---|
| I feedback/review/ops Node command | 86 passed | Reviewer/model/image/Google/human actions substituted; proves mechanism, not real improvement. |
| I marketing Python command | 71 passed | Temporary queue/fixtures and fake Buffer/Google; no published campaign or measured outcome. |
External operational dependencies:
5. Resolve Buffer rate limit, feedback/release sync and calendar gaps; use approved publication and trusted closed-window analytics to prove a marketing learning cycle. No unapproved publication or paid campaign is authorized by this audit.
6. Identify canonical Hermes venture runtime and agree on a sanitized read-only operational view. Existing application workers remain necessary until ownership/health is established.

Transfer/reconciliation candidates are venture prioritization, cross-loop improvement decisions, aggregate repeated-failure escalation and business reporting. Keep application transaction workers, booking retries, learning publication fences and delivery idempotency in the app. Inventory all real timers/processes before moving scheduling: in-process feedback polling, content worker cadence, central Drive/systemd sync and external Hermes schedules can overlap. Retired per-student Drive sync is concrete drift; smoke auxiliary services alone are not proof of a duplicate scheduler. No service was removed or provisioned.

## Appendix C — Marketing and operations evidence

### I/J independent acceptance findings — 2026-11-30

Verifier only. Ponytail, verification-before-completion and the learning-reviewer criteria were read. No app changes, releases, scheduling, messages to customers, provisioning, runtime database reads, logs or credential files. Local dirty/untracked marketing work was not used as acceptance evidence or changed.

#### Evidence identity and verdict

- Main export: `325afa62b5786e1fc3059f996b370997b21df253`, `<private-evidence-path>`.
- Integration export: `40cec35e996780a972a44c6b840eba414bfa118b`, `<private-evidence-path>`.
- OS repository read-only governance reference: `<private-evidence-path>`, `641b9c49d6485845cd29ede865bdbb243e5bddf2`. Governance files exist now; October's `docs/operations/verified-agent-loops-v1.md` absence finding is historical.

| Acceptance area | Status | Basis |
|---|---|---|
| I marketing loop overall | PARTIALLY_IMPLEMENTED | Generation, independent review gates, human decisions, Buffer bridge, receipts, manual outcomes and future ideation context exist. No real closed measured cycle verified. |
| I trusted publication/outcome attribution gate | FAILED | Deterministic scratch reproduction accepts metrics for only a scheduled receipt and labels conversions attributed from a supplied matching UTM string. |
| J operations readiness overall | FAILED | Live worker reports not ready; retired timer active and failed; report-prompt failed; expected ops-health timer absent in inspected user timer inventory. |
| J Hermes project topology/dispatcher verification | BLOCKED_EXTERNAL_DEPENDENCY | Accessible Hermes installation has only default profile, no cron jobs or project board; no Hermes executable on mea. Canonical runtime host/view unavailable. |
The audit established no measured marketing lift. Container liveness and operational readiness are separately observed.

#### I — marketing chain and attribution defect

- Hypotheses/planning: `marketing/content-library/ops.py:129` returns the same clearer-opening-question experiment for any observations; planner `:78-126` proposes bounded batches with human approval. This fixed proposal alone is not adaptive learning. However `autonomous.py:19-45` does put stored, normalized per-artifact outcome summaries and concept lineage into future ideation context, and `idea_generation.py:15-18`, `:103` allow and serialize that context. A path for measured future input exists.
- Generation/review: `creative_verification.py:93`, `:157`, `:186` require encoded-media evidence and two independent reviewer reports with complete coverage. No real model invocation or rendered candidate was generated for this audit.
- Human feedback/approval: `content_review.py:13`, `:32-55` binds immutable content fields and native checkbox decisions; feedback invalidates approvals and replacements return for fresh exact approval. Reusable marketing learning differs from education: `feedback.py:368-405` promotes completed owner feedback scope reviews directly to active guidance. Do not describe marketing as having education's separate explicit rule-approval action.
- Buffer: `buffer_scheduler.py:201` gates exact immutable package approval, public bytes and submission intent; `:173-198` checks provider post identity, channel, caption and due time before retaining published/failed receipt. Scheduled is distinct from published. No Buffer write was executed.
- Results: `machine.py:462-477` imports explicit records by provider/post/artifact/account identity, retains immutable observation windows, and calls next-experiment. `ops.py:96-126` validates numeric values/windows and leaves missing metrics unknown. There is no provider analytics fetch in this import path; data is caller supplied.

**P1: outcome evidence can predate or lack verified publication.** `machine.py:472` accepts any matching receipt without requiring published state, readback-verified terminal receipt, sent time or an observation window after publication. `ops.py:118` considers supplied `utm_content == artifact_id` enough for `artifact_utm`; it does not verify an analytics source or event lineage. A caller-supplied record for a scheduled post and old closed window enters observations and therefore future ideation.

Scratch reproduction used `machine.Queue` on a temporary SQLite DB, inserted one synthetic job with receipt `{id:'synthetic-scheduled',provider:'buffer',status:'scheduled'}`, supplied matching provider/account/artifact fields, January 1–8 2026 window, views/conversions, and matching UTM content, then called `machine.import_results`. Fresh output: `{"scheduled_only_observation_accepted": true, "stored": 1, "conversion_attribution": "artifact_utm"}`; exit 0. This is synthetic verifier evidence of a trust-boundary defect, not a fabricated business result. An initial reproduction failed only because its INSERT had 12 placeholders for 11 columns; the corrected reproduction above succeeded.

#### J — live operations, schedules and missing sanitized view

Read-only observations on `ssh mea` around 17:00–17:05 UTC, November 30:

- `docker ps --format '{{.Names}} {{.Image}} {{.Status}}'` showed real production/staging app containers plus `content-machine-worker-1` using `meabeclick-content-machine:daily-operator-docs-20261124`, healthy; renderer/egress and media containers also running. Additional `mbc-autonomous-smoke-renderer-1` and `mbc-autonomous-smoke-egress-1` exist. No extra smoke worker was shown; this does not prove a second scheduler, but smoke auxiliary services merit owner reconciliation.
- Read only `/state/worker-health.json` inside the content worker, emitting whitelist fields only. At `2026-11-30T16:51:04.955362+00:00`: `status=ok`, `ready=false`, blocker codes `buffer_rate_limited`, `feedback_sync_failed`, `release_review_sync`, `daily_calendar_gaps`. These are actual current blockers, not mocked test errors. No detailed error strings, private state, DB rows or credentials were read.
- Healthcheck measures heartbeat freshness and status, not business readiness: `marketing/content-library/vps/run-worker.py:40`, `:50-54`. Thus Docker healthy is compatible with a blocked loop.
- System timers listed staging learning sync. Correct-user command used `sudo -u meabeclick XDG_RUNTIME_DIR=/run/user/1002 systemctl --user list-timers --all --no-pager --no-legend`; user timers include central Drive sync, **retired per-student Drive sync**, report prompt, reminders and backup. No `meabeclick-ops-health.timer` in that inventory. An initial UID1000 check returned bus unavailable; UID1002 was confirmed by `id -u meabeclick` and the subsequent inventory succeeded.
- `sudo -u meabeclick XDG_RUNTIME_DIR=/run/user/1002 systemctl --user --failed --no-pager --no-legend` showed **meabeclick-drive-sync.service failed** and **meabeclick-report-prompt.service failed**. No logs read, so report-prompt root cause is unknown.
- `server/README.md:1185` expects ops-health timer; `:1189-1195` documents retired Drive/generation timers and 404 endpoints. Retired Drive timer activation is operational drift. Do not enable/disable anything under this audit.
- Ops endpoint is cron-key protected and GET performs real external read-only probes: `src/routes/api/health/ops/+server.ts:21-38`; POST may send alerts (`:41`). Neither was invoked here. Parent may separately supply safe auth/probe evidence. Learning feedback is a five-minute in-process worker (`src/hooks.server.ts:54-57`, feedback worker `:222`), independent of Hermes cron; per-process interval deduplication alone does not inventory deployment-wide dispatchers.

Hermes/Nix: local `hermes profile list` reports default only, running; `hermes cron list --all` reports no scheduled jobs; `hermes kanban --board meabeclick stats --json` exits 1, board does not exist. `command -v hermes` on mea returns no executable. The OS manifest/role source is not proof of a live project dispatcher. Current OS Lead role `profiles/meabeclick/ROLE.md:19`, `:27`, `:33` protects data and requires native task/subscription evidence; no mutations were attempted.

Minimum sanitized read-only Hermes view needed: deployment SHA/image identity; worker enabled flag and last-cycle UTC/status; bounded error-category counts; last successful collection/review timestamps; queue counts by state only; oldest blocked age; provider health/category only; scheduler job IDs/names/cadences/enabled state/last outcome and dispatcher ownership; failed unit names; missing evidence flags. Exclude file/student/comment IDs, names, content, prompts, tokens, email and payment details. PR178 status work can supply part of this, but its accessible live deployment and ownership/auth must be verified. Need canonical Hermes runtime host to prove one dispatcher and reconcile all profiles/jobs; do not create another board or scheduler to fill this evidence gap.

#### Fresh verification commands/results

In integration export with shared existing node_modules symlink (no dependency install):

```text
node --test tests/unit/learning-feedback-workflow.test.mjs tests/unit/learning-feedback-google.test.mjs tests/unit/learning-feedback-store.test.mjs tests/unit/native-preparation-review.test.mjs tests/unit/ops-health.test.mjs
86 passed, 0 failed, 0 skipped; exit 0.

cd marketing/content-library
python3 -m unittest test_feedback_workflow test_feedback_learning test_buffer_scheduler test_ops test_planner test_autonomous test_vps_runtime
71 tests; OK; exit 0.
```

These suites use synthetic temporary DB/files, fixture model responses and mocked Google/Buffer boundaries. No actual reviewer, paid generation, live Google artifact correction, real human acceptance, real Buffer schedule/publication or live analytics import was exercised. Node_modules symlink already existed by test execution; a redundant `ln -s` returned File exists and did not prevent tests. No browser/visual approval or PR178 test execution is claimed.

#### Minimal prioritized follow-up tasks

1. **P1 engineering, I:** require verified published receipt and post-publication observation window before outcome import; preserve provider/source provenance and distinguish self-declared UTM fields from verified attributed events. Add one regression for scheduled receipt plus fabricated closed-window metrics reaching future ideation. Keep unknowns unknown.
2. **P1 operations, J:** owner reviews existing retired Drive timer and failed report-prompt service, reconciles expected ops-health coverage, and resolves marketing blocker categories using private operator tooling. Review existing smoke services and all canonical schedulers before changing anything; no new loop/framework needed.
4. **P1 evidence, I:** use an already authorized published synthetic/brand post and an approved aggregate analytics source; join exact provider receipt to a closed observation window, retain attribution provenance, and show the next ideation input/decision changes. Human approval, scheduling and publication remain separate gates.
5. **P2 Hermes/Nix owner, J:** provide canonical runtime host and minimum sanitized read-only view above; verify actual role/profile ownership, one dispatcher and all recurring jobs. Existing October proposal and OS source contracts do not establish live activation.
