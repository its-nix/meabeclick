# Lean tutoring loop — plan roadmap

Spec: `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`.

The spec covers several subsystems, so it is built as seven plans. Each plan
produces working, tested software on the `feat/lean-tutoring-loop` branch.
Nothing merges to `main` (which deploys to production) until plan 7's
cutover. Each plan is written when the one before it lands, so it is
grounded in the code that actually exists by then.

| # | Plan | Produces | Depends on |
|---|---|---|---|
| 1 | **Master tree** (`2026-12-19-lean-loop-1-master-tree.md`) | The master tree file format and validator, the merge from today's nine templates, the content pass (strands, emoji, `basic`, missing needs), the strand-unfolding algorithm, a review page, and Lior's or Nikol's sign-off. **Launch waits for this sign-off.** | — |
| 2 | **New backend foundation** | Inside the Next.js app: a fresh SQLite schema and migrations, accounts with up to two emails and the payer flag, Google and emailed-link sign-in with session-only links, tutor allow-list, and the tree engine (creating a student tree, events, colors, propagation, hints). A `needs` link can cross exam levels (a 4 יח״ל topic may need one whose skills are all 5 יח״ל); for hints and green spread, a needed topic that is gray for the student's level is ignored | 1's format (not its sign-off) |
| 3 | **Drive and booking**, split into 3a Drive (`2026-12-19-lean-loop-3a-drive.md`) and 3b Booking (`2026-12-19-lean-loop-3b-booking.md`); 3b's submit step needs 3a | The owner's one-time Drive connection, the `MeaBeclick/` layout, the file registry and integrity checks, backups to `backups/`; booking with the new fields, slots and calendar writes ported from today's code, sibling confirmation holds, charges | 2 |
| 4 | **Tutor loop** | The prep card and prompt template, the report form (PDF, tree marks, note), the "send on WhatsApp" button, durable background jobs, the review list shell, the report-prompt reminder | 2, 3 |
| 5 | **Practice** | The library (homework and game items, immutable versions, tags, the no-personal-details check), game and homework generation, game play and results, the homework page with photo or PDF answers, marking | 3, 4 |
| 6 | **Pages** | The tree view (strict tree per strand, copies, sheet; a student's strands are unfolded after dropping the topics outside the student's level, so no main copy sits under a topic that level never studies), the student page's four tabs, the tutor dashboard's four sections, the payments tab, calendar settings page | 2–5 |
| 7 | **Cutover** | Removing the old backend, pages, timers and the marketing worker; the import script; the `PRODUCT.md` rewrite; the runbook (backup, deploy, import, smoke test, rollback) and the merge to `main` | 1 signed off, 2–6 |

Plans 2 and 1 can run side by side: plan 2 needs only the tree *format*, and
the content review in plan 1 is a human gate.
