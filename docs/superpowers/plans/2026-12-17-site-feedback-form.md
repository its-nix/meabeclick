# Site feedback form → GitHub issue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Hebrew `/feedback` page whose submissions are stored in the database and filed as GitHub issues (label `site-feedback`) in this public repo, with no names, emails or phone numbers reaching GitHub.

**Architecture:** A pure module builds and redacts the issue. A store module saves each message to SQLite first, then a small GitHub client files the issue; unsent rows are retried on later submissions. A thin `POST /api/feedback` route adds a honeypot and a feedback-specific rate limit. The page posts JSON to the route.

**Tech Stack:** SvelteKit (`+server.ts`, Svelte 5 runes), `node:sqlite` via `$server/db.ts`, `node --test` for tests, global `fetch` (injected in tests).

**Spec:** `docs/superpowers/specs/2026-12-17-site-feedback-form-design.md`

## Global Constraints

- Repo is public: no name/email/phone field, no IP, cookie id or session data in the issue or in the `site_feedback` table.
- Message max 2000 characters; page field optional, must pass `sanitizePath` from `$server/marketing.ts` or be dropped.
- Issue label is exactly `site-feedback`. Title max 80 characters (first line of the redacted message).
- Env vars: `GITHUB_FEEDBACK_TOKEN` (fine-grained token, "Issues: write" on the one repo; never committed), `GITHUB_FEEDBACK_REPO` (default `its-nix/meabeclick`). Neither is added to `REQUIRED_VARS` in `boot-checks.ts`; an unset token means "store only".
- Visitor sees "תודה!" on success **and** on GitHub failure.
- Hebrew UI, RTL, follow the existing page and footer styling.
- Test files are `tests/unit/*.test.mjs`; DB tests set `process.env.DB_PATH` to a temp file before importing (see `tests/unit/marketing-store.test.mjs`).

## Review Focus

- Message containing `@someone` or `#123`: must not ping a GitHub user or link an issue (body is code-fenced; `@` and `#` removed from title).
- Message containing backticks or a ``` fence: must not break out of the code fence.
- Phone numbers written with spaces, dashes or `+972`; emails in Hebrew sentences: all redacted in title and body.
- Whitespace-only, empty or non-string message: rejected with 400, nothing stored.
- GitHub returns 4xx/5xx, throws, or token is unset: row stays stored with `sent_at` NULL, visitor still gets success, and the row is retried on a later submission (max 5 attempts).

---

### Task 1: Pure issue building, validation and redaction

**Files:**
- Create: `src/lib/server/site-feedback.ts`
- Test: `tests/unit/site-feedback.test.mjs`

**Interfaces:**
- Produces:
  - `export const MESSAGE_MAX = 2000`
  - `export const REDACTED = '[הוסר]'`
  - `export function redactPii(text: string): string`
  - `export function validateFeedback(raw: unknown): { ok: true; message: string; page: string | null } | { ok: false }` — `raw` is the parsed JSON body; trims `message`, requires a non-empty string ≤ `MESSAGE_MAX`, `page` via `sanitizePath` (null when absent/invalid). A non-empty `raw.hp_field` (honeypot) is **not** handled here.
  - `export function buildIssue(message: string, page: string | null): { title: string; body: string; labels: string[] }`

- [ ] **Step 1: Write failing tests** in `tests/unit/site-feedback.test.mjs`:
  - `redactPii('התקשרו 052-123 4567 או 0521234567')` and `'+972 52 123 4567'` contain no digit run of 7+ and include `REDACTED`; `'a.b@gmail.com'` becomes `REDACTED`; `'כיתה ח׳ ו-3 תרגילים'` is unchanged.
  - `validateFeedback({message: '  '})`, `{message: 5}`, `null`, a 2001-char message → `{ok:false}`; `{message:' היי ', page:'/booking?x=1'}` → `{ok:true, message:'היי', page:'/booking'}`.
  - `buildIssue('שלום @octocat #12\nשורה שנייה', '/booking')`: `labels` deep-equals `['site-feedback']`; `title` equals `'שלום octocat 12'` (no `@`, no `#`) and is ≤ 80 chars; `body` contains the message inside a code fence and contains `/booking`.
  - `buildIssue('x ``` y ````` z', null).body`: the opening fence is longer than the longest backtick run in the message.
  - `buildIssue('052-123-4567 hello', null)`: neither title nor body contains `052`.

- [ ] **Step 2: Run** `node --test tests/unit/site-feedback.test.mjs` — expect FAIL (module missing).

- [ ] **Step 3: Implement** the three functions above in `src/lib/server/site-feedback.ts`. `redactPii`: replace emails, then any run of 7+ digits allowing spaces, dashes, dots, parentheses and a leading `+` between digits, with `REDACTED`. `buildIssue`: redact first; title = first non-empty line, `@` and `#` removed, cut to 80 chars; body = optional `עמוד: <page>` line, then the redacted message in a code fence of length `max(3, longestBacktickRun + 1)`.

- [ ] **Step 4: Run** the same command — expect PASS.

- [ ] **Step 5: Commit** (on a new branch `site-feedback-form`, not `main`):

```bash
git add src/lib/server/site-feedback.ts tests/unit/site-feedback.test.mjs
git commit -m "Add site feedback validation, redaction and issue builder"
```

### Task 2: Storage, GitHub client and submit flow

**Files:**
- Create: `src/lib/server/migrations/042_site_feedback.ts`
- Modify: `src/lib/server/migrations/index.ts` (import `sql042`, register `{ version: 42, name: '042_site_feedback', sql: sql042 }`)
- Create: `src/lib/server/site-feedback-store.ts`
- Test: `tests/unit/site-feedback-store.test.mjs`

**Interfaces:**
- Consumes: `buildIssue`, `MESSAGE_MAX` from Task 1; `handle()` from `$server/db.ts`.
- Produces:
  - Table `site_feedback(id INTEGER PRIMARY KEY, message TEXT NOT NULL, page TEXT, created_at TEXT NOT NULL, sent_at TEXT, issue_url TEXT, attempts INTEGER NOT NULL DEFAULT 0)` — no other columns (the migration's comment must state: never an IP, name or contact detail).
  - `export type GithubConfig = { token?: string; repo: string; fetchImpl?: typeof fetch }`
  - `export function githubConfigFromEnv(): GithubConfig` — reads `GITHUB_FEEDBACK_TOKEN`, `GITHUB_FEEDBACK_REPO` (default `its-nix/meabeclick`).
  - `export async function submitFeedback(input: { message: string; page: string | null }, cfg: GithubConfig, now?: Date): Promise<{ id: number; sent: boolean; retried: Promise<void> }>` — inserts the row first, then tries to file it, then starts (without awaiting) a retry pass over up to 3 other unsent rows with `attempts < 5`. The visitor waits for the new row only; `retried` settles when the background pass ends (the route ignores it, tests await it) and never rejects. Never throws on GitHub failure.

- [ ] **Step 1: Write failing tests** in `tests/unit/site-feedback-store.test.mjs` with a fake `fetchImpl` recording calls:
  - Success: fake returns `201 {html_url:'https://github.com/its-nix/meabeclick/issues/9'}` → `{sent:true}`; row has `sent_at` and `issue_url`; the request is `POST https://api.github.com/repos/its-nix/meabeclick/issues` with `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, and a JSON body whose `title`, `body`, `labels` equal `buildIssue(...)`.
  - Fake returns 500 → `{sent:false}`, row stored, `attempts = 1`, `sent_at` NULL, no throw.
  - Fake throws → same as 500.
  - No token → fake never called, row stored, `{sent:false}`.
  - Retry: a stored unsent row is filed on the next successful submission; a row with `attempts = 5` is not retried.
  - Every column name of `site_feedback` fails `/name|phone|email|ip|session|cookie/i` (same guard style as `marketing-store.test.mjs`).

- [ ] **Step 2: Run** `node --test tests/unit/site-feedback-store.test.mjs` — expect FAIL.

- [ ] **Step 3: Implement** migration, registration, and `site-feedback-store.ts`. Use a 10-second `AbortSignal.timeout` on the fetch. Log failures with `console.error('site feedback', status)` only — never the message text or the token.

- [ ] **Step 4: Run** the new test plus `node --test tests/unit/boot-checks.test.mjs` (migration registry sanity) — expect PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/server/migrations/042_site_feedback.ts src/lib/server/migrations/index.ts src/lib/server/site-feedback-store.ts tests/unit/site-feedback-store.test.mjs
git commit -m "Store site feedback and file it as a GitHub issue"
```

### Task 3: Rate limit and `POST /api/feedback`

**Files:**
- Create: `src/lib/server/feedback-rate-limit.ts`
- Create: `src/routes/api/feedback/+server.ts`
- Test: `tests/unit/feedback-rate-limit.test.mjs`

**Interfaces:**
- Consumes: `sweepStaleRateLimitEntries` from `events-rate-limit.ts`; `singleton` from `$server/singleton.ts`; `readJson` from `$server/http.ts`; `validateFeedback` (Task 1); `submitFeedback`, `githubConfigFromEnv` (Task 2).
- Produces:
  - `export const FEEDBACK_IP_MAX = 5`, `FEEDBACK_IP_WINDOW_MS = 60 * 60 * 1000`, `FEEDBACK_GLOBAL_MAX = 100`
  - `export function withinFeedbackRateLimit(ip: string, now?: number): boolean` — per-IP, then global; the global hit is recorded only if the IP check passes. Own singleton keys (`'feedback-rate'`, `'feedback-rate-global'`), separate from the events limiter.
  - `POST /api/feedback`, JSON body `{ message, page?, hp_field? }`. Responses: `200 {ok:true}` for a stored message **and** for a non-empty `hp_field` honeypot (nothing stored); `400 {error:'bad message'}` for invalid; `429 {error:'too many'}` when rate limited. Authenticated tutor sessions are not special-cased.

- [ ] **Step 1: Write failing tests** `tests/unit/feedback-rate-limit.test.mjs`: the 6th call within the window for one IP is refused; a call after `FEEDBACK_IP_WINDOW_MS` is allowed again; two IPs are counted separately; after `FEEDBACK_GLOBAL_MAX` accepted calls across many IPs the next IP is refused; a refused per-IP call does not consume global budget.

- [ ] **Step 2: Run** `node --test tests/unit/feedback-rate-limit.test.mjs` — expect FAIL.

- [ ] **Step 3: Implement** the limiter, mirroring the shape of `events-rate-limit.ts`. Implement the route: order is rate limit → `readJson` → honeypot → `validateFeedback` → `submitFeedback`; wrap in try/catch so an unexpected exception returns `500 {error:'server'}` after logging without the message text. Get the IP from `getClientAddress()`. The route holds no logic beyond this ordering, since `+server.ts` files cannot be imported by `node --test` (the `$server` alias).

- [ ] **Step 4: Run** the test — expect PASS. Then run `npm run check` — expect no new errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/server/feedback-rate-limit.ts src/routes/api/feedback/+server.ts tests/unit/feedback-rate-limit.test.mjs
git commit -m "Add feedback endpoint with honeypot and rate limits"
```

### Task 4: The page, footer link, privacy text and ops notes

**Files:**
- Create: `src/routes/feedback/+page.svelte`
- Modify: `src/lib/components/Footer.svelte` (add `<a href="/feedback">משוב</a>` in the existing nav; rename its `aria-label` to cover more than legal documents, e.g. `"קישורים"`)
- Modify: `src/routes/privacy/+page.svelte` (third-party list: feedback is filed as a **public** GitHub issue after automatic removal of phone numbers and emails; update the "updated" date to `17 בדצמבר 2026`; extend its header comment's list of mirrored files)
- Modify: `server/README.md` (document the two env vars next to `GMAIL_USER`, and the one-time `gh label create site-feedback` step)
- Test: `tests/unit/site-feedback-page.test.mjs`

**Interfaces:**
- Consumes: `POST /api/feedback` contract from Task 3.

- [ ] **Step 1: Write failing test** `tests/unit/site-feedback-page.test.mjs` (reads source files as text, like `access-copy.test.mjs`): the feedback page has a `<textarea` with `maxlength="2000"`, a hidden honeypot input named `hp_field` with `tabindex="-1"` and `autocomplete="off"`, text warning against names and phone numbers (contains `מספרי טלפון`), and no `type="email"` or `type="tel"` input; `Footer.svelte` links to `/feedback`; the privacy page mentions `GitHub`.

- [ ] **Step 2: Run** `node --test tests/unit/site-feedback-page.test.mjs` — expect FAIL.

- [ ] **Step 3: Implement** the page: title "משוב", short intro, the warning, message textarea with live character count, optional page field prefilled from `?from=` when it starts with `/`, honeypot, submit button disabled while sending. On `200` show "תודה! קיבלנו את ההודעה."; on `429` show "נסו שוב מאוחר יותר"; on other errors show a retry message and keep the text. Use the project's existing page layout, tokens and RTL conventions (check `src/routes/terms/+page.svelte` and `LegalPage.svelte`); keep the footer on the page.

- [ ] **Step 4: Verify.** Run the new test (expect PASS), then the full suite `npm test` (expect no new failures), then `npm run check`. Start `npm run dev`, open `/feedback`, and submit one message with `GITHUB_FEEDBACK_TOKEN` unset: expect "תודה!" and a row in `site_feedback` with `sent_at` NULL. Check at phone width that nothing scrolls sideways.

- [ ] **Step 5: Commit**

```bash
git add src/routes/feedback/+page.svelte src/lib/components/Footer.svelte src/routes/privacy/+page.svelte server/README.md tests/unit/site-feedback-page.test.mjs
git commit -m "Add the public feedback page and disclose it in the privacy policy"
```

### Amendment after the whole-branch review

Production pages are served by the Next app in `frontend/`, so the page, the footer link and the privacy copy live there: `frontend/app/feedback/` (page + client form), `frontend/app/_public/chrome.tsx` (footer link), `frontend/app/privacy/page.tsx`. The Svelte privacy page keeps the same text (both copies stay in step); the Svelte feedback page and footer link were removed as retired UI. The honeypot field is named `hp_field`, not `website`, which browsers autofill.

### Rollout (owner actions, after merge)

Every merge to `main` deploys to production, so merging needs the owner's release OK. Before the feature files issues, the owner runs `gh label create site-feedback --repo its-nix/meabeclick`, reviews the unsent `site_feedback` rows (see `server/README.md`), creates a fine-grained GitHub token ("Issues: write" on `its-nix/meabeclick` only), adds `GITHUB_FEEDBACK_TOKEN` to the server `.env`, and restarts. Until then submissions are stored but not filed.
