# All games page, step 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Executed natively in one session, then one independent review.

**Goal:** One staff page that lists every quiz and practice game, with practice games read from, previewed from and approved against their Drive JSON.

**Architecture:** `game_file_versions` stores each Drive version the site reads. A library module matches Drive files to lessons, records versions and approves an exact sha. The release sync asks that table which sha is approved; every other release rule is unchanged.

**Tech Stack:** SvelteKit API, Next.js pages, node:sqlite, node:test.

**Spec:** `docs/superpowers/specs/2026-12-17-all-games-page-design.md`

## Global Constraints

- Only the owner approves quizzes. A tutor sees and approves practice games only where `canAccessBooking` is true.
- A student keeps the last approved copy until a person approves the exact new sha.
- Drive files must be created by the site, owned by the owner and not publicly shared.
- Hebrew copy: "כל המשחקים", "לפני השיעור", "תרגול אחרי השיעור", "יש שינוי שמחכה לאישור".
- Boxes square, clickable things `rounded-full`.

## Review Focus

- File edited again between opening and approving: approval is refused and the page asks to reload (Task 2).
- Broken JSON after a lesson is live: student copy stays, page shows the error (Tasks 1 and 2).
- Google unavailable: page lists the last versions read and says so (Task 2).
- Approved edit on a lesson that is already live: student keeps access throughout (Task 1).
- File trashed or moved out of the folder: shown as missing, never recreated over an edit (Tasks 2 and 3).

### Task 1: Versions and release rule

**Files:** create `migrations/088_game_file_versions.ts`, `native-learning/game-versions.ts`; modify `migrations/list.ts`, `games.ts` (export `parseGamesFile`), `approval-sync.ts`, `delivery-approval.ts`; test `tests/unit/game-file-versions.test.mjs`.

**Produces:** `recordGameVersion({fileId,bookingId,revision,text}): GameVersion`, `gameVersion(fileId,sha)`, `approveGameVersion(fileId,sha,teacherId)`, `approvedGameSha(fileId): string|null` (newest approval).

- [ ] Tests: a valid and a broken text are both recorded, broken with `error` and never approvable; re-approving an older sha makes it the current one; a live lesson keeps its copy when Drive changes and switches only after approval; withdrawal still withdraws.
- [ ] Implement; run `node --test tests/unit/game-file-versions.test.mjs tests/unit/native-games-*.test.mjs tests/unit/native-student-*.test.mjs`.

### Task 2: Library module and API

**Files:** create `native-learning/game-library.ts`, `routes/api/frontend/games-library/+server.ts`, `routes/api/game-versions/[bookingId]/+server.ts`; modify preview routes for `native-review-activities` and `native-activities`, quiz approval GET routes; test `tests/unit/game-library.test.mjs`.

**Produces:** `gameLibrary(tutor, api|null): Promise<GameLibraryData>`, `approveGameEdit(tutor, {bookingId,fileId,sha256}, api)`.

- [ ] Tests: status for each case (live, waiting for lesson, changed, broken, missing, Drive unavailable); another tutor's lesson is absent and cannot be approved or previewed; a stale sha is refused.
- [ ] Implement; tutors may GET quizzes, POST stays owner-only.

### Task 3: Save new files in the shared folder

**Files:** modify `central-drive/api.ts` (`gamesBlob`), `register.ts`, `worker.ts`, `coverage-practice.ts`; test in `tests/unit/native-games-publish.test.mjs`.

- [ ] Tests: a new file goes to the shared folder; an existing one in the review folder is moved, not recreated; an edited one is reused with its edit intact.

### Task 4: Page

**Files:** create `frontend/app/app/library/games/page.tsx`, `games-list.tsx`; modify `frontend/app/app/library/page.tsx`, quiz review pages for read-only tutors; extend the browser test that covers the library.

- [ ] Type check, build, browser test at phone and desktop width, look at the screenshots.

### Task 5: Docs and release

- [ ] Update `PRODUCT.md`; full suite, independent review, PR, ask Lior before merging.
