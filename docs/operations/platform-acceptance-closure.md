# Platform acceptance closure

Snapshot: **2026-12-04**, main `229037e08deeb59b5e10525c3ef9f453e1013bf7`.
**Release acceptance remains withheld.** Implemented source and synthetic tests do not establish live acceptance.

The independent audit dated 2026-11-30 remains the acceptance baseline. The retained original has SHA-256 `f88fbf5859568654a71a4a3695433d011e305f05fe8b91489a76aad57ff74b13`. This matrix supplements its original defect IDs; it changes no acceptance criterion. The owner narrowed this integration to tutoring-platform work. Marketing and operations (M1/O1/N1) remain outside this matrix, with [#207](https://github.com/its-nix/meabeclick/pull/207) and its successor work. Recurring bookings and online payments are not being reintroduced.

## Closure matrix

| Audit ID | Landed source and regression evidence | Remaining acceptance work |
|---|---|---|
| Q1 | [#227](https://github.com/its-nix/meabeclick/pull/227), [#228](https://github.com/its-nix/meabeclick/pull/228), [#229](https://github.com/its-nix/meabeclick/pull/229): bounded Codex questions, scoped history/curriculum, validated output, cache/abuse limits, deterministic fallback, exact booking-bound questions and immutable answers; owned mobile and email-confirmation handoff. | Demonstrate real contrasting learning histories through booking, model execution and persisted answers. Earlier real intake contrasts alone do not prove historical adaptation. |
| P1 | [#230](https://github.com/its-nix/meabeclick/pull/230), [#233](https://github.com/its-nix/meabeclick/pull/233), [#236](https://github.com/its-nix/meabeclick/pull/236): sufficient booking evidence admits preparation without tutor re-entry; late answers wake only untouched eligible jobs. Unsupported goals pause before generation. Unknown readiness stays diagnostic/scaffolded. Durable commits and post-wait/await fences preserve scope. | Real booking-only generation, independent teaching review and native publication remain unaccepted. |
| P2 | #233 sends allowlisted family/Q1/report/homework/game/prerequisite/curriculum evidence to the actual creator prompt. The reviewer receives a separate bounded projection; local hashes bind private instructional requirements. Main also incorporates approved curated memory via [#232](https://github.com/its-nix/meabeclick/pull/232). | Show meaningful effects on a later real lesson. A changed prompt or hash is insufficient proof of an improved artifact. |
| F1 | [#216](https://github.com/its-nix/meabeclick/pull/216), #228 and #233: official grade/track/questionnaire mappings, pinned citations, annual restrictions, stable skill identities and qualified earlier-grade prerequisites reach questionnaire/preparation. Confirmed gaps, in-progress and unassessed states remain distinct. | Inspect learner-appropriate actual output and source use. Prerequisite selection does not establish a learner gap or mastery. |
| L1 | [#234](https://github.com/its-nix/meabeclick/pull/234) binds approval to confirmed coverage and the exact native Doc version. #236 preserves atomic homework publication. [#235](https://github.com/its-nix/meabeclick/pull/235) adds exercise reuse and private replacement or diagnostic practice with independent review and exact human approval. It retains assigned artifacts through renewed review and supports both report interfaces. | Resolve the reuse and validation cases below, then demonstrate partial coverage through actual practice delivery, student evidence and the next lesson. |
| H1 | Assigned-material protection, edit holds and publication checks are present. Approved generator and reviewer guidance uses scoped rules, replay checks and run-folder receipts ([#220](https://github.com/its-nix/meabeclick/pull/220), [#221](https://github.com/its-nix/meabeclick/pull/221), [#224](https://github.com/its-nix/meabeclick/pull/224), #233). #235 applies those rules separately to replacement generation, bundle review and native Doc review. Tests cover scope, revocation, cache reuse and preservation of assigned materials when pending work requires renewed approval. | Show that approved educational feedback changes a later real artifact. |
| R1 | Actual execution paths and substituted-service regressions exist. | The complete real-service acceptance chain below remains unfulfilled. |

## Evidence and integration boundaries

Independent re-reviews passed the preparation, recovery, publication-context and bounded homework-commit fixes before integration. On exact #236 head `d48d54d7`, GitHub code, UI and build checks passed; it merged as `c97ec022`. Its final independent merge review freshly passed 131 checks. Local combined verification passed 286 unit checks and 17 HTTP/browser checks, including the simulated student delivery journey. These are synthetic evidence, including substituted Google/model boundaries.

The independent coverage review checked exact previews, replacement game identity, scoped rule receipts, retained assignments and fresh approval after edits. Local browser tests passed on desktop and phone for both report interfaces. On #235 head `27a75da3`, GitHub code, UI, build and Next.js checks passed. GitHub merged it into main as `229037e0`. These runs establish source and synthetic verification.

The [deployment workflow](https://github.com/its-nix/meabeclick/actions/runs/47431648746) passed on its second attempt. Runtime readback confirmed that staging and production were both running `229037e0` with native lesson authoring enabled and the shared student delivery flag unset.

An independent review of an earlier #235 commit surfaced reuse and validation cases that still apply to `229037e0`. Source reconciliation found these remaining cases.

- When only games need replacement and the original homework Doc needs a fresh review, its receipt can carry the replacement folder ID. Drive placement then refuses to move the original Doc.
- Two coverage releases can reuse the same Doc ID. The homework lookup selects a candidate by booking and Doc ID, which can pick an earlier release and reject the current receipt.
- Practice preparation validates the full lesson after narrowing the objectives. Retained slides or tasks can still refer to omitted objectives, and official source answers are absent from that validation. The diagnostic path also needs regression coverage for guided questions and the homework and game item limits.

The existing B2 review-only recheck is **consumed at attempt 4; verdict UNKNOWN**. Its raw new verdict was not durably retained. Preserve its candidate, failed history and consumed marker. Do not reset, reconstruct a verdict or grant another creator, repair or review call. The historical lock holder remains unknown. The observed commit failure mechanism has regression coverage; sufficiently long database contention can still fail a bounded operation and require later normal reconciliation.

## Remaining live proof

Use an authorized isolated synthetic journey and real external services, without copied DB state, injected approvals or substituted model/Google responses:

1. Contrasting learning histories produce relevant booking questions and exact saved answers.
2. Booking evidence alone reaches real Codex, independent review and editable private native Slides/Docs.
3. Exact artifact approval and partial lesson coverage produce suitable homework/games, preserving files, privacy and delivery idempotency.
4. Actual student practice and assessment influence the next generated lesson.
5. Educational feedback follows artifact correction, separate reusable-rule approval and replay, then changes later actual generation.

Human artifact acceptance, reusable-rule approval and student release remain separate explicit decisions. Historical quota failures require a fresh probe before they can block acceptance. The live Google and model runs, human approvals, and student delivery remain pending.
