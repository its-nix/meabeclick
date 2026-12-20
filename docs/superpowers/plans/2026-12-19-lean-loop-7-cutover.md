# Lean loop plan 7: Cutover — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the lean tutoring loop to production as one release. Remove the old backend, its pages, its timers and the marketing worker. Bring the old database's people, trees, future lessons and open balances into the new schema without loss or leaked personal details. Rewrite `PRODUCT.md`. Hand the owner a runbook for backup, deploy, import, smoke test and rollback. The merge to `main` is the release.

**Architecture:**
- **Code first, then the owner.** Tasks 1–12 change only the repository, on `feat/lean-tutoring-loop`. Task 13 opens the pull request and stops. Every step that touches production or an outside service is marked **OWNER-APPROVED STEP**: the executor stops there and asks. Most of them are runbook steps the owner runs.
- **The old code leaves in two moves.** Task 2 moves the few pure modules that new code still imports from `src/lib/` into `frontend/lib/shared/`. Task 3 then deletes `src/`, the old pages, the old API bridge and the old tests, and adds redirects for the old URLs.
- **Timers the spec keeps are rebuilt as `/cron/*` routes** (Task 5), in plan 4's style: handlers built from injected dependencies, thin `route.ts` files, the `X-Cron-Key` header. Spec, "Removed": "all its timers except backup, health, reminders and report prompt (rebuilt for the new backend)".
- **The import is one transaction.** `importOldDatabase` reads the old file read-only and writes the new database through the plan 2–3b functions (`addTutor`, `createStudent`, `recordTreeEvents`, `insertBooking`). Any problem that would lose a student, a lesson or money refuses the whole run and writes nothing. The owner fixes such problems in a fixes file kept on the server, never in the repo. Output holds only counts, numeric ids and problem codes.
- **Scripts run inside the app container**, so production needs no Node on the host. The image therefore carries `scripts/backend/`, `frontend/lib/` and `templates/` as source.

**Tech Stack:** As plans 2–5: TypeScript under Node type stripping (Node ≥ 22.18), `node:sqlite`, `node:test`, Next.js 16 route handlers, Docker Compose, `systemd --user` timers, GitHub Actions. No new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`, especially:
- "Removed", "Data migration and cutover", "PRODUCT.md";
- "Drive" → "Layout", "Rules", "Old Drive content";
- "Payments";
- "Constraints".

Roadmap row 7: `docs/superpowers/plans/2026-12-19-lean-loop-roadmap.md`.

Plans this one builds on, read their Interfaces:
- 1 (`…-1-master-tree.md`): the master tree and its key prefixes;
- 2 (`…-2-backend-foundation.md`): `db.ts`, `accounts.ts`, `tree-store.ts`, `mail.ts`;
- 3a (`…-3a-drive.md`): Drive and `backup.ts`;
- 3b (`…-3b-booking.md`): `booking/store.ts`, `booking/emails.ts`, `booking/tutor-calendar.ts`;
- 4 (`…-4-tutor-loop.md`): `cron.ts`, `reports/*`, `prep/lessons.ts`, `tutor/default-deps.ts`;
- 5 (`…-5-practice.md`): the Codex runner and `PRACTICE_MODEL`;
- 6 (Pages): not yet written when this plan was written. Task 0 checks it has landed.

## Global Constraints

**Branch and git**
- Work on `feat/lean-tutoring-loop`. Commit by path. Do not push, open a PR or merge until Task 13, and there only as owner-approved steps.
- Every merge to `main` deploys straight to production. There is no staging. The merge in Task 13 is the release.

**Owner-approved steps**
- A step that touches production, the VPS, the Google Cloud console, Drive, DNS, GitHub (push, PR, merge) or Supercheck is marked **OWNER-APPROVED STEP**. The executor stops there and asks the owner. It never runs such a step on its own.

**Privacy (the repository is public)**
- Never read `mea-beclick-kb/students/`, `mea-beclick-kb/pricing/`, `kb/students/`, `kb/pricing/`, any `.env*` file, `codex-home/` or a real database.
- Never write into the repo, a commit, a log line, a test or this plan's output any of these: secret values, server addresses, customer names, emails or phones, child-folder links.
- The import prints and stores only counts, numeric ids and problem codes.
- Test data is invented: names like `Dana Testname`, emails at `@example.com`, phones `0500000000`.

**Code style (carried from plans 2–5)**
- Files run under type stripping: no `enum`, no `namespace`, no constructor parameter properties.
- Relative imports end in `.ts`. No `@/` alias under `frontend/lib/server/**`, `frontend/lib/tree/**` or `frontend/lib/shared/**`.
- `db` and the clock are injected into every server function. Only `*/default-deps.ts` files and `scripts/backend/*.mjs` read `process.env` or call `new Date()`.
- `route.ts` files only delegate, in at most 6 lines.
- Hebrew a person reads follows `frontend/VOICE.md`. The copy in this plan is exact.

**Commands**
- Tests: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --test-timeout=20000 'tests/unit/backend/**/*.test.mjs' 'tests/unit/tree/**/*.test.mjs' 'tests/unit/shared/**/*.test.mjs'`.
  - Keep the globs quoted. Never replace them with directory arguments: the Node 25 on PATH fails on those.
  - Until Task 2 creates `tests/unit/shared/`, drop its glob.
  - Below, "the suite" means this command.
- Type check: `npm --prefix frontend run check`.

**Migrations**
- Versions 1–8 exist. Plan 5 adds 9 and 10. Plan 6 may add more. This plan adds two, `reminders` (Task 5) and `history-only` (Task 8), at the next free versions, in that order.
- Never edit an existing migration. Migrations 2 and 5 were edited in place during plans 2–4. Any database created before `5c85b168` is unsafe and must be recreated. The runbook's step A6 covers this.

**Values (builder's calls; each is listed again in the hand-off as a ruling)**

| Setting | Value |
|---|---|
| Shared modules' new home | `frontend/lib/shared/<same path as under src/lib/>` |
| Family reminder window | the lesson starts 2 to 24 hours from now; one reminder per booking |
| Ops health: backup too old | the newest local backup is more than 26 hours old |
| Ops health: lookback for failed jobs, reminders, calendar writes | 48 hours |
| Import: a band grade (`כיתה א–ב`, `ג–ד`, `ה–ו`) | the band's upper grade: 2, 4, 6 |
| Import: a past unpaid lesson with no old booking | starts at 16:00 Israel time on the payment's date; lasts as long as its kind (single 45, double 90, triple 135 minutes) |
| Import: grade 10–12 with no known level | `[3,4,5]` ("not sure"), with the note `levels-guessed` |
| Import fixes file | JSON on the server only: `/app/data/import-fixes.json`, mode `0600` |
| Smoke test student | first name `בדיקה`, last name `מערכת`, grade 8 |

## Review Focus

1. **Money lost or counted twice by the import.** This covers an owed past lesson, an owed manual entry with no booking, a future lesson the family already paid, and a claimed ("שילמתי") but unconfirmed charge. Every owed agora must arrive exactly once. A paid future lesson must not be charged again.
   → Task 9 tests `every owed agora arrives exactly once` and `a future lesson already paid stays paid`.
2. **The import run twice, or run into a database that is already live.** It must refuse and write nothing.
   → Task 9 test `the import refuses a database that already has tutors or students`.
3. **Personal details in the import's output.** The output goes to a terminal and possibly to a chat with an agent. No name, email or phone may appear in the CLI's stdout or stderr.
   → Task 9 test `the import never prints a name, email or phone`.
4. **An old status that was corrected.** The old model fixes a status by appending a correcting event, which takes the corrected event's place. The tree must be seeded from the correction, not from the newest row.
   → Task 7 test `a corrected status seeds the corrected value, at the corrected event's place`.
5. **Old links in inboxes and bookmarks.** These include `/booking` from Instagram, `/enter?…` and `/confirm-booking?…` links with tokens, and a tutor's `/app/dashboard` bookmark. They must land on the right new page and never carry an old token into the new site's URLs.
   → Task 3 tests `an old sign-in link lands on sign-in without its token` and `/booking keeps its campaign query and goes to /book`.

---

### Task 0: Preconditions (a gate, no commit)

**Files:** none.

- [ ] **Step 1: Plans 5 and 6 are merged into this branch.**
  Run: `git log --oneline feat/lean-tutoring-loop | grep -iE "plan 5|plan 6|practice|pages"` and `ls frontend/app/practice`.
  Expected: plan 5's final-review commit and plan 6's final-review commit are both present.
  If either is missing, stop and tell the owner. Roadmap row 7 depends on "1 signed off, 2–6".
- [ ] **Step 2: The master tree's sign-off still holds.** This is the launch gate.
  Run: `git diff --stat bdf2cb3a -- templates/tree/master-tree.json` and `node -e "console.log(require('./templates/tree/master-tree.json').reviewed)"`.
  Expected: either the diff is empty, or the last commit touching the file is a newer sign-off. `reviewed` must be non-null.
  If the file changed after `bdf2cb3a` without a new sign-off, stop and ask the owner to sign off again.
- [ ] **Step 3: Read what plan 6 produced.** List these, and use them wherever later tasks say "plan 6's":
  - its charge readers: `git grep -n "FROM charges\|JOIN charges" -- frontend/lib`;
  - any booking-cancel function: `git grep -n "status = 'cancelled'" -- frontend/lib/server/booking`;
  - its migrations' version numbers.
- [ ] **Step 4: The suite and the type check pass.** Run both commands. Expected: every test passes, and the check exits 0.

### Task 1: Bring `main` into the branch

`main` is 10 commits ahead of this branch's base, `e3b60b26`: the Svelte removal, #348–#360. On 2026-12-19 no file was changed on both sides, so the merge should be clean.

**Files:** whatever the merge brings.

- [ ] **Step 1: Fetch and merge.**
  Run: `git fetch origin main && git merge --no-ff origin/main -m "Merge main (Svelte removal) into the lean loop"`.
  Expected: no conflicts. If a conflict appears, stop and show it. Do not resolve a conflict in `src/**` by hand: Task 3 deletes `src/`.
- [ ] **Step 2: Run the suite and the type check.** Expected: PASS, exit 0.
- [ ] **Step 3: The merge commit is the commit.** There is nothing else to commit.

### Task 2: Move the shared modules out of `src/`

**Files:**
- Create: `frontend/lib/shared/*.ts`, by moving files from `src/lib/`. Use `git mv`, so history follows.
- Modify: every surviving file that imports them. See Step 1.
- Modify: `frontend/VOICE.md`, which names `src/lib/plans.ts` and `src/lib/tutors.ts` as sources.
- Move: those modules' pure tests, from `tests/unit/<name>.test.mjs` to `tests/unit/shared/<name>.test.mjs`.
- Test: `tests/unit/backend/shared-imports.test.mjs`.

**Interfaces:**
- Produces: the same exports as before, at `frontend/lib/shared/<path>`. Nothing is renamed.
- Expected set. Confirm it in Step 1, because plans 5 and 6 may have changed it:
  - `plans`, `dates`, `lesson-mode`, `contact`, `availability-tag`, `teaching-hours`, `booking-files`;
  - `brand`, `tutors`, `marketing`, `scroll-lock`, `quiz-direction`;
  - `server/native-learning/public-sample.json`, which moves to `frontend/lib/shared/sample-game.json`.

- [ ] **Step 1: Compute the set.** The survivors are every tracked file outside `src/` that Task 3 does not delete. Task 3's delete list is in its Files block.
  Run: `git grep -hoE "(\.\./)+src/[A-Za-z0-9_./-]+" -- frontend scripts tests ':!frontend/app/app' ':!frontend/app/(auth)/enter' ':!frontend/app/(auth)/login' ':!frontend/app/(auth)/onboarding' ':!frontend/app/(auth)/portal' ':!frontend/app/api' ':!frontend/app/auth' ':!frontend/app/booking' ':!frontend/app/confirm-booking' ':!frontend/app/onboarding' ':!frontend/app/product-analytics' ':!frontend/app/feedback' ':!frontend/lib/family-*' ':!frontend/lib/backend*' ':!frontend/lib/api-runtime.ts' ':!frontend/lib/forward-headers.ts' ':!tests/characterization' ':!tests/browser' ':!tests/qa' | sed -E 's#^(\.\./)+##' | sort -u`.
  Then follow each listed file's own relative imports. Every file found this way is in the set.
  Rules:
  - A file in the set must import nothing outside the set. `node:*` imports are fine.
  - If a file under `src/lib/server/**` other than the sample JSON shows up, stop and ask. Plans 3b–5 promised that server code imports only pure modules.
  - `src/lib/learning/math.ts` is not moved. Point its importers at plan 5's port, `frontend/lib/math-text.ts`, instead.
  - `src/lib/server/quiz/types.ts` is not moved: the quiz is removed. Its importers (`frontend/components/quiz-signals.tsx`, `quiz-text.tsx`) are deleted in Task 3 if nothing that survives uses them.
- [ ] **Step 2: Write the failing test** `tests/unit/backend/shared-imports.test.mjs`:
  - `new code imports nothing from src/`: no file under `frontend/lib/server`, `frontend/lib/tree`, `frontend/lib/shared`, `frontend/app/{book,signin,signout,student,tutor,cron,files,practice}`, `frontend/components` or `scripts/backend` contains `src/lib` in an import specifier. List files with `fs.readdirSync(..., { recursive: true })` and read their text.
  - `shared modules import only each other`: every relative import inside `frontend/lib/shared/**` resolves inside `frontend/lib/shared/`.
- [ ] **Step 3: Run it to see it fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/shared-imports.test.mjs`.
  Expected: FAIL, naming files under `frontend/lib/server/booking/`.
- [ ] **Step 4: Move the files and rewrite the imports.**
  - `git mv` each file in the set.
  - Rewrite every importer's specifier. Keep the `.ts` extension in server code.
  - Point `frontend/app/sample-game/page.tsx` at `@/lib/shared/sample-game.json`.
  - In `frontend/VOICE.md`, replace `src/lib/plans.ts` with `frontend/lib/shared/plans.ts`, and `src/lib/tutors.ts` with `frontend/lib/shared/tutors.ts`.
  - Old files under `src/` that still import a moved file are deleted in Task 3, so they may break now. The type check covers only `frontend/`.
- [ ] **Step 5: Move the pure tests.** An old `tests/unit/*.test.mjs` moves to `tests/unit/shared/` when every `src/` import in it is a moved module. Change only its import paths. On 2026-12-19 these qualify:
  - `plans`, `lesson-mode`, `availability-tag`, `teaching-hours`, `booking-files`;
  - `tutors`, `scroll-lock`, `brand-tokens`, `phone-numbers`, `paybox`.

  Read each one first. A test that also boots the old runtime or imports `src/lib/server/**` stays where it is, and Task 3 deletes it.
- [ ] **Step 6: Run the suite and the type check.** Run them with the `tests/unit/shared` glob. Expected: PASS, exit 0.
- [ ] **Step 7: Commit**

```bash
git add -A -- frontend src tests/unit/shared tests/unit/backend/shared-imports.test.mjs tests/unit frontend/VOICE.md
git commit -m "Move the shared modules from src/lib to frontend/lib/shared"
```

### Task 3: Delete the old backend, its pages and its tests; redirect the old URLs

**Files:**
- Delete:
  - `src/` (whole);
  - `vite.api.config.ts`, `tsconfig.api.json`, root `tsconfig.json`, `playwright.qa.config.mjs`, `portal/`;
  - `frontend/app/api/`, `frontend/app/app/`, `frontend/app/auth/`, `frontend/app/booking/`, `frontend/app/confirm-booking/`, `frontend/app/onboarding/`, `frontend/app/product-analytics/`, `frontend/app/feedback/`;
  - `frontend/app/(auth)/{enter,login,onboarding,portal}/`, keeping `frontend/app/(auth)/auth-card.tsx`;
  - `frontend/lib/{api-runtime,backend,backend-path,forward-headers,family-server}.ts` and `frontend/lib/family-{bookings,chat,client,ui}.tsx`;
  - `tests/characterization/`, `tests/browser/`, `tests/qa/`, `tests/fixtures/`, `tests/unit/fixtures/`, every `tests/*.mjs` and `tests/*.json` at the top level, and every `tests/unit/*.test.mjs` left after Task 2;
  - `scripts/`, except `scripts/backend/`, `scripts/tree/` and `scripts/vendor-learning.mjs` (the last only if Step 6 finds it still needed);
  - `server/drive/`, `server/meabeclick-central-drive-sync.service`, `server/meabeclick-central-drive-sync.timer`;
  - `marketing/content-library/`: the marketing worker's code. Spec, "Removed": "delete `marketing/` code from the repo". *Ruling:* the campaign archives and copy in `marketing/2025-*`, `marketing/2026`, `marketing/copy` and `marketing/social` stay. They are material, not a running system;
  - `skills/` and `static/learning-media/`, if Step 6 finds no surviving reference to them.
- Create: `frontend/lib/legacy-redirects.ts`.
- Modify:
  - `frontend/proxy.ts`: drop the `src/` import and the `/app/library/connection` block, call `legacyRedirect` first, and update the matcher;
  - `frontend/next.config.ts`: drop headers for deleted paths;
  - `frontend/instrumentation.ts`: drop everything after the job runner start, that is the `MEABECLICK_NEXT_API_ENTRY` and `ADDRESS_HEADER` block;
  - root `package.json` and `package-lock.json`;
  - surviving pages that link to `/booking`, which now link to `/book`;
  - `.gitignore` entries for deleted build folders.
- Test: `tests/unit/backend/legacy-redirects.test.mjs`, `tests/unit/backend/no-old-backend.test.mjs`.

**Interfaces:**
- Produces: `export function legacyRedirect(pathname: string, search: string): { location: string; status: 307 | 308 } | null;` in `frontend/lib/legacy-redirects.ts`. The table:

| Old path | New location | Status | Query kept |
|---|---|---|---|
| `/booking`, `/booking/` | `/book` | 308 | yes (campaign links) |
| `/booking/*` | `/book` | 307 | no |
| `/confirm-booking` | `/book` | 307 | no |
| `/app/dashboard`, `/app/students/*`, `/app/report/*`, `/app/tutor-setup*`, `/app/library*`, `/app/plan/*`, `/app/metrics`, `/app/marketing`, `/app/quiz-content*`, `/app/native-review-activities*`, `/app/receipt/*`, `/login` | `/tutor` | 307 | no |
| `/app/student*`, `/app/parent`, `/portal`, `/enter`, `/onboarding` | `/student` | 307 | no |
| any other `/app` or `/app/*` | `/signin` | 307 | no |
| anything else | `null` | — | — |

`/tutor` and `/student` already redirect a signed-out visitor to `/signin` (plan 2).

- [ ] **Step 1: Write the failing tests.**
  - In `legacy-redirects.test.mjs`:
    - `/booking keeps its campaign query and goes to /book`: `legacyRedirect('/booking', '?utm_source=ig')` deep-equals `{ location: '/book?utm_source=ig', status: 308 }`.
    - `an old sign-in link lands on sign-in without its token`: `legacyRedirect('/enter', '?t=abc')` gives `{ location: '/student', status: 307 }`. `legacyRedirect('/confirm-booking', '?token=x').location` is `'/book'`.
    - `old tutor pages go to the tutor dashboard`: each of `/app/dashboard`, `/app/students/s1`, `/login` gives location `/tutor`.
    - `new pages are not redirected`: each of `/book`, `/signin`, `/student`, `/tutor`, `/`, `/practice/x` gives `null`.
    - `the proxy applies the redirects first`: the source of `frontend/proxy.ts` calls `legacyRedirect(` before `randomBytes(`, and imports nothing from `src/`.
  - In `no-old-backend.test.mjs`:
    - `the old backend is gone`: none of `src/`, `frontend/app/api`, `frontend/lib/api-runtime.ts`, `vite.api.config.ts` exists.
    - `nothing calls the old backend`: no file under `frontend/` (excluding `node_modules` and `.next`) contains `backendFetch`, `MEABECLICK_NEXT_API_ENTRY`, `api-runtime` or the text `src/lib`.
    - `no surviving page links to the old booking page`: no `.tsx` under `frontend/app` or `frontend/components` contains `href="/booking"`.
- [ ] **Step 2: Run them to see them fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/legacy-redirects.test.mjs tests/unit/backend/no-old-backend.test.mjs`.
  Expected: FAIL.
- [ ] **Step 3: Delete the listed files** with `git rm -r`.
- [ ] **Step 4: Implement `legacy-redirects.ts`** and wire it into `proxy.ts`. When it returns a value, respond with `NextResponse.redirect(new URL(location, request.url), status)` and `Cache-Control: no-store`. Add these to the matcher so the proxy sees them: `booking`, `confirm-booking`, `enter`, `portal`, `login`, `onboarding` and `app/`. Drop the matcher exclusions for deleted routes.
- [ ] **Step 5: Change the links.** In surviving files, replace `href="/booking"` with `href="/book"`. On 2026-12-19 these were `landing-controls.tsx`, `sample-game/page.tsx` and `sample-quiz.tsx`.
- [ ] **Step 6: Remove what nothing uses any more.**
  - For each file under `frontend/components/`, `frontend/lib/` (outside `server`, `tree`, `shared`, `practice`), `static/` (other than `images/` and the Google verification file), `skills/` and `scripts/vendor-learning.mjs`, search for its name in surviving code: `git grep -l "<basename without extension>" -- frontend scripts templates Dockerfile .github`.
  - Delete it when nothing outside itself refers to it.
  - Keep `static/learning-assets/` and `scripts/vendor-learning.mjs` only if a surviving page loads `/learning-assets/`.
- [ ] **Step 7: Trim the root `package.json`.**
  - `scripts`:
    - `"test"` is the suite command from Global Constraints, with the globs in single quotes;
    - `"check"` is `npm --prefix frontend run check`.
  - Keep `"type": "module"` and `engines`.
  - `dependencies`: none.
  - `devDependencies`: only packages that a surviving test, script or `monitoring/` file imports by bare name. Find them with `git grep -hoE "from ['\"][^.'\"/][^'\"]*['\"]" -- tests scripts monitoring | sort -u`. On 2026-12-19 these were `jose` (for `tests/unit/backend/google.test.mjs`) and `@playwright/test` (for `monitoring/`). Keep their current version ranges.
  - Run `npm install` to rewrite `package-lock.json`.
- [ ] **Step 8: Run the suite and the type check.** Expected: PASS, exit 0.
  Then run `npm --prefix frontend run build`. Expected: exit 0, with no route under the deleted paths in the route list.
- [ ] **Step 9: Commit**

```bash
git add -A -- src frontend tests scripts server marketing/content-library skills static portal package.json package-lock.json vite.api.config.ts tsconfig.api.json tsconfig.json playwright.qa.config.mjs .gitignore
git commit -m "Remove the old backend, its pages and tests; redirect the old URLs"
```

### Task 4: Health route, image, Compose, CI and the deploy check

**Files:**
- Create: `frontend/lib/server/health.ts`, `frontend/app/healthz/route.ts`.
- Modify:
  - `Dockerfile`, `.dockerignore`, `docker-compose.yml`;
  - `.github/workflows/deploy.yml`, `.github/workflows/reliability.yml`;
  - `scripts/smoke-release-image.sh`, `server/deploy-production.sh`;
  - `monitoring/supercheck/public.pw.ts`, `supercheck.config.ts`.
- Delete:
  - `.github/workflows/next-frontend.yml`;
  - `scripts/test-release-lesson.sh` (if Task 3 kept it);
  - `scripts/check-native-browser.mjs`;
  - `monitoring/supercheck/ops-workflows.pw.ts`.
- Test: `tests/unit/backend/health.test.mjs`, `tests/unit/backend/release-config.test.mjs`.

**Interfaces:**
- Produces: `export function healthz(db: () => DatabaseSync): Response;` in `health.ts`.
  - Runs `SELECT 1`. Answers `200 {"ok":true}`, or `503 {"ok":false}` when the query throws.
  - Sets `Cache-Control: no-store`. Returns no other detail.
  - The route: `export const GET = () => healthz(database);`.

**Image (`Dockerfile`):**
- `next-builder` stage:
  - runs only `npm ci --prefix frontend`;
  - runs `node scripts/vendor-learning.mjs` only if Task 3 kept that script;
  - runs `npm --prefix frontend run build`.
  - No root `npm ci`, no `build:next-api`.
- `runtime` stage:
  - keeps `ca-certificates`. Keep its whole comment: Codex reads the system trust store;
  - drops `chromium`, `poppler-utils`, `fontconfig`, the Heebo font copy, `fc-cache`, `CHROME_BIN`, `check-native-browser`, the root `npm ci` and the `src/` copies and symlinks. Keep any of them only if `git grep` finds a surviving use;
  - keeps `RUN npm install -g @openai/codex@0.149.0` and its comment. Plan 5's generation runner depends on it;
  - keeps `ENV CODEX_HOME=/app/.codex`;
  - copies, as `node:node`: `package.json` (root, for `"type": "module"`), `templates ./templates`, `scripts/backend ./scripts/backend`, `frontend/lib ./frontend/lib`. *Ruling:* the Next bundle inlines the master tree, but the scripts read `templates/` and the `.ts` sources at run time;
  - adds `HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`.
- `next-app` stage:
  - drops `build-next-api`, the `src` symlink and `MEABECLICK_NEXT_API_ENTRY`;
  - keeps the `templates` and `static` symlinks only if something uses them.
- `.dockerignore`: add `!scripts/backend/` and `!scripts/backend/**` after `scripts/*`.

**Compose (`docker-compose.yml`, `app` service):**
- Keep:
  - `image:` with its `APP_TAG` guard, `ports`, `env_file`;
  - the `./data`, `./codex-home:/app/.codex` and `./service-account.json` mounts, with their comments;
  - `cap_drop`, `security_opt`, `mem_limit`, `pids_limit`, logging.
- Environment:
  - keep `NODE_ENV`, `PORT`, `DATA_DIR=/app/data`, `CODEX_HOME=/app/.codex`;
  - add `SITE_URL=https://meabeclick.com`;
  - drop `PROTOCOL_HEADER`, `HOST_HEADER`, `ADDRESS_HEADER`, `XFF_DEPTH`, `PORTAL_DIR` and `BODY_SIZE_LIMIT`, with their adapter-node comments;
  - keep `ORIGIN` only if surviving code reads it.
- Leave the `caddy` service and `server/Caddyfile` unchanged. *Ruling:* `/content-media/*` and the analytics routes are follow-ups, listed in the runbook.

**CI (`deploy.yml`):**
- `verify-code`:
  - `npm ci`, `npm ci --prefix frontend`;
  - `node scripts/vendor-learning.mjs`, only if kept;
  - `npm test`, `npm run check`, `npm --prefix frontend run build`.
- Delete the `verify-ui` and `verify-next` jobs. Their journeys tested retired pages. `build.needs` becomes `[verify-code]`, and the "Require … verification" step checks only `verify-code`.
- `build`: drop the "simulated lesson approval" step.
- "Verify production after deploy" polls these:
  - `https://meabeclick.com/healthz` returns `{"ok":true}`;
  - `https://meabeclick.com/book` returns 200, its body matches `<h1(?:\s[^>]*)?>קביעת שיעור</h1>`, and its first JS and CSS `/_next/static` assets are healthy.
  - Drop `/api/me` and `/booking`.
- `reliability.yml`:
  - keep only the Supercheck public job;
  - delete the coverage job and the build job, which ran `scripts/monitoring` and the old build.

**Release smoke (`scripts/smoke-release-image.sh "$IMAGE"`):** rewrite it to check each item below, then remove the container and temp directory on exit.
- Start the image with:
  - a temp `DATA_DIR`, mounted at `/app/data`;
  - `SITE_URL=http://127.0.0.1:3000`, `MEABECLICK_JOBS=off`;
  - no `.env`.
- Wait up to 60 s for `GET /healthz` to return `{"ok":true}`.
- Pages:
  - `/book` returns 200 with the `<h1>` above;
  - `/signin` returns 200;
  - `/booking?x=1` returns 308 with `location: /book?x=1`.
- Inside the container (`docker exec`):
  - `codex --version` exits 0;
  - `node -e "process.exit(process.features.typescript ? 0 : 1)"` exits 0;
  - `node scripts/backend/backup-db.mjs` exits 0, and its last line is `local only`.

**VPS deploy check (`server/deploy-production.sh`).** It is installed on the VPS as `/usr/local/sbin/meabeclick-production-deploy`.
- *Ruling:* make it **transitional**, so it can be installed before the merge and still accept the old image.
- In the embedded JS check, the app is ready when either of these holds:
  - **new:** `/healthz` is `{"ok":true}`, and `/book` returns 200 with the new `<h1>`;
  - **old:** `/api/me` is `{"authenticated":false}`, and `/booking` returns 200 with `הזמנת שיעור`.
- The pre-lock lease wait counts live leases in two places, and a missing file or table counts as 0:
  - the old `native_lesson_jobs` in `/app/data/results.db`;
  - the new `jobs` table in `/app/data/meabeclick.db`, rows with `state = 'running' AND lease_until > now`.
- Add a header comment: the old branch is removed in a follow-up after the cutover.

**Supercheck:**
- `public.pw.ts`:
  - the home page has a link to `/book`;
  - `/book` returns 200;
  - `/booking` returns 308 to `/book`;
  - `/tutor` and `/student` redirect to `/signin`;
  - `/healthz` returns `{"ok":true}`.
- `supercheck.config.ts` drops the "MVP workflow health" job.
- Deploying it is a runbook step (step B12).

- [ ] **Step 1: Write the failing tests.**
  - `health.test.mjs`:
    - `healthz answers ok while the database answers`: with `openDatabase(':memory:')`, the status is 200, the body `{ ok: true }`, and `cache-control` is `no-store`.
    - `healthz answers 503 when the database throws`: with `() => { throw new Error('x') }`, the status is 503 and the body `{ ok: false }`.
  - `release-config.test.mjs`. It reads files as text:
    - `the image keeps Codex and its home`: `Dockerfile` matches `/npm install -g @openai\/codex@\d/` and `/ENV CODEX_HOME=\/app\/\.codex/`.
    - `the image carries the scripts and templates`: `Dockerfile` contains `COPY --chown=node:node templates ./templates`, `scripts/backend` and `frontend/lib`. `.dockerignore` contains `!scripts/backend/**`.
    - `the image checks health on /healthz`: `Dockerfile` has a `HEALTHCHECK` line that contains `/healthz`. It contains none of `legacy`, `build-next-api` or `MEABECLICK_NEXT_API_ENTRY`.
    - `compose keeps the Codex mount and sets SITE_URL`: `docker-compose.yml` contains `./codex-home:/app/.codex`, `CODEX_HOME=/app/.codex` and `SITE_URL=https://meabeclick.com`. It does not contain `PORTAL_DIR`.
    - `the deploy checks match the /book page`: `frontend/app/book/page.tsx` contains `title="קביעת שיעור"`. Both `deploy.yml` and `server/deploy-production.sh` contain `קביעת שיעור` and `/healthz`.
    - `the deploy check still accepts the old image during the cutover`: `server/deploy-production.sh` contains both `/api/me` and `meabeclick.db`.
    - `CI runs the new suite`: `deploy.yml` contains `npm test` and has no `verify-ui:` and no `build:next-api`.
- [ ] **Step 2: Run them to see them fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/health.test.mjs tests/unit/backend/release-config.test.mjs`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the health module and route, then make every file change listed above.
  - Exclude `healthz` from the proxy matcher. It needs no page policy.
  - Run `bash -n` on both shell scripts.
- [ ] **Step 4: Run the suite and the type check.** Expected: PASS, exit 0.
- [ ] **Step 5: Build and smoke the image locally.**
  Run: `docker build --target next-app -t meabeclick:cutover . && bash scripts/smoke-release-image.sh meabeclick:cutover`.
  Expected: every check passes and the script exits 0. If Docker is not available, say so and leave this to CI's `build` job on the PR.
- [ ] **Step 6: Commit**

```bash
git add -A -- frontend/lib/server/health.ts frontend/app/healthz frontend/proxy.ts Dockerfile .dockerignore docker-compose.yml .github scripts server/deploy-production.sh monitoring supercheck.config.ts tests/unit/backend/health.test.mjs tests/unit/backend/release-config.test.mjs
git commit -m "Cutover image: health route, slimmer runtime, new CI and deploy checks"
```

### Task 5: Rebuilt cron jobs (family reminder, calendar reminder, ops health)

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration `reminders`).
- Create:
  - `frontend/lib/server/cron/remind-family.ts`, `remind-calendar.ts`, `ops-health.ts`, `handlers.ts`, `default-deps.ts`;
  - `frontend/app/cron/remind-family/route.ts`, `remind-calendar/route.ts`, `ops-health/route.ts`.
- Modify: `frontend/lib/server/booking/emails.ts`, only to export the place helper if it is not exported yet.
- Test: `tests/unit/backend/cron/remind-family.test.mjs`, `remind-calendar.test.mjs`, `ops-health.test.mjs`, `cron-routes.test.mjs`.

**Interfaces:**
- Consumes:
  - `cronAuthorized` (`cron.ts`), `Mailer`, `MailMessage` (`mail.ts`);
  - `when`, `LessonFacts` and the place helper (`booking/emails.ts`);
  - `readTutorCalendar` (`booking/tutor-calendar.ts`);
  - `TUTOR_PHONE` (`frontend/lib/shared/contact.ts`), `BACKUP_KEEP_DAYS` (`backup.ts`).
- Migration `reminders`:

```sql
CREATE TABLE reminders (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL CHECK (kind IN ('before-lesson')), status TEXT NOT NULL CHECK (status IN ('pending','sent','failed')),
  detail TEXT, at TEXT NOT NULL, UNIQUE (booking_id, kind));
```

- Produces:

```ts
// remind-family.ts
export const NEAR_MS = 2 * 3_600_000, FAR_MS = 24 * 3_600_000;
export function familyReminderCandidates(db: DatabaseSync, now: Date): number[]; // booking ids, status 'booked', history_only = 0 once Task 8 lands, start in [now+NEAR, now+FAR], no reminders row; by start
export function familyReminderEmail(to: string, f: LessonFacts, tutorPhone: string): MailMessage;
export function sendFamilyReminders(deps: { db: DatabaseSync; mailer: Mailer | null; now: () => Date }): Promise<{ considered: number; sent: number; failed: number }>;
// remind-calendar.ts
export const CALENDAR_REMINDER_TEXT: string;
export type WhatsAppSend = (text: string) => Promise<boolean>;
export function callMeBot(env: Record<string, string | undefined>, fetchImpl?: typeof fetch): WhatsAppSend | null; // null unless CALLMEBOT_PHONE and CALLMEBOT_API_KEY
export function sendCalendarReminders(deps: { db: DatabaseSync; mailer: Mailer | null; whatsapp: WhatsAppSend | null }): Promise<{ channel: 'whatsapp' | 'email' | 'none'; sent: number }>;
// ops-health.ts
export type OpsProblem = 'backup-stale' | 'drive-broken' | 'mail-missing' | 'jobs-failed' | 'calendar-failed' | 'reminder-failed';
export const OPS_PROBLEM_TEXT: Readonly<Record<OpsProblem, string>>;
export function opsProblems(db: DatabaseSync, o: { backupDir: string; mailer: Mailer | null }, now: Date): OpsProblem[]; // in the type's order
export function opsAlertEmail(to: string, problems: OpsProblem[]): MailMessage;
export function runOpsHealth(deps: { db: DatabaseSync; mailer: Mailer | null; backupDir: string; now: () => Date }): Promise<{ problems: OpsProblem[]; alerted: boolean }>;
// handlers.ts
export interface CronDeps { db: DatabaseSync; mailer: Mailer | null; whatsapp: WhatsAppSend | null; backupDir: string; cronKey: string | undefined; now: () => Date }
export function createCronHandlers(deps: CronDeps): { remindFamily(req: Request): Promise<Response>; remindCalendar(req: Request): Promise<Response>; opsHealth(req: Request): Promise<Response> };
// default-deps.ts
export function cronHandlers(): ReturnType<typeof createCronHandlers>; // memoized; database(), gmailMailer(), callMeBot(process.env), BACKUP_DIR || <DATA_DIR or ./data>/backups, CRON_KEY
```

**Behavior:**
- **Every handler:**
  - accepts only `POST`, else `405`;
  - checks `x-cron-key` with `cronAuthorized`, else `401 {"error":"unauthorized"}`, with nothing done;
  - sets `Cache-Control: no-store`.
- **`remindFamily`:**
  - For each candidate, claim it first with `INSERT INTO reminders (…, status 'pending')`. A `UNIQUE` failure means another run took it: skip it.
  - Then send to the booking's `contact_email`. Mark the row `sent`, or `failed` with an error `detail` of at most 200 characters, never an address.
  - With no mailer, every claimed row is `failed` with detail `no mailer`.
  - Answers `200 {considered, sent, failed}`.
  - *Ruling:* a failure is not mailed to the tutor at once. `opsHealth` reports `reminder-failed` the next morning.
- **`familyReminderEmail`:**
  - Subject: `תזכורת לשיעור הקרוב`.
  - `text`, lines joined with `\n`:
    1. `תזכורת לשיעור הקרוב`
    2. (empty line)
    3. `👤 תלמיד/ה: ${studentName}`
    4. `📅 מועד: ${when(start)}`
    5. `⏱️ אורך: ${minutes} דקות`
    6. the place lines the booking confirmation uses
    7. (empty line)
    8. `צריך לשנות או לבטל? כתבו למורה בוואטסאפ:`
    9. `https://wa.me/${tutorPhone digits}`
  - `html` holds the same lines in `<p dir="rtl">`, every value escaped.
- **`remindCalendar`** sends `CALENDAR_REMINDER_TEXT` = `🗓️ תזכורת: עדכני את לוח השנה שלך לשבוע הבא! בשעה 20:00 ייפתחו חלונות ההזמנה לשיעורים.` (the old text, verbatim).
  - With `whatsapp`, it sends once by WhatsApp, as the old route did.
  - Otherwise it emails every active tutor with role `tutor`. Subject: `תזכורת: עדכון לוח השנה לפני פתיחת ההזמנות`.
  - Answers `200 {channel, sent}`. If nothing could be sent, it answers `503`, so the timer's `curl --fail` fails.
  - `callMeBot` GETs `https://api.callmebot.com/whatsapp.php` with `phone`, `text` and `apikey` as query parameters and a 15-second timeout. A 2xx answer counts as sent.
- **`opsProblems`:**
  - `backup-stale`: there is no file in `backupDir` named like `meabeclick-YYYY-MM-DD-HHmm.db`, or the newest one's mtime is more than 26 h before `now`.
  - `drive-broken`: there is no `drive_connection` row, or its `status` is `broken`.
  - `mail-missing`: `mailer` is null.
  - `jobs-failed`: some `jobs` row is `failed` with `updated_at` in the last 48 h.
  - `calendar-failed`: some `booked` booking has `calendar_failed_at` in the last 48 h.
  - `reminder-failed`: some `reminders` row is `failed` with `at` in the last 48 h.
- **`opsHealth`:**
  - No problems: `200 {"ok":true,"problems":[]}`.
  - Otherwise it emails every active owner (role `owner`):
    - subject `מאה בקליק: בדיקת הבוקר מצאה בעיה`;
    - one line per problem, from `OPS_PROBLEM_TEXT`;
    - then the line `פרטים: journalctl --user -u meabeclick-ops-health`.
  - It answers `200 {"ok":false,problems,"alerted":true}` when the email went out. If it could not be sent, it answers `503`. The unit's `OnFailure=` then fires `server/health-alert.sh`.
- **`OPS_PROBLEM_TEXT`, exact:**

| Code | Hebrew |
|---|---|
| backup-stale | הגיבוי הלילי לא רץ ב־26 השעות האחרונות. |
| drive-broken | החיבור ל־Drive לא עובד. צריך לחבר אותו מחדש בעמוד Drive של המורה. |
| mail-missing | שליחת המיילים לא מוגדרת בשרת. |
| jobs-failed | פעולה ברקע נכשלה. אפשר לראות אותה ברשימת הבדיקה בלוח הבקרה. |
| calendar-failed | שיעור לא נכתב ליומן. כדאי לבדוק את הגדרות היומן. |
| reminder-failed | תזכורת לשיעור לא נשלחה למשפחה. |

- [ ] **Step 1: Write the failing tests.** Use `:memory:` with `MIGRATIONS`, plan 2's `seedStudent` helper, `insertBooking`, a fake mailer that pushes to `sent[]` (and a throwing one), a temp `backupDir`, and a fixed `now`.
  - `remind-family.test.mjs`:
    - `only lessons 2 to 24 hours ahead are reminded`: lessons starting in 1 h, 3 h, 23 h and 25 h give the 3 h and 23 h ones. A `cancelled` lesson is never a candidate.
    - `a lesson is reminded once, even by two runs at once`: two concurrent `sendFamilyReminders` calls send one email in total, and `reminders` has one `sent` row.
    - `a failed send is recorded without the address`: with a mailer that throws, the row is `failed` and its `detail` contains no `@`.
    - `the reminder names the lesson and the way to change it`: `text` contains `תזכורת לשיעור הקרוב`, `⏱️ אורך: 90 דקות` and `https://wa.me/`, and `html` escapes `<`.
  - `remind-calendar.test.mjs`:
    - `WhatsApp is used when configured`: a fake `whatsapp` receives `CALENDAR_REMINDER_TEXT`, and the result is `{channel:'whatsapp', sent:1}`.
    - `email goes to every active tutor otherwise`: with two tutors, one an owner, `sent` is 1 and the recipient is the role-`tutor` email.
    - `nothing to send with gives 503`: through the handler, with no WhatsApp and no mailer.
    - `CallMeBot is off without both settings`: `callMeBot({CALLMEBOT_PHONE:'1'})` is null.
  - `ops-health.test.mjs`:
    - `a healthy box has no problems`: a fresh backup file in `backupDir`, a `drive_connection` row with status `ok`, and a mailer give `[]`.
    - `each problem is found`: one case per code, each reaching exactly that code.
    - `problems are mailed to the owners`: one email, to the owner, holding the `OPS_PROBLEM_TEXT` line.
    - `an alert that cannot be sent answers 503`.
    - `every problem has Hebrew copy`: the keys of `OPS_PROBLEM_TEXT` equal the six codes, and no value is empty.
  - `cron-routes.test.mjs`:
    - `cron routes need the key and POST`: a missing or wrong key gives 401 and sends nothing, a GET gives 405, and the right key gives 200.
    - `every cron route only delegates`: each `frontend/app/cron/*/route.ts` exports `POST`, has no `GET`, and is at most 6 lines.
- [ ] **Step 2: Run them to see them fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test 'tests/unit/backend/cron/**/*.test.mjs'`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the migration, the modules and the three routes. In `familyReminderCandidates`, add the `history_only = 0` condition in Task 8, not now. Task 8's test covers it.
- [ ] **Step 4: Run the suite and the type check.** Expected: PASS, exit 0.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server/migrations.ts frontend/lib/server/cron frontend/app/cron frontend/lib/server/booking/emails.ts tests/unit/backend/cron
git commit -m "Cron: family and calendar reminders and the morning health check, rebuilt"
```

### Task 6: Server timers, backup and restore scripts

**Files:**
- Modify:
  - `server/backup-db.sh` (rewrite), `server/restore-db.sh` (rewrite);
  - `server/meabeclick-backup.service`, `server/meabeclick-report-prompt.service`, `server/meabeclick-remind-family.service`, `server/meabeclick-remind.service`, `server/meabeclick-ops-health.service`.
- Keep unchanged:
  - `server/health-alert.sh`, `server/meabeclick-health-alert@.service`;
  - every `.timer` file;
  - `server/analytics/`.
- Test: `tests/unit/backend/server-units.test.mjs`.

**What each file does:**
- **`server/backup-db.sh`:**
  - Runs `set -euo pipefail` from the checkout root.
  - Finds the app container with `docker ps -q --filter label=com.docker.compose.project=mea-beclick --filter label=com.docker.compose.service=app`. This is the deploy script's own selector. `docker compose exec` would need `APP_TAG`.
  - Exits 1 with `app container not running` when there is none.
  - Runs `docker exec "$c" node scripts/backend/backup-db.mjs` and passes its exit code on.
  - The backup lands in `./data/backups/` on the host, which is `/app/data/backups` in the container, and in Drive `MeaBeclick/backups/`. 14 days are kept in each place: plan 3a's `runBackup`.
- **`server/restore-db.sh [stamp] [target]`:**
  - Restores `<dir>/meabeclick-<stamp>.db`, the newest when `stamp` is omitted, into `target` (default `./restore-drill`). `<dir>` is `BACKUP_DIR` when set, else `data/backups`.
  - Keeps the old script's refusals: the target may not be `data/`, `/`, `$HOME`, the backup directory or anything inside them.
  - Copies the file, then runs `sqlite3 <copy> "PRAGMA integrity_check;"`, which must print `ok`, and `PRAGMA foreign_key_check;`, which must print nothing.
  - Prints the restored path. It never touches the live database.
- **`meabeclick-backup.service`:** `ExecStart=/bin/bash server/backup-db.sh` and `OnFailure=meabeclick-health-alert@%n.service`.
- **The four app-calling services.** Each is `Type=oneshot`, with `After=network-online.target` and `EnvironmentFile=%h/mea-beclick/.cron-key.env`. Each calls `ExecStart=/usr/bin/curl -sS --fail --max-time <s> -X POST -H "X-Cron-Key: ${CRON_KEY}" http://127.0.0.1:3000/cron/<route>`:

| Unit | Route | `--max-time` | `OnFailure` |
|---|---|---|---|
| `meabeclick-report-prompt.service` | `report-prompt` (plan 4) | 60 | — |
| `meabeclick-remind-family.service` | `remind-family` | 120 | — |
| `meabeclick-remind.service` | `remind-calendar` | 60 | — |
| `meabeclick-ops-health.service` | `ops-health` | 120 | `meabeclick-health-alert@%n.service` |

Keep each unit's `Description=` and comments. Update any comment that names an old route.

- [ ] **Step 1: Write the failing test** `server-units.test.mjs`:
  - `every timer calls a cron route that exists`: for every `server/meabeclick-*.service` with `curl`, the URL path is `/cron/<x>`. `frontend/app/cron/<x>/route.ts` exists and exports `POST`. The command has `-X POST` and `X-Cron-Key`.
  - `no unit calls the old API`: no `server/*.service` contains `/api/`.
  - `one report reminder only`: exactly one unit file contains `report-prompt`.
  - `the backup runs the new script in the app container`: `server/backup-db.sh` contains `scripts/backend/backup-db.mjs` and `com.docker.compose.service=app`, and does not contain `results.db`.
  - `the sync timer is gone`: no file under `server/` has `central-drive-sync` in its name.
  - `the scripts parse`: `bash -n` exits 0 for `server/backup-db.sh` and `server/restore-db.sh` (`spawnSync`).
- [ ] **Step 2: Run it to see it fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/server-units.test.mjs`.
  Expected: FAIL.
- [ ] **Step 3: Rewrite the scripts and units** as above.
- [ ] **Step 4: Try the restore script against a scratch backup.**
  1. Make a backup of a scratch database: `MEABECLICK_DB_PATH=<scratch>/s.db BACKUP_DIR=<scratch>/b node scripts/backend/backup-db.mjs`.
  2. Run `BACKUP_DIR=<scratch>/b bash server/restore-db.sh '' <scratch>/r`.
  3. Expected: it prints the restored path. A second run with the target `data` refuses.
- [ ] **Step 5: Run the suite.** Expected: PASS.
- [ ] **Step 6: Commit**

```bash
git add -A -- server tests/unit/backend/server-units.test.mjs
git commit -m "Server timers call the new cron routes; backup and restore for the new database"
```

### Task 7: Old keys and old statuses (pure helpers for the import)

**Files:**
- Create: `frontend/lib/tree/legacy-keys.ts`, `frontend/lib/server/import/legacy.ts`.
- Modify: `scripts/tree/merge.ts`. It imports `TEMPLATE_PREFIX` instead of its private `PREFIX`.
- Test: `tests/unit/backend/import/legacy.test.mjs`.

**Interfaces:**
- Consumes: `MarkColor` (`frontend/lib/tree/colors.ts`), `Level` (`frontend/lib/tree/master.ts`).
- Produces:

```ts
// legacy-keys.ts
export const TEMPLATE_PREFIX: Readonly<Record<string, string>>; // math-1-2→g1-2, math-3-4→g3-4, math-5-6→g5-6, math-7→g7, math-8→g8, math-9→g9, math-3u|4u|5u→hs
export function masterKeyFor(planTemplateId: string, nodeKey: string): string | null;
// legacy.ts
export type OldStatus = 'not_checked' | 'started' | 'guided' | 'with_help' | 'independent' | 'needs_review';
export interface OldStatusEvent { id: number; nodeId: number; status: OldStatus; corrects: number | null; at: string }
export interface OldCurrent { status: OldStatus; at: string; eventId: number }
export function currentOldStatuses(events: OldStatusEvent[]): Map<number, OldCurrent>; // by node id; nodes whose current status is not_checked are left out
export function colorForOldStatus(s: OldStatus): MarkColor | null;
export function parseOldGrade(label: string | null, templateIds: string[]): number | null;
export function levelsFor(grade: number, bagrutUnits: number | null, enrollmentLevel: string | null): { levels: Level[]; guessed: boolean };
export function splitName(full: string): { firstName: string; lastName: string } | null;
```

**Rules:**
- **`masterKeyFor`:**
  - A key with `:` is a foundation reference `"<templateId>:<skillKey>"`. Use that template's prefix: `masterKeyFor('math-9', 'math-7:num.signed.concept')` is `'g7.num.signed.concept'`.
  - Keys starting with `foundations:` give `null`.
  - Any other key uses the plan's own template: `masterKeyFor('math-5u', 'func.basics.linquad')` is `'hs.func.basics.linquad'`.
  - An unknown template gives `null`.
  - This is plan 1's merge rule: "skill key = `<prefix>.<skill key>`".
- **`currentOldStatuses`** ports the old `effectiveStatusEvents` and `currentStatus` (`src/lib/server/plans/view.ts`, deleted in Task 3; read it with `git show e3b60b26:src/lib/server/plans/view.ts`). Exactly:
  - Only events whose `corrects` names an existing event in the list count as corrections.
  - A correction drops out of its own place. It takes the place (`id`) of the event it corrects.
  - A chain of corrections resolves to the newest correction, at the original event's place. A cycle stops the chain without hanging.
  - The node's current status is the one at the highest place.
  - The returned `at` and `eventId` are those of the event whose status won, after corrections.
- **`colorForOldStatus`** (spec):
  - `independent` → `green`;
  - `with_help`, `guided`, `started` → `yellow`;
  - `needs_review` → `red`;
  - `not_checked` → `null`.
- **`parseOldGrade`:**
  - The label is trimmed. It may be one of `GRADE_LEVELS` (`כיתה א–ב` … `כיתה יב`; read them with `git show e3b60b26:src/lib/grade-levels.ts`), the bare Hebrew letter(s) without `כיתה`, or digits 1–12.
  - Bands map to their upper grade (2, 4, 6). A hyphen `-` is accepted in place of `–`.
  - With no usable label, the first matching template ID decides: `math-7|8|9` → 7|8|9; `math-1-2` → 2, `math-3-4` → 4, `math-5-6` → 6. High-school templates give no grade.
  - Otherwise `null`.
- **`levelsFor`:**
  - Grades 1–9 give `{levels: [], guessed: false}`.
  - Grades 10–12:
    - `bagrutUnits` in 3–5 gives `[bagrutUnits]`;
    - otherwise a single digit 3–5 in `enrollmentLevel` next to `יח` (`/([345])\s*יח/`) gives that level;
    - otherwise `{levels: [3,4,5], guessed: true}`.
- **`splitName`:**
  - Trim, then collapse runs of whitespace.
  - The first word is the first name. The rest is the last name.
  - Fewer than two words gives `null`. So does a part longer than 60 characters.

- [ ] **Step 1: Write the failing tests** in `legacy.test.mjs`:
  - `the key prefixes match the merged master tree`: for 20 skills sampled from `templates/plans/*.json`, read with `fs` (every 15th skill key of every template), `masterKeyFor(template.id, skill.key)` is a skill key in `templates/tree/master-tree.json`.
  - `foundation references use their own template`, and `foundation containers and unknown templates give null`: use the examples above.
  - `a corrected status seeds the corrected value, at the corrected event's place`:
    - Events: `{id:1, node:7, started}`, `{id:2, node:7, independent}`, `{id:3, node:7, needs_review, corrects:1}`. Node 7 is `independent`, because event 2's place is higher than 1's.
    - With `{id:4, node:7, with_help, corrects:2}` added, node 7 is `with_help`, with `eventId: 4`.
  - `a correction of a correction resolves to the newest`: `{1 started}`, `{2 guided corrects 1}`, `{3 independent corrects 2}` give `independent`, with `eventId: 3`.
  - `a correction cycle does not hang`: two events that correct each other return within the test timeout.
  - `not checked leaves the node out`: a node whose current status is `not_checked` is not in the map.
  - `old statuses map to the spec's colors`: a table of all six.
  - `grades parse from labels, letters, digits and templates`. `parseOldGrade` maps:

    | Input | Templates | Result |
    |---|---|---|
    | `'כיתה ז'` | — | 7 |
    | `'כיתה ג-ד'` | — | 4 |
    | `'יא'` | — | 11 |
    | `'10'` | — | 10 |
    | `null` | `['math-8']` | 8 |
    | `null` | `['math-4u']` | `null` |
    | `'גן'` | `[]` | `null` |

  - `levels come from units, then the enrollment text, else all three`:
    - `levelsFor(11, 4, null)` is `{[4], false}`;
    - `levelsFor(11, null, '5 יח"ל')` is `{[5], false}`;
    - `levelsFor(12, null, null)` is `{[3,4,5], true}`;
    - `levelsFor(8, 4, null)` is `{[], false}`.
  - `names split into first and last`:
    - `'Dana  Testname'` gives `{Dana, Testname}`;
    - `'Dana Ben Test'` gives `{Dana, 'Ben Test'}`;
    - `'Dana'` gives `null`.
- [ ] **Step 2: Run them to see them fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/import/legacy.test.mjs`.
  Expected: FAIL.
- [ ] **Step 3: Implement** both modules, and switch `merge.ts` to `TEMPLATE_PREFIX`.
- [ ] **Step 4: Run the suite.** Expected: PASS. Plan 1's `merge.test.mjs` still passes.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/tree/legacy-keys.ts frontend/lib/server/import/legacy.ts scripts/tree/merge.ts tests/unit/backend/import/legacy.test.mjs
git commit -m "Import helpers: old skill keys, corrected statuses, grades, levels and names"
```

### Task 8: Past lessons kept for their charge

The import brings in each past lesson that is still unpaid, so that its charge keeps its real date. Such a lesson is history: no report is expected for it, and nothing reminds anyone about it.

**Files:**
- Modify:
  - `frontend/lib/server/migrations.ts` (migration `history-only`);
  - `frontend/lib/server/prep/lessons.ts` (`reportsWaiting` and `upcomingLessons`: a manual old payment may be dated in the future), `frontend/lib/server/reports/reminder.ts` (`reminderCandidates`), `frontend/lib/server/reports/file.ts`;
  - `frontend/lib/server/cron/remind-family.ts` (`familyReminderCandidates`);
  - any plan 6 query that lists lessons waiting for a report, found in Task 0 Step 3.
- Test: `tests/unit/backend/import/history-only.test.mjs`.

**Interfaces:**
- Migration `history-only`: `ALTER TABLE bookings ADD COLUMN history_only INTEGER NOT NULL DEFAULT 0 CHECK (history_only IN (0,1));`.
- Every query above adds `AND b.history_only = 0`, or its equivalent.
- `fileReport` on a `history_only` booking returns `{ kind: 'refused', code: 'not-found' }`.
- Lists of past lessons, such as the student page's שיעורים tab, still show these lessons.

- [ ] **Step 1: Write the failing tests.** Each test inserts a booking with `insertBooking`, then `UPDATE bookings SET history_only = 1`.
  - `a past lesson kept for its charge is never waiting for a report`: `reportsWaiting` does not list it, and lists a normal booking at the same time.
  - `the report reminder skips a past lesson kept for its charge`: for a lesson that ended 2 hours ago, `reminderCandidates` is empty.
  - `a report cannot be filed for a past lesson kept for its charge`: `fileReport` gives `not-found`.
  - `a lesson kept for its charge is not reminded to the family and gets no prep card`: it starts in 3 hours (a manual old payment can be dated ahead). `familyReminderCandidates` is empty, and `upcomingLessons` does not list it.
  - `its charge stays on the payments views`: plan 6's balance for the student includes the charge's amount.
- [ ] **Step 2: Run them to see them fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/import/history-only.test.mjs`.
  Expected: FAIL.
- [ ] **Step 3: Implement** the migration and the conditions.
- [ ] **Step 4: Run the suite and the type check.** Expected: PASS, exit 0.
- [ ] **Step 5: Commit**

```bash
git add -- frontend/lib/server tests/unit/backend/import/history-only.test.mjs
git commit -m "Bookings: past lessons kept only for their charge"
```

### Task 9: The import

**Files:**
- Create: `frontend/lib/server/import/import.ts`, `scripts/backend/import-old-db.mjs`.
- Create: `tests/unit/backend/import/old-db-fixture.mjs`. It is a builder, not a test file.
- Modify: `scripts/smoke-release-image.sh`, adding one check.
- Test: `tests/unit/backend/import/import.test.mjs`, `tests/unit/backend/import/import-cli.test.mjs`.

**Interfaces:**
- Consumes:
  - Task 7's helpers, and `masterTree` (`master.ts`);
  - `addTutor`, `createStudent`, `addStudentEmail`, `normalizeEmail` (`accounts.ts`), `recordTreeEvents` (`tree-store.ts`);
  - `insertBooking`, `markCalendar` (`booking/store.ts`), `setTutorCalendar` (`booking/tutor-calendar.ts`);
  - `inTransaction`, `openDatabase` (`db.ts`).
- Produces:

```ts
export type BlockingCode = 'tutor-no-email' | 'student-no-email' | 'student-no-grade' | 'student-name' | 'booking-minutes';
export type NoteCode = 'skill-unknown' | 'skill-hidden' | 'phone-missing' | 'mode-missing' | 'levels-guessed'
  | 'calendar-address' | 'second-email-dropped' | 'tutor-reassigned' | 'tutor-skipped';
export type StudentFix = { skip: true } | Partial<{ firstName: string; lastName: string; grade: number; levels: Level[]; email: string; tutorEmail: string }>;
export interface ImportFixes { tutors?: Record<string, { email: string }>; students?: Record<string, StudentFix> } // keys: old numeric ids as strings
export interface ImportReport {
  written: boolean;
  counts: { tutors: number; students: number; skippedStudents: number; secondEmails: number; treeEvents: number;
            futureBookings: number; pastChargedLessons: number; owedAgorot: number; claimedAgorot: number;
            paidFutureAgorot: number; skippedOwedAgorot: number };
  source: { owedAgorot: number };                  // Σ old payments with status 'owed'
  blocking: { code: BlockingCode; oldId: number }[]; // student or teacher id, or booking id for booking-minutes
  notes: Record<NoteCode, number>;
  idMap: { tutors: Record<string, number>; students: Record<string, number> };
}
export function importOldDatabase(old: DatabaseSync, target: DatabaseSync, master: MasterTree,
  opts: { fixes: ImportFixes; now: Date; dryRun: boolean }): ImportReport;
```

**What the old database holds.** These are the final shapes after its migrations, read from `git show e3b60b26:src/lib/server/migrations/` (Task 3 deleted them). Only the columns the import reads are listed:
- `teachers(id, name, email, active, role 'owner'|'tutor', calendar_id, busy_ics, teaching_hours, availability_source 'hours'|'calendar', meet_url)`:
  - `busy_ics` holds addresses, one per line. They are secret;
  - `teaching_hours` is JSON.
- `accounts(id, email, phone, is_self)`: `email` is the single login, contact and payer address.
- `google_identities(subject, scope_kind 'account'|'student', scope_id, email, provisional)`.
- `students_v2(id, name, account_id)`: `name` is one full-name field.
- `learner_intake(student_id, grade TEXT, bagrut_units)`.
- `enrollments(id, student_id, subject, level TEXT, teacher_id)`.
- `bookings_v2(id, student_id, start, "end", duration, status 'confirmed'|'cancelled', mode, teacher_id, calendar_event_id, event_calendar_id)`.
- `payments(id, student_id, booking_id, date YYYY-MM-DD, kind 'single'|'double'|'triple', amount_agorot, status 'owed'|'paid'|'void', claimed_at)`.
- `plans(id, student_id, template_id)`.
- `plan_nodes(id, plan_id, key, kind 'topic'|'branch'|'skill', visibility 'active'|'paused'|'hidden')`.
- `plan_events(id, plan_id, node_id, type, status, corrects, at)`. Only `type = 'status'` rows are read.

**Rules, in order, inside one `inTransaction`:**
1. **Refuse a live target.** If `tutors` or `students` has a row, throw `Error('target is not empty')` before reading anything. The CLI exits 1.
2. **Tutors.**
   - Import every **active** teacher that has an email: from the teacher row, or from `fixes.tutors[id].email`. Use `addTutor` with the email normalized, the name and the role.
   - Then call `setTutorCalendar` with:
     - `calendarId`;
     - `availabilitySource`;
     - `teachingHours`: the parsed JSON, or nothing when absent or invalid;
     - `busyIcs`: the lines, trimmed and non-empty;
     - `meetUrl`.
   - If a field is refused, leave it unset and count `calendar-address`.
   - An active teacher with no email is `tutor-no-email` (blocking) when a student or a future booking would need them. Otherwise it counts as `tutor-skipped`. Inactive teachers are not imported.
3. **Students**, by old id. Skip one whose fix is `{skip:true}`: count `skippedStudents`, and add its owed amounts to `skippedOwedAgorot`. Fields from the fix override everything below.
   - **Name:** `splitName(name)`, else `student-name`.
   - **Grade:** `parseOldGrade(learner_intake.grade, its plans' template ids)`, else `student-no-grade`.
   - **Levels:** `levelsFor(grade, bagrut_units, the maths enrollment's level)`. Count `levels-guessed` when guessed.
     - The maths enrollment is the one that has a plan; else the lowest-id enrollment.
   - **Payer email:** `normalizeEmail(accounts.email)`, else `student-no-email`.
   - **Second email:**
     - first choice: a non-provisional `google_identities` row with `scope_kind 'student'` for this student;
     - else one with `scope_kind 'account'` for the account;
     - in both cases its email must differ from the payer's.
     - Each further candidate counts as `second-email-dropped`.
   - **Tutor:** the first imported one of these:
     1. the maths enrollment's teacher;
     2. the teacher of the student's latest `confirmed` booking;
     3. else the lowest-id imported owner, counting `tutor-reassigned`.
   - **Phone:** `accounts.phone`. Set it on `students.phone`.
   - Create the student with `createStudent`, which also creates the tree. Add the second email with `addStudentEmail`.
4. **Trees.** For each imported student:
   - Read that student's `plan_events` (`type = 'status'`) and run `currentOldStatuses`.
   - For each resulting node:
     - Skip it when the node is not a `skill`.
     - Skip it when its `visibility` is `hidden`, counting `skill-hidden`.
     - Map its key with `masterKeyFor(plan.template_id, node.key)`. A key that is missing from the master counts as `skill-unknown`.
     - Skip it when `colorForOldStatus` is `null`.
   - The rest become one `recordTreeEvents` call per student, each event with:
     - `source: 'import'`, `actorTutorId: null`;
     - `ref: 'old-status:<old event id>'`;
     - `at: new Date(old at).toISOString()`.
5. **Future lessons.** Import each `bookings_v2` row that has status `confirmed`, `start > now`, and an imported student.
   - `minutes` is `duration`, which must be 45, 90 or 135. Otherwise `booking-minutes` (blocking, with the booking id).
   - The tutor is the booking's teacher if imported, else the student's tutor.
   - `mode` is the old mode, else `online` (counting `mode-missing`).
   - `phone` is `accounts.phone`, else `''` (counting `phone-missing`).
   - `contactEmail` is the payer email.
   - `topicKey`, `topicOther` are `null`; `note` is `''`.
   - Call `insertBooking`. Then, when `calendar_event_id` is set, call `markCalendar` with `{ calendarId: event_calendar_id ?? the tutor's calendar_id, eventId: calendar_event_id }`.
   - Then set the new charge from the old payment for that booking whose status is not `void`, if there is one:
     - `amount_agorot` stays the old amount;
     - status `paid` → `paid`, counted in `paidFutureAgorot`;
     - `owed` with `claimed_at` → `claimed`;
     - `owed` → `owed`.
     - With no old payment, it stays `owed` at the plan price.
6. **Past unpaid lessons.** Take every old payment with status `owed` whose student is imported and that step 5 did not attach to a future booking. Each one becomes a `history_only = 1` booking whose charge is that payment.
   - With an old booking: use its start, end and mode, and its teacher if imported, else the student's tutor.
   - Without one: start at 16:00 Israel time on `date`, and end after the kind's minutes.
   - Charge status: `claimed` when `claimed_at` is set, else `owed`. Use the old amount.
   - Count `pastChargedLessons`.
7. **Totals.**
   - `owedAgorot` and `claimedAgorot` are the sums over the new charges.
   - `source.owedAgorot` is the sum of every old `owed` payment.
   - **Invariant:** `source.owedAgorot === owedAgorot + claimedAgorot + skippedOwedAgorot`. If it fails, throw. Nothing is written.
8. **Finish.** If `blocking` is non-empty, or `dryRun` is set, roll the transaction back and return with `written: false`. Otherwise commit and return with `written: true`.
   - Holds, sessions, reports, lessons, homework, games and paid past lessons are not imported. Spec: "Past lesson history, old games and old homework are not imported".

**CLI:** `node scripts/backend/import-old-db.mjs --from <old.db> [--fixes <file>] [--dry-run]`.
- Opens `--from` with `new DatabaseSync(path, { readOnly: true })`, and the target with `database()`, at the Global Constraints path of plan 2.
- Reads fixes as JSON, if given.
- Prints `JSON.stringify(report, null, 2)` to stdout. The report holds only numbers and codes.
- Exits 0 when written, or on a clean dry run. Exits 2 when blocking problems exist. Exits 1 on an error; the error message must not echo source data.
- `--help` prints the usage line and exits 0.

**Fixture (`old-db-fixture.mjs`):**
- Exports `oldDatabase(spec)`. It builds an in-memory old database holding only the tables and columns listed above, with invented rows.
- Also exports `PII`: the list of every invented name, email and phone it used, for the privacy test.
- The default spec builds:
  - an owner `owner@example.com` and a tutor `tutor@example.com`;
  - two siblings on one account `parent@example.com`, one of them grade 7 with a `math-7` plan;
  - one grade 11 student with `bagrut_units 4` and a student-scoped Google identity;
  - one future booking paid;
  - one future booking owed and claimed;
  - one past booking owed;
  - one manual owed payment with no booking;
  - one void payment;
  - one cancelled future booking;
  - plan events including a correction.

- [ ] **Step 1: Write the failing tests** in `import.test.mjs`. Each test opens a fresh target with `openDatabase(':memory:')` and uses `masterTree()`.
  - `tutors arrive with their calendars and roles`:
    - two tutors;
    - the owner's role is `owner`;
    - `readTutorCalendar` gives the old `busyIcs` as an array of two addresses, and the old `meetUrl`.
  - `siblings share their payer email and each gets a tree`:
    - two students;
    - `studentsForEmail('parent@example.com')` has both;
    - both have a `student_trees` row.
  - `a high-school student keeps their level and their own email`:
    - `getStudent` gives `levels: [4]`;
    - the emails are `[parent payer, kid@example.com]`.
  - `the tree is seeded from the old statuses, corrections applied`:
    - the grade 7 student's skill whose current old status is `independent` is green;
    - an event with `source: 'import'` and `ref` `old-status:<id>` exists;
    - a `needs_review` skill is red.
  - `every owed agora arrives exactly once`. Over the new charges:
    - `owed + claimed` equals the fixture's sum of `owed` payments;
    - `report.source.owedAgorot` equals it too;
    - the void payment is nowhere.
  - `a future lesson already paid stays paid`:
    - its new charge is `paid`, at the old amount;
    - no other charge exists for that booking.
  - `a claimed charge stays claimed`.
  - `past unpaid lessons keep their date and wait for nothing`:
    - the manual payment, dated in December by the fixture, gives a lesson that starts at `<date>T14:00:00.000Z` (16:00 Israel winter time, UTC+2) and is `history_only = 1`;
    - `reportsWaiting` lists neither past lesson.
  - `a cancelled lesson is not imported`.
  - `a future lesson keeps its calendar event`: `calendar_event_id` is the old one.
  - `the import refuses a database that already has tutors or students`. After one import, a second `importOldDatabase` into the same target throws `/target is not empty/`, and the counts are unchanged.
  - `a problem that would lose someone blocks the whole run`:
    - with a student whose name is one word, the report has `blocking: [{code:'student-name', oldId}]` and `written: false`;
    - `SELECT COUNT(*) FROM students` is 0;
    - the same run with `fixes.students[oldId] = {firstName:'Dana', lastName:'Testname'}` writes.
  - `a skipped student's debt is reported, not lost`:
    - with `{skip:true}` on a student who owes 12,000 agorot, `skippedOwedAgorot` is 12000;
    - the invariant holds.
  - `a dry run writes nothing and reports the same counts`: `written: false`, `COUNT(*)` of `students` is 0, and `counts` deep-equals a real run's.
  - `an unknown old skill is counted, not fatal`: a node key `zz.nope` counts `notes['skill-unknown'] === 1`, and the run writes.
- [ ] **Step 2: Write the failing tests** in `import-cli.test.mjs`. Write the fixture to a temp file through `VACUUM INTO`. Run the CLI with `spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/import-old-db.mjs', …], { env: { ...process.env, MEABECLICK_DB_PATH: <tmp target> } })`.
  - `a dry run exits 0 and writes nothing`: the target has no `students` rows afterwards.
  - `a blocking problem exits 2`.
  - `the import never prints a name, email or phone`: after a real run, stdout and stderr contain no string from the fixture's `PII` list.
  - `the source is opened read-only`: the source file's SHA-256 is unchanged after the run.
- [ ] **Step 3: Run them to see them fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test 'tests/unit/backend/import/**/*.test.mjs'`.
  Expected: FAIL.
- [ ] **Step 4: Implement** `import.ts` and the CLI.
  - Convert the Israel 16:00 time with `Intl.DateTimeFormat` offsets, not a fixed `+02:00`: summer time is `+03:00`.
  - Add one check to `smoke-release-image.sh`: `docker exec … node scripts/backend/import-old-db.mjs --help` exits 0.
- [ ] **Step 5: Run the suite and the type check.** Expected: PASS, exit 0.
- [ ] **Step 6: Commit**

```bash
git add -- frontend/lib/server/import/import.ts scripts/backend/import-old-db.mjs scripts/smoke-release-image.sh tests/unit/backend/import
git commit -m "Import: people, trees, future lessons and open balances from the old database"
```

### Task 10: Smoke-test helper

**Files:**
- Create: `scripts/backend/smoke.mjs`.
- Modify: `frontend/lib/server/booking/store.ts`, adding `cancelBooking`, unless Task 0 found one.
- Test: `tests/unit/backend/smoke.test.mjs`.

**Interfaces:**
- Produces:
  - `export function cancelBooking(db: DatabaseSync, bookingId: number, now: Date): boolean;` in `store.ts`.
    - One transaction: the booking becomes `cancelled`, and its charge becomes `cancelled` if it is `owed` or `claimed`.
    - Returns `false` with nothing changed if the booking is not `booked`, or if it has a report.
    - The calendar event is not touched. The runbook deletes it by hand.
  - CLI `node scripts/backend/smoke.mjs seed --email <e> --tutor <tutorEmail> [--phone <p>]`:
    - creates the smoke student (`בדיקה` `מערכת`, grade 8, payer `<e>`, the given tutor);
    - creates a 45-minute online booking that starts one minute ago, with no calendar write and note `בדיקת מערכת`;
    - prints `student <id> booking <id>`.
  - CLI `node scripts/backend/smoke.mjs cancel-booking <id>`: prints `cancelled <id>`, or exits 1 with `not cancelled <id>`.
  - Neither prints the email.

- [ ] **Step 1: Write the failing tests:**
  - `cancelling frees the slot and cancels the charge`: after `cancelBooking`, `slotTaken` is false and the charge is `cancelled`.
  - `a reported or paid lesson is not cancelled`:
    - a booking with a `lesson_reports` row gives `false` and stays `booked`;
    - a `paid` charge stays `paid`.
  - `seed makes a student with a lesson that has started`: through `spawnSync` with a temp `MEABECLICK_DB_PATH`, the output matches `/^student \d+ booking \d+$/`, and the booking's `start` is before now.
- [ ] **Step 2: Run them to see them fail.**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/smoke.test.mjs`.
  Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the suite.** Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add -- scripts/backend/smoke.mjs frontend/lib/server/booking/store.ts tests/unit/backend/smoke.test.mjs
git commit -m "Smoke helper: a test lesson that has started, and cancelling a booking"
```

### Task 11: Rewrite `PRODUCT.md`

**Files:**
- Modify: `PRODUCT.md`.

Spec, "PRODUCT.md": "the vision and north stars stay; the "80% of lessons autogenerated" target, the lesson-autopilot pillar, the six-workflow MVP, the parent-dashboard rules, "Drive is the source of truth", Docs-based homework and Sheets-based review are replaced by this loop; the system summary and data model describe the new backend."

**Outline.** Keep the headings in this order:

| Section | What it says now |
|---|---|
| `<!-- impeccable:product-schema 1 -->`, Platform | Unchanged |
| Vision | Keep Phase A, the Phase B trigger, the ranked north stars and the decision authority. Targets: drop the "80% of lessons autogenerated" row; the others stay. Measurement: active students are students with a non-cancelled lesson that ended in the last 30 days (`bookings`); revenue is `paid` charges (`charges`); prep time comes from the monthly check-in. The "Gate" paragraph becomes: launch waited for the master tree sign-off (`bdf2cb3a`), and any later change to the master tree needs a new sign-off. Remove `scripts/vision-metrics.mjs`. |
| Pillars | "Lesson autopilot" becomes **The loop**: the spec's six steps, in its words. "Progress parents can see" becomes the tree on the one student page. Keep Word of mouth, Ninety minutes by default, Ready for a third tutor and Floor: reliability, with their mechanisms updated: nightly backup to Drive, the morning health check, durable jobs. |
| Non-goals | The spec's Non-goals, verbatim in substance. |
| Binding decisions | Keep every decision the spec does not contradict, with old paths changed (pricing lives in `frontend/lib/shared/plans.ts`). Replace the rest with the spec's decisions, each with its date: records in SQLite and files in Drive; one owner Google login, `drive.file`; the Drive layout and its rules; the root shared as **viewer** with every active tutor (owner ruling: they are the only tutors; revisit later); no Sheets, Docs or Slides and no sync timer; one account per student with up to two emails and a payer email, and no parent dashboard; sign-in by Google or emailed link, with links the site sends signing in for the browser session only; payments tracked per lesson with "שילמתי" and tutor confirmation, and no receipts until the owner registers as עוסק פטור; Codex generates games and homework only; the library is student-free and approved per version; the marketing system is shut down, to be rebuilt as a T3 Code automation. Remove the six-workflow MVP, the learning loops, the quiz, signed `/enter` links and the "Drive is the source of truth" decision. |
| Users, Positioning, Product Principles, Terminology, Brand Commitments, Accessibility & Inclusion | Keep them. Edit every line that names a removed feature. Terminology adds: tree, topic, skill, strand, color, library item, version, assignment, charge. |
| System in brief | The Next.js app in one container: server modules in `frontend/lib/server/`, SQLite at `DATA_DIR/meabeclick.db`, the Drive layout, durable jobs, the cron routes and their timers, Caddy. Data model: the tables by group (accounts, tree, booking and charges, Drive registry, reports, practice, jobs, reminders), with no columns. |
| Source of truth | `PRODUCT.md` for product; code for behavior; the spec and plans for history. |

- [ ] **Step 1: Read** the current `PRODUCT.md`, the spec's "Grilling decisions" and "Removed", and plan 6's pages, so that names match the code.
- [ ] **Step 2: Rewrite** `PRODUCT.md` to the outline. Follow `frontend/VOICE.md` for any Hebrew. No student, payment or account data.
- [ ] **Step 3: Check that nothing retired is left.**
  Run: `grep -nE "src/lib|autogenerated|Lesson autopilot|six agentic|native slides|central Drive index|/app/parent|/enter|vision-metrics|quiz" PRODUCT.md`.
  Expected: no output.
- [ ] **Step 4: Commit**

```bash
git add -- PRODUCT.md
git commit -m "PRODUCT.md: the lean tutoring loop"
```

### Task 12: The runbook and the server README

**Files:**
- Create: `docs/operations/2026-12-19-lean-loop-cutover-runbook.md`.
- Modify: `server/README.md`. Rewrite the sections on timers, backups, restore, environment and deploy to describe the new system, and link to the runbook. Delete sections about removed features: portal data, native lessons, Drive sync, the old backup login and vision metrics.
- Modify: the top of `docs/operations/reliability-monitoring.md` and `docs/operations/platform-acceptance-closure.md`. Add one line to each: `Retired at the lean-loop cutover (2026-12); see 2026-12-19-lean-loop-cutover-runbook.md.`

**The runbook.**
- It is written for the owner. Every command is copy-pasteable.
- It names environment variables and never shows their values.
- It refers to "the VPS" and "the app container", and never to an address.
- Every step is numbered and marked **OWNER**.
- It holds these steps, in this order:

**A. Before the merge (days ahead)**

| # | Step |
|---|---|
| A1 | **Gate:** the master tree sign-off holds (Task 0 Step 2). Launch waits for it. |
| A2 | **Google Cloud console, Drive client.** This is the `DRIVE_GOOGLE_*` client, or the `LEARNING_GOOGLE_*` client when `DRIVE_*` is unset. Add the authorized redirect URI `https://meabeclick.com/tutor/drive/callback`. Check that the consent screen lists the `drive.file` scope and that its publishing status is **In production**: a "Testing" app's refresh tokens expire after 7 days. |
| A3 | **Google Cloud console, sign-in client.** This is the `GOOGLE_LOGIN_*` client, or the `GOOGLE_WEB_*` client. Add `https://meabeclick.com/signin/google/callback` (plan 2). |
| A4 | **Environment on the VPS.** Print the names only: `cd ~/mea-beclick && grep -oE '^[A-Z_]+=' .env \| sort`. Check that each of these is present: `CRON_KEY`; `GMAIL_USER`, `GMAIL_APP_PASSWORD`; `GOOGLE_WEB_CLIENT_ID`/`_SECRET` or `GOOGLE_LOGIN_CLIENT_ID`/`_SECRET`; `DRIVE_GOOGLE_CLIENT_ID`/`_SECRET` or `LEARNING_GOOGLE_CLIENT_ID`/`_SECRET`; `DRIVE_TOKEN_KEY` (64 hex characters; if absent, add one from `openssl rand -hex 32`) or `LEARNING_GOOGLE_TOKEN_KEY`; the Calendar service account (`GOOGLE_SERVICE_ACCOUNT_KEY_FILE`, or `_KEY`/`_EMAIL`). Optional: `PRACTICE_MODEL`, `CALLMEBOT_PHONE`, `CALLMEBOT_API_KEY`, `BACKUP_DIR`. `SITE_URL` now comes from Compose. Never paste a value into a chat or a file in the repo. |
| A5 | **Codex in the app container.** Run `docker exec $(docker ps -q --filter label=com.docker.compose.project=mea-beclick --filter label=com.docker.compose.service=app) codex login status`. Expected: `Logged in`, on the business account the servers use. Plan 5's games and homework depend on it. If it is not logged in, follow `docker-compose.yml`'s one-time `codex login` comment first. |
| A6 | **No new-schema database exists yet.** On the VPS, `ls data/meabeclick.db*` must find nothing. If it finds a file, it is a test leftover built with the in-place-edited migrations 2 and 5: move it aside (`mv data/meabeclick.db data/meabeclick.db.unused-$(date +%F)`, and the same for `-wal`/`-shm`). On every dev machine, delete any new-schema database created before `5c85b168`. |
| A7 | **Push the branch and open the PR** (Task 13). CI runs on the PR. |
| A8 | **Install the transitional deploy check**, as root on the VPS: `git -C /home/meabeclick/mea-beclick fetch origin feat/lean-tutoring-loop && git -C /home/meabeclick/mea-beclick show origin/feat/lean-tutoring-loop:server/deploy-production.sh > /tmp/mbd && install -o root -g root -m 0755 /tmp/mbd /usr/local/sbin/meabeclick-production-deploy && rm /tmp/mbd`. It accepts the old and the new image, so installing it early is safe. |
| A9 | **Dry-run the import on a copy, on the VPS**, with the branch's scripts in a throwaway Node container. No data leaves the VPS. Run: `mkdir -p ~/cutover && git -C ~/mea-beclick worktree add ~/cutover/src origin/feat/lean-tutoring-loop && bash ~/mea-beclick/server/backup-db.sh && docker run --rm --user 1002:1002 -v ~/cutover/src:/work:ro -v ~/backups:/backups:ro -v ~/cutover:/out -e MEABECLICK_DB_PATH=/out/dry.db -w /work node:22-slim node scripts/backend/import-old-db.mjs --from /backups/results-$(date +%F).db --dry-run`. Use the digest pinned in the `Dockerfile` for `node:22-slim`. The old `backup-db.sh` still runs here, because the checkout is still on `main`. The output holds counts and old numeric ids only. |
| A10 | **Write the fixes file** for every blocking problem, using the tutor screens of the old site to look people up: `~/mea-beclick/data/import-fixes.json`, mode `0600`, shaped as `ImportFixes`. Re-run A9 with `--fixes` (mount it read-only) until it exits 0. Keep the printed `source.owedAgorot` for B9. Then clean up: `rm -f ~/cutover/dry.db* && git -C ~/mea-beclick worktree remove ~/cutover/src`. |
| A11 | **Nikol files every pending report on the old site** before the window. Old reports' statuses seed the trees, and the old report pages close at the cutover. |
| A12 | **Pick a quiet window** (about 2 hours) and **freeze merges** to `main` until it ends. |

**B. The window**

| # | Step |
|---|---|
| B1 | **Stop the old timers:** `systemctl --user disable --now meabeclick-remind.timer meabeclick-remind-family.timer meabeclick-report-prompt.timer meabeclick-central-drive-sync.timer meabeclick-ops-health.timer`. The backup timer stays on for B2. |
| B2 | **Pre-cutover backup:** `bash server/backup-db.sh` (old script) → `~/backups/results-<date>.db` and `files-<date>.tar.gz`. Record `sha256sum ~/backups/results-<date>.db`. This is the rollback point. |
| B3 | **Stop the marketing worker.** It is a separate Compose project, `content-machine`, in `/home/meabeclick/content-machine`, and site deploys do not touch it. Run `cd /home/meabeclick/content-machine && docker compose -p content-machine ps`. Then stop the worker and its render services: `docker compose -p content-machine stop worker renderer egress`. Use the service names that `ps` shows. Keep `state/` and `media/`. The `media` service and Caddy's `/content-media/*` route stay up until no scheduled Buffer post points at them (follow-up D2). On the owner's Mac, check for a leftover launchd preparation timer (`launchctl list \| grep -i -E "content\|meabeclick"`) and unload it if present. |
| B4 | **Merge the PR.** This is the release. Watch the `Deploy to VPS` run. The deploy job's checks: `/healthz` returns `{"ok":true}`, and `/book` renders. |
| B5 | **Freeze the old database.** The old app is gone, so nothing writes it any more. Run: `sqlite3 data/results.db ".backup 'data/results.final.db'"`. Give the copy the same owner as the original, so the app container can read it: `sudo chown --reference=data/results.db data/results.final.db`. Then `chmod a-w data/results.final.db data/results.db`. Both stay as a read-only archive (spec). |
| B6 | **Import, for real.** First a dry run inside the app container: `docker exec <app> node scripts/backend/import-old-db.mjs --from /app/data/results.final.db --fixes /app/data/import-fixes.json --dry-run`. Expect exit 0 and the same counts as A10, plus any lessons booked since. Then run it again without `--dry-run`. Expect `"written": true`. |
| B7 | **Install the new timers:** `cp server/meabeclick-{backup,report-prompt,remind-family,remind,ops-health}.{service,timer} ~/.config/systemd/user/ && rm -f ~/.config/systemd/user/meabeclick-central-drive-sync.* && systemctl --user daemon-reload && systemctl --user enable --now meabeclick-backup.timer meabeclick-report-prompt.timer meabeclick-remind-family.timer meabeclick-remind.timer meabeclick-ops-health.timer`. Only the new report-prompt unit now calls a report reminder, so tutors get one email, not two. Run `systemctl --user start meabeclick-backup.service && journalctl --user -u meabeclick-backup -n 5`. Expect a path and `local only`, because Drive is not connected yet. |
| B8 | **Connect Drive.** Sign in at `https://meabeclick.com/signin` → כניסת מורים, as the owner. Open `/tutor/drive`, connect the owner's **personal** Google account, and run the root setup. In Drive, check that `MeaBeclick/` holds `library/`, `students/`, `inbox/` and `backups/`, and that its Share dialog shows Nikol as **Viewer**. Ask Nikol to confirm that she sees `MeaBeclick` under "Shared with me". Then run `systemctl --user start meabeclick-backup.service` again. Expect `uploaded`, and the file in `MeaBeclick/backups/`. |
| B9 | **Check the imported data.** The tutor dashboard's student count equals `counts.students`. The payments tab's open total equals `source.owedAgorot − skippedOwedAgorot` (in ₪). One student the owner knows has the expected colors. Nikol signs in and sees her students. |
| B10 | **Smoke test the six loop steps** on a test student, using an inbox the owner reads (`<test-email>`). (1) **Booking:** at `/book` as a family with `<test-email>`, book a real slot with Nikol at least 7 days ahead, attaching a small PDF. The confirmation email arrives, the event appears in Nikol's lesson calendar, and the file is in Drive. Then `docker exec <app> node scripts/backend/smoke.mjs cancel-booking <id>`, and delete the calendar event by hand. (2) **Prep:** `docker exec <app> node scripts/backend/smoke.mjs seed --email <test-email> --tutor <owner email>` creates a lesson that has already started. The owner's dashboard shows its "Prepare in ChatGPT" card, and "copy prompt" works. (3) **Lesson:** nothing to do on the site. (4) **Report:** file it with a one-page PDF, two topics marked yellow and red, and a note. The PDF appears on the student page and in `MeaBeclick/students/…/lessons/`, the tree recolors, and "send on WhatsApp" opens `wa.me`. (5) **Practice:** within minutes, up to 3 games appear for the test student, and a homework draft appears in the review list. Sign in as the test family with an emailed link, play a game to a pass, and see its skill turn green. Approve the homework, answer one question with a photo, and submit. (6) **Marking:** mark the answer. The tree recolors, and the next prep prompt carries the change. If step 1, 2 or 4 fails and cannot be fixed in the window, roll back (C). |
| B11 | **Open.** Tell Nikol. Point the WhatsApp Business greeting and the Instagram bio at `https://meabeclick.com/book`; the old `/booking` redirects anyway. Lift the merge freeze. |
| B12 | **Supercheck:** deploy the updated monitors from the VPS's root Supercheck CLI context. Run `diff` first, then `deploy` (`docs/operations/reliability-monitoring.md` → Setup). |

**C. Rollback.** Use it only before families rely on the new site. After that, fix forward.

| # | Step |
|---|---|
| C1 | **List what the new site recorded since B4**, ids and times only: `sqlite3 -readonly data/meabeclick.db "SELECT id, start, created_at FROM bookings WHERE created_at > '<B4 time ISO>' AND history_only = 0"`. These lessons have to be re-entered by hand on the old site. |
| C2 | **Restore the old database:** `sqlite3 ~/backups/results-<B2 date>.db "PRAGMA integrity_check;"` must print `ok`, and `sha256sum` must match the value recorded in B2. Then `chmod u+w data/results.db && cp ~/backups/results-<B2 date>.db data/results.db && rm -f data/results.db-wal data/results.db-shm`. |
| C3 | **Start the old image with the old Compose file:** `PRE=<main sha before the merge> && git show $PRE:docker-compose.yml > /tmp/compose.rollback.yml && APP_TAG=$PRE docker compose -f /tmp/compose.rollback.yml --project-directory ~/mea-beclick up -d --no-build app`. The transitional deploy check (A8) accepts this image. |
| C4 | **Restore the old timers:** for each old unit, `git show $PRE:server/<unit> > ~/.config/systemd/user/<unit>`. Then `systemctl --user daemon-reload`, disable the new timers, and enable the old ones (B1's list plus the backup timer). |
| C5 | **Marketing worker:** `docker compose -p content-machine start worker renderer egress`, only if the owner wants it back. |
| C6 | **Revert on `main`.** Open a PR that reverts the merge commit (`git revert -m 1 <merge sha>`) and merge it. Otherwise the next merge redeploys the new site. Keep `data/meabeclick.db` aside as evidence. |

**D. Follow-ups (after a calm week)**

| # | Step |
|---|---|
| D1 | Drop the old-image branch from `server/deploy-production.sh`, and reinstall it (A8's command with `main`). |
| D2 | Once no scheduled Buffer post uses `/content-media/*`: stop the `media` service, and remove its route from `server/Caddyfile` (bump `com.meabeclick.config-revision`). |
| D3 | Archive old Drive content by hand: move `הוראה` into `Archive - before new site`. Nothing is deleted (spec, "Old Drive content"). The old `mea.beclick` backups expire by themselves. |
| D4 | Decide whether product analytics comes back: the new pages load no analytics client, and the app route that forwarded collection is gone. |
| D5 | After 30 days, `~/backups/results-*.db` older than B2 may follow the normal 14-day pruning. Keep `results.final.db` as the archive. |

- [ ] **Step 1: Write the runbook** exactly as above, filling in the commands. Keep the owner-step markers.
- [ ] **Step 2: Rewrite `server/README.md`'s** operations sections, and add the two "retired" lines.
- [ ] **Step 3: Privacy check.**
  Run: `grep -nE "[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|@gmail\.com|drive\.google\.com/drive/folders" docs/operations/2026-12-19-lean-loop-cutover-runbook.md server/README.md | grep -v '127\.0\.0\.1'`.
  Expected: no output. The loopback address the timers call is allowed.
- [ ] **Step 4: Commit**

```bash
git add -- docs/operations/2026-12-19-lean-loop-cutover-runbook.md server/README.md docs/operations/reliability-monitoring.md docs/operations/platform-acceptance-closure.md
git commit -m "Cutover runbook; server README for the new system"
```

### Task 13: Final checks, the pull request, and hand-off

**Files:** none new.

- [ ] **Step 1: Run the whole suite, the type check and the build.**
  Run the suite, then `npm run check`, then `npm --prefix frontend run build`.
  Expected: every test passes, the check exits 0 and the build exits 0.
- [ ] **Step 2: Run the guards.**
  - `git grep -nE "results\.db" -- frontend/lib frontend/app` must print nothing. Only `scripts/backend/import-old-db.mjs`, the import's tests and `server/` may name the old file.
  - `git grep -nE "backendFetch|api-runtime|src/lib" -- frontend scripts/backend Dockerfile docker-compose.yml .github` must print nothing.
  - `ls src` must fail.
- [ ] **Step 3: Whole-branch review.** Ask for one fresh review of `git diff origin/main...HEAD`, on the most capable model. Give the reviewer this plan, the spec and the Review Focus. Fix what it finds and re-run Step 1.
- [ ] **Step 4: OWNER-APPROVED STEP — push the branch.** Ask the owner. On a yes, run `git push -u origin feat/lean-tutoring-loop`.
- [ ] **Step 5: OWNER-APPROVED STEP — open the PR** to `main`, titled `Lean tutoring loop: cutover`. Its body:
  - links the spec, the roadmap and the runbook;
  - lists every ruling in this plan;
  - says in bold that **merging deploys to production and must follow the runbook's section B; do not merge outside the window**;
  - ends with the attribution line.

  Link the PR in T3 Code. Wait for CI on the PR: `verify-code` and `build` with the release smoke must pass.
- [ ] **Step 6: Stop.** Hand the owner the runbook. Sections A–D are the owner's. The executor does not merge.

---

## Owner-approved steps (summary)

All in the runbook unless marked:
- Task 13 Steps 4–5: push the branch and open the PR.
- A2–A3 Google Cloud console; A4–A6 and A8–A10 on the VPS (environment names, Codex login, leftover database, deploy check, dry-run import, fixes file); A11–A12 with Nikol (pending reports, window, merge freeze).
- B1–B12, the window: old timers, the pre-cutover backup, the marketing worker, **the merge (the release)**, freezing the old database, the import, the new timers, the Drive connection with Nikol's viewer access, the data checks, the smoke test, opening, Supercheck.
- C1–C6, rollback.
- D1–D5, follow-ups.
