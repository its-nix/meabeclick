# Lean loop plan 3a: Drive — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner connects his personal Google Drive once. The app then creates the `MeaBeclick/` folders, stores files in them with a database row and a SHA-256 fingerprint for each, refuses to serve a file that changed in Drive, and backs the new database up to `MeaBeclick/backups/` every night.

**Architecture:**
- Everything lives under `frontend/lib/server/drive/`. The Drive REST API is called with raw `fetch` through one small client, as the old `central-drive/api.ts` does. No Google library.
- The refresh token is sealed with AES-256-GCM (Advanced Encryption Standard, authenticated mode) into a one-row table, as the old learning connection sealed it into a file.
- Folders and files are found only through database rows, never by searching names. The `drive.file` scope cannot see folders the owner made by hand.
- The HTTP layer follows plan 2: handlers on web `Request`/`Response`, and thin `route.ts` files.

**Tech Stack:** Node ≥ 22.18 type stripping, `node:sqlite`, `node:crypto`, `node:test`, Next.js 16 route handlers. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-19-lean-tutoring-loop-design.md`, section "Drive" (Layout, Rules, "What the database records about Drive", Integrity). Roadmap row 3. Plan 2's code: `frontend/lib/server/{db,migrations,accounts}.ts`, `frontend/lib/server/auth/*`.

## Global Constraints

**Carried from plan 2**
- Type stripping rules: no `enum`, `namespace` or constructor parameter properties; relative imports end in `.ts`; no `@/` alias under `frontend/lib/server/**`.
- Do not touch `src/**` or `templates/**`. Do not touch the old app's files under `frontend/app/**`. New folders only: `frontend/app/tutor/drive`. Plan 2's `frontend/app/tutor/page.tsx` may gain one link.
- Tests use `@example.com` addresses and invented names. No network in tests: every Google call goes through an injected `fetch`.
- Hebrew copy follows `frontend/VOICE.md`. The copy in this plan is exact.
- Branch `feat/lean-tutoring-loop`. Commit by path. Do not push or merge.

**Drive (spec)**
- One login: the owner's personal Google account, scope exactly `https://www.googleapis.com/auth/drive.file`.
- All names are in English. The layout and names are the spec's:
  - `MeaBeclick/` holds `library/{homework,games}`, `students/`, `inbox/booking-files/` and `backups/`;
  - a student folder is `<first> <last> (s<id>)` and holds `lessons/` and `homework-answers/`;
  - a lesson folder is `<YYYY-MM-DD> b<booking id>` and holds `family-files/`.
- "Nothing is ever shared with families … The app shares the root folder with each tutor's Google account as **viewer** … No file is ever link-shared."
- "No Google Sheets, Docs or Slides are created."
- Every file the app writes has a row with these fields: Drive file ID, path in the layout, kind, MIME type, size, SHA-256 fingerprint, owning student (empty for library files) and created time. The kinds are `lesson-notes`, `family-file`, `answer-file`, `homework-version`, `solutions-version`, `game-version`, `figure` and `backup`. "The app reads files only through these rows."
- "Before showing any version file, the app checks its fingerprint against the database. A mismatch (someone edited or deleted it in Drive) means the file is not shown, and the tutor gets a notice."
- Backups: "only the database copy, to `backups/`, keeping 14 days. A failed upload still never fails the local backup."

**Settings (builder's calls)**

| Setting | Env names |
|---|---|
| OAuth client | `DRIVE_GOOGLE_CLIENT_ID` and `DRIVE_GOOGLE_CLIENT_SECRET`, else `LEARNING_GOOGLE_CLIENT_ID` and `LEARNING_GOOGLE_CLIENT_SECRET` (production's Drive-enabled client today) |
| Token key | `DRIVE_TOKEN_KEY`, else `LEARNING_GOOGLE_TOKEN_KEY`. It must be 64 hex characters |
| Redirect URI | `${SITE_URL}/tutor/drive/callback`. This is a new URI: Lior adds it to that client before the cutover, and plan 7's runbook lists the step |

- Only a tutor with role `owner` connects Drive.

## Review Focus

1. **The owner revokes access or changes his password.** Google answers `invalid_grant`. The connection must be marked broken and the page must ask for a reconnect. There must be no crash and no endless retry.
   → Task 3 test `a revoked refresh token marks the connection broken`.
2. **Two requests need the same new folder at once**, for example two bookings for one new student. Drive search lags behind creates, so a naive "find or create" makes twins.
   → Task 4 test `two calls for the same folder create it once`.
3. **Someone edits or deletes a stored file in Drive.** It must not be served. An issue is recorded once, however often the file is read.
   → Task 5 tests `a changed file is refused and reported once` and `a deleted file is refused and reported`.
4. **The owner reconnects with a different Google account**, or Google returns no refresh token or no Drive scope. The app's folders belong to the first account and are invisible to any other, so it must refuse rather than silently create a second `MeaBeclick/`.
   → Task 2 tests `a callback without the Drive scope or a refresh token saves nothing` and `reconnecting with another Google account is refused once folders exist`.
5. **The nightly upload fails, or retention misfires.** The local copy must still exist and the script must exit 0. Retention must never remove the newest backup or any Drive file that has no backup row.
   → Task 6 tests `a failed upload keeps the local backup and reports it` and `Drive retention keeps the newest backup and touches only backup rows`.

---

### Task 1: Drive schema and the sealed connection

**Files:**
- Modify: `frontend/lib/server/migrations.ts` (migration 5)
- Create: `frontend/lib/server/drive/connection.ts`
- Test: `tests/unit/backend/drive-connection.test.mjs`

**Interfaces:**
- Consumes: `openDatabase` (plan 2).
- Produces:

```ts
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export interface DriveConfig { clientId: string; clientSecret: string; redirectUri: string; tokenKey: Buffer }
export function driveConfig(env?: Record<string, string | undefined>): DriveConfig | null; // null without a client pair, a valid key and SITE_URL
export function seal(plain: string, key: Buffer, aad: string): string;   // "v1.<iv>.<tag>.<data>", base64url parts, 12-byte random IV
export function unseal(sealed: string, key: Buffer, aad: string): string; // throws on a wrong key, a wrong aad or tampering
export interface DriveConnection { googleEmail: string; refreshToken: string; status: 'ok' | 'broken'; reason: string | null; connectedBy: number; connectedAt: string }
export function saveConnection(db: DatabaseSync, config: DriveConfig, c: { googleEmail: string; refreshToken: string; tutorId: number }, now: Date): void; // replaces the one row, status ok
export function readConnection(db: DatabaseSync, config: DriveConfig): DriveConnection | null;
export function markConnection(db: DatabaseSync, status: 'ok' | 'broken', reason: string | null, now: Date): void;
export type DriveState = 'unavailable' | 'not-connected' | 'ok' | 'broken';
export function connectionStatus(db: DatabaseSync, config: DriveConfig | null): { state: DriveState; googleEmail: string | null; rootReady: boolean };
```

- The AAD (additional authenticated data) is `meabeclick.drive.v1:${clientId}`. It binds the token to the client only, not to folder IDs, so changing anything else never orphans it.
- `rootReady` is true when `drive_folders` has the `root` row.
- Migration 5 `drive` creates every Drive table:

```sql
CREATE TABLE drive_connection (id INTEGER PRIMARY KEY CHECK (id = 1), google_email TEXT NOT NULL, sealed_token TEXT NOT NULL,
  connected_by INTEGER NOT NULL REFERENCES tutors(id), connected_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','broken')), status_reason TEXT, checked_at TEXT NOT NULL);
CREATE TABLE drive_flows (state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, verifier TEXT NOT NULL,
  tutor_id INTEGER NOT NULL REFERENCES tutors(id), expires_at TEXT NOT NULL, claimed_at TEXT);
CREATE TABLE drive_folders (key TEXT PRIMARY KEY, drive_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE drive_files (id INTEGER PRIMARY KEY, drive_id TEXT NOT NULL UNIQUE, folder_key TEXT NOT NULL REFERENCES drive_folders(key),
  name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('lesson-notes','family-file','answer-file','homework-version',
  'solutions-version','game-version','figure','backup')), mime_type TEXT NOT NULL, size INTEGER NOT NULL CHECK (size >= 0),
  sha256 TEXT NOT NULL, student_id INTEGER REFERENCES students(id), created_at TEXT NOT NULL, trashed_at TEXT);
CREATE TABLE drive_issues (id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL REFERENCES drive_files(id),
  problem TEXT NOT NULL CHECK (problem IN ('missing','changed')), found_at TEXT NOT NULL, resolved_at TEXT);
CREATE UNIQUE INDEX drive_issues_open ON drive_issues(file_id) WHERE resolved_at IS NULL;
CREATE TABLE drive_shares (email TEXT PRIMARY KEY, permission_id TEXT NOT NULL, shared_at TEXT NOT NULL);
```

- [ ] **Step 1: Write the failing tests:**
  - `a sealed token opens only with its key and client`:
    - `unseal(seal('rt', k, 'a'), k, 'a')` is `'rt'`;
    - it throws with another key, with aad `'b'`, and with one character of the data part changed;
    - two seals of the same text differ.
  - `the connection is stored sealed and read back`:
    - after `saveConnection`, `SELECT sealed_token FROM drive_connection` does not contain `'rt-secret'`;
    - `readConnection(...).refreshToken` is `'rt-secret'`;
    - `status` is `'ok'`.
  - `a broken connection keeps its reason`: after `markConnection(db,'broken','invalid_grant',now)`, `readConnection` gives `status:'broken'` and `reason:'invalid_grant'`.
  - `Drive is unavailable without a client, a valid key and SITE_URL`. Each of these gives null from `driveConfig`:
    - `{}`;
    - a key of 63 hex characters;
    - no `SITE_URL`.

    A full `LEARNING_GOOGLE_*` env gives `redirectUri` `'https://site.example/tutor/drive/callback'`. `DRIVE_GOOGLE_CLIENT_ID` wins over `LEARNING_GOOGLE_CLIENT_ID`.
  - `the status names each state`:
    - `connectionStatus(db, null).state` is `'unavailable'`;
    - with config and no row, it is `'not-connected'`;
    - after a save it is `'ok'`, with `rootReady:false`;
    - after inserting a `root` folder row, `rootReady` is true.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/drive-connection.test.mjs`
  Expected: FAIL. `connection.ts` does not exist.
- [ ] **Step 3: Implement** migration 5 and `connection.ts`. Plan 2's `db.test.mjs` asserts the registry's versions, so it picks up version 5 by itself.
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit**
  `git commit -m "Drive: schema and the sealed owner connection" -- frontend/lib/server/migrations.ts frontend/lib/server/drive/connection.ts tests/unit/backend/drive-connection.test.mjs`. Run `git add` on the same paths first.

### Task 2: Connecting Drive (OAuth)

**Files:**
- Create: `frontend/lib/server/drive/oauth.ts`
- Test: `tests/unit/backend/drive-oauth.test.mjs`

**Interfaces:**
- Consumes: Task 1. `newToken`, `hashToken`, `TOKEN_PATTERN` (plan 2, `auth/tokens.ts`).
- Produces:

```ts
export type DriveConnectErrorCode = 'google' | 'scope' | 'account';
export class DriveConnectError extends Error { code: DriveConnectErrorCode }
export function startDriveFlow(db: DatabaseSync, config: DriveConfig, tutorId: number, now: Date): { url: string; browserSecret: string };
export function claimDriveFlow(db: DatabaseSync, state: string, browserSecret: string, tutorId: number, now: Date): { verifier: string } | null;
export function finishDriveConnection(
  deps: { db: DatabaseSync; config: DriveConfig; fetchImpl?: typeof fetch },
  args: { code: string; verifier: string; tutorId: number }, now: Date,
): Promise<{ googleEmail: string }>;
```

**Behavior:**
- **`startDriveFlow`:**
  - Deletes expired flows first. A flow lasts 10 minutes. It stores hashes of the state and of the browser secret.
  - URL `https://accounts.google.com/o/oauth2/v2/auth` with `client_id`, `redirect_uri`, `response_type=code`, `scope=<DRIVE_SCOPE>`, `access_type=offline`, `prompt=consent`, `include_granted_scopes=false`, `state`, `code_challenge`, `code_challenge_method=S256`.
  - `prompt=consent` makes Google return a refresh token every time.
- **`claimDriveFlow`** succeeds once, for the same browser and the same tutor, before expiry.
- **`finishDriveConnection`:**
  1. POSTs to `https://oauth2.googleapis.com/token` with a 15-second timeout. A non-2xx answer, a network failure or no `access_token` throws `google`.
  2. No `refresh_token`, or a `scope` string without `DRIVE_SCOPE`, throws `scope`.
  3. GET `https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)` with the access token. A failure or no email throws `google`.
  4. If a connection exists for another email (after lowercasing) and `drive_folders` has any row, it throws `account`.
  5. Otherwise it calls `saveConnection`.

- [ ] **Step 1: Write the failing tests.** Use a fake `fetchImpl` that answers by URL.
  - `a flow is claimed once, by the browser and owner that started it`:
    - a wrong secret gives null;
    - another tutor id gives null;
    - the right pair gives `{verifier}` (43 characters);
    - a second claim gives null;
    - a claim at `now + 10min + 1ms` gives null.
  - `the consent URL asks for Drive files offline with PKCE`. Check:
    - `scope`;
    - `access_type`;
    - `prompt`;
    - `code_challenge_method=S256`;
    - `code_challenge` equals the base64url SHA-256 of the claimed verifier.
  - `a good callback saves the connection`:
    - the token answer is `{access_token:'at', refresh_token:'rt', scope:'… drive.file'}` and the about answer is `{user:{emailAddress:'Owner@Example.com'}}`;
    - `readConnection` gives `googleEmail:'owner@example.com'` and `refreshToken:'rt'`;
    - the token POST body carries `code_verifier` and `grant_type=authorization_code`.
  - `a callback without the Drive scope or a refresh token saves nothing`. Both cases throw `code:'scope'`, and `drive_connection` has no row.
  - `reconnecting with another Google account is refused once folders exist`:
    1. Save `owner@example.com`.
    2. Insert a `root` folder row.
    3. Finish with `other@example.com`: it throws `code:'account'` and the stored email is unchanged.
    4. With no folder rows, the same reconnect succeeds.
  - `a failed token exchange is a google error`: a 400 answer throws `code:'google'`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/drive-oauth.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `oauth.ts`.**
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/drive/oauth.ts tests/unit/backend/drive-oauth.test.mjs` with the message "Drive: owner OAuth connection".

### Task 3: Drive API client

**Files:**
- Create: `frontend/lib/server/drive/api.ts`
- Test: `tests/unit/backend/drive-api.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
export type DriveErrorCode = 'authorization' | 'quota' | 'permissions' | 'not-found' | 'api-setup' | 'network' | 'unexpected';
export class DriveError extends Error { code: DriveErrorCode; status: number | null }
export const MULTIPART_LIMIT = 5 * 1024 * 1024;
export interface DriveApi {
  createFolder(name: string, parentId: string | null, appProperties: Record<string, string>): Promise<{ id: string }>;
  upload(f: { name: string; parentId: string; mimeType: string; bytes: Uint8Array; appProperties: Record<string, string> }): Promise<{ id: string; size: number }>;
  download(id: string): Promise<Uint8Array>;
  move(id: string, fromParentId: string, toParentId: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  trash(id: string): Promise<void>;                  // a 404 counts as done
  shareAsViewer(id: string, email: string): Promise<{ permissionId: string }>;
}
export function createDriveApi(opts: { accessToken: () => Promise<string>; fetchImpl?: typeof fetch }): DriveApi;
export function ownerAccessToken(deps: { db: DatabaseSync; config: DriveConfig; fetchImpl?: typeof fetch; now: () => Date }): () => Promise<string>;
export function connectedDriveApi(deps: { db: DatabaseSync; config: DriveConfig | null; fetchImpl?: typeof fetch; now: () => Date }): DriveApi | null; // null unless the connection exists and is ok
```

**Behavior:**
- **Every request:**
  - goes to `https://www.googleapis.com` or `https://oauth2.googleapis.com` only; any other URL throws `unexpected` before sending;
  - has a 30-second timeout;
  - sends `Authorization: Bearer <token>`.
- **Error mapping:**

  | Answer | Code |
  |---|---|
  | 401 | `authorization` |
  | 429, or 403 with reason `userRateLimitExceeded` or `rateLimitExceeded` | `quota` |
  | 403 with reason `accessNotConfigured` or `SERVICE_DISABLED` | `api-setup` |
  | any other 403 | `permissions` |
  | 404 | `not-found` |
  | a thrown fetch or a timeout | `network` |
  | anything else non-2xx | `unexpected` |

- **Calls:**
  - `createFolder` POSTs `files?fields=id&supportsAllDrives=false` with `mimeType: application/vnd.google-apps.folder`, `parents` and `appProperties`.
  - `upload`:
    - up to `MULTIPART_LIMIT` bytes, it uses a `multipart/related` upload to `upload/drive/v3/files?uploadType=multipart&fields=id,size`;
    - above that, it starts a resumable upload (`uploadType=resumable`, with `X-Upload-Content-Type` and `X-Upload-Content-Length`), then PUTs the whole body to the returned `Location`;
    - the result `size` must equal `bytes.length`, else it throws `unexpected`.
  - `move` PATCHes `addParents` and `removeParents`. `rename` PATCHes `name`. `trash` PATCHes `{trashed:true}`.
  - `shareAsViewer` POSTs `permissions` with `{type:'user', role:'reader', emailAddress}`. It never uses `type:'anyone'`.
- **`ownerAccessToken`:**
  - refreshes with the stored refresh token and caches the access token for 45 minutes;
  - on `invalid_grant` it calls `markConnection(db,'broken','invalid_grant',now)` and throws `authorization`;
  - on success it calls `markConnection(db,'ok',null,now)` only if the connection was broken.

- [ ] **Step 1: Write the failing tests** with a recording fake fetch:
  - `a small file goes up in one multipart request`. Check the request's URL, `content-type` and boundary parts, and that the result is `{id, size}`.
  - `a large file goes up through a resumable session`: for `MULTIPART_LIMIT + 1` bytes, there are two requests, the PUT goes to the session URL, and its body has the right length.
  - `Drive answers map to error codes`: one case per row of the error table.
  - `a URL off Google is never called`: a fake `Location` of `https://evil.example/x` throws `unexpected`, and no request goes there.
  - `sharing gives a named viewer and never a link`: the body is `{type:'user', role:'reader', emailAddress:'nikol@example.com'}`.
  - `the access token is reused for 45 minutes`: two calls within 45 minutes refresh once; a third at `+45min+1ms` refreshes again.
  - `a revoked refresh token marks the connection broken`: on 400 `{error:'invalid_grant'}`, it throws `code:'authorization'`, `readConnection(...).status` is `'broken'`, and `connectedDriveApi` gives null.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/drive-api.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `api.ts`.**
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/drive/api.ts tests/unit/backend/drive-api.test.mjs` with the message "Drive: REST client with error codes and token refresh".

### Task 4: Layout and folders

**Files:**
- Create: `frontend/lib/server/drive/layout.ts`
- Create: `frontend/lib/server/drive/folders.ts`
- Test: `tests/unit/backend/drive-folders.test.mjs`

**Interfaces:**
- Consumes: `DriveApi` (Task 3). The `drive_folders` and `drive_shares` tables (Task 1).
- Produces:

```ts
// layout.ts (pure)
export interface FolderSpec { key: string; name: string; parent: string | null }
export const ROOT_NAME = 'MeaBeclick';
export const FIXED_FOLDERS: readonly FolderSpec[]; // root, library, library/homework, library/games, students, inbox, inbox/booking-files, backups — parents first
export function studentFolders(s: { id: number; firstName: string; lastName: string }): FolderSpec[]; // students/s<id>, …/lessons, …/homework-answers
export function lessonFolders(studentId: number, bookingId: number, lessonDate: string): FolderSpec[]; // students/s<id>/lessons/b<id>, …/family-files
export function folderName(raw: string): string; // trims, collapses whitespace, at most 100 characters
export function libraryItemId(kind: 'homework' | 'game', n: number): string; // hw-000123, game-000456
// folders.ts
export function ensureFolders(db: DatabaseSync, api: DriveApi, specs: readonly FolderSpec[], now: Date): Promise<string>; // the last spec's Drive id
export function folderId(db: DatabaseSync, key: string): string | null;
export function setUpRoot(db: DatabaseSync, api: DriveApi, now: Date): Promise<void>; // FIXED_FOLDERS, then shareWithTutors
export function shareWithTutors(db: DatabaseSync, api: DriveApi, ownerEmail: string, now: Date): Promise<string[]>; // emails newly shared
```

**Behavior:**
- **Keys and names:**
  - Keys are stable paths such as `students/s42/lessons/b123`; names are what Drive shows.
  - The student folder is named `folderName(\`${first} ${last} (s${id})\`)`. The lesson folder is named `\`${lessonDate} b${bookingId}\``, where `lessonDate` is `YYYY-MM-DD`.
  - The root folder has parent `null`, which is the Drive root.
- **`ensureFolders`:**
  - Specs already in `drive_folders` are skipped. Others are created under their parent's Drive id and inserted.
  - Each folder gets `appProperties: { meabeclick: 'v1', meabeclickKey: key }`.
  - It throws `Error('no parent folder <key>')` when a spec's parent is neither in the table nor earlier in the list.
  - It is single-flight per key: a module-level `Map<string, Promise<string>>` makes concurrent calls for one key share one creation.
- **`shareWithTutors`:**
  - Shares the root with every active tutor whose email is not `ownerEmail` and is not yet in `drive_shares`.
  - A failure for one tutor is skipped and reported by omission from the result; the next run retries it.

- [ ] **Step 1: Write the failing tests** with a fake `DriveApi` that records calls and returns ids `f1`, `f2`, …:
  - `the fixed layout is created once`:
    - after `setUpRoot`, `createFolder` ran 8 times, `root` with parent null and `inbox/booking-files` under `inbox`'s id;
    - a second `setUpRoot` creates nothing.
  - `a student's folders carry the spec's names`:
    - `studentFolders({id:42, firstName:' Dana ', lastName:'Cohen'})` names `Dana Cohen (s42)`, `lessons` and `homework-answers`;
    - `lessonFolders(42, 123, '2026-12-18')` gives key `students/s42/lessons/b123`, named `2026-12-18 b123`.
  - `two calls for the same folder create it once`: two `ensureFolders` started together for one student give one `createFolder` per key, and both return the same id.
  - `a folder needs its parent`: `ensureFolders(db, api, lessonFolders(1, 2, '2026-12-18'))` with no student folder rows throws `/no parent folder students\/s1\/lessons/`.
  - `the root is shared with tutors as viewers, once`:
    - owner `owner@example.com`, an active tutor `nikol@example.com` and an inactive one;
    - only nikol is shared;
    - a second call shares nobody.
  - `library ids are zero-padded`: `libraryItemId('homework', 123)` is `'hw-000123'`, and `libraryItemId('game', 4567)` is `'game-004567'`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/drive-folders.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `layout.ts` and `folders.ts`.**
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/drive/layout.ts frontend/lib/server/drive/folders.ts tests/unit/backend/drive-folders.test.mjs` with the message "Drive: MeaBeclick layout and folder registry".

### Task 5: File registry and integrity

**Files:**
- Create: `frontend/lib/server/drive/files.ts`
- Test: `tests/unit/backend/drive-files.test.mjs`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces:

```ts
export type DriveFileKind = 'lesson-notes' | 'family-file' | 'answer-file' | 'homework-version' | 'solutions-version' | 'game-version' | 'figure' | 'backup';
export interface StoredFile { id: number; driveId: string; folderKey: string; name: string; kind: DriveFileKind; mimeType: string; size: number; sha256: string; studentId: number | null; createdAt: string; trashedAt: string | null }
export class IntegrityError extends Error { fileId: number; problem: 'missing' | 'changed' }
export function sha256Hex(bytes: Uint8Array): string;
export function storeFile(db: DatabaseSync, api: DriveApi, f: { folderKey: string; name: string; kind: DriveFileKind; mimeType: string; bytes: Uint8Array; studentId?: number | null }, now: Date): Promise<StoredFile>;
export function getStoredFile(db: DatabaseSync, id: number): StoredFile | null;
export function readStoredFile(db: DatabaseSync, api: DriveApi, id: number, now: Date): Promise<{ file: StoredFile; bytes: Uint8Array }>;
export function moveStoredFile(db: DatabaseSync, api: DriveApi, id: number, toFolderKey: string, studentId: number | null): Promise<void>;
export function trashStoredFile(db: DatabaseSync, api: DriveApi, id: number, now: Date): Promise<void>;
export function openIssues(db: DatabaseSync): { fileId: number; problem: 'missing' | 'changed'; foundAt: string }[];
```

**Behavior:**
- **`storeFile`:**
  1. Computes the SHA-256 locally. The folder must be in the registry, else it throws `Error('no folder <key>')`.
  2. Uploads with `appProperties: { meabeclick: 'v1', meabeclickKind: kind }`, then inserts the row.
  3. If the insert throws, it trashes the uploaded file and rethrows, so Drive never holds a file the database does not know.
- **`readStoredFile`:**
  - refuses a trashed row with `Error('trashed file <id>')`;
  - a `not-found` DriveError records an issue `missing` and throws `IntegrityError`;
  - a size or SHA-256 mismatch records an issue `changed` and throws `IntegrityError`;
  - issues are recorded with `INSERT OR IGNORE`, so one open issue per file;
  - a matching read resolves any open issue for that file.
- **`moveStoredFile`** moves in Drive, then updates `folder_key` and `student_id`.
- **`trashStoredFile`** trashes in Drive, then sets `trashed_at`.

- [ ] **Step 1: Write the failing tests** with an in-memory fake `DriveApi` that keeps bytes by id:
  - `a stored file has a row with its fingerprint`. For bytes `'hello'`:
    - `sha256` is `'2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'`;
    - `size` is 5;
    - `folderKey`, `kind` and `studentId` are as given.
  - `a file read back is checked`: `readStoredFile` returns the same bytes.
  - `a changed file is refused and reported once`:
    1. Change the fake's bytes.
    2. Two reads both throw `IntegrityError` with `problem:'changed'`.
    3. `openIssues` has one row.
    4. Restoring the bytes and reading again clears the issue.
  - `a deleted file is refused and reported`: when the fake answers `not-found`, it throws `problem:'missing'`.
  - `a failed insert trashes the upload`: storing into folder `'nope'` throws `/no folder nope/` before uploading. Making the insert fail with a duplicate `drive_id` from the fake trashes the new upload.
  - `a moved file follows its folder and student`: after `moveStoredFile(…, 'students/s1/lessons/b2/family-files', 1)`, the row has that key and `studentId: 1`.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/drive-files.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `files.ts`.**
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/drive/files.ts tests/unit/backend/drive-files.test.mjs` with the message "Drive: file registry with fingerprint checks".

### Task 6: Nightly database backup

**Files:**
- Create: `frontend/lib/server/backup.ts`
- Create: `scripts/backend/backup-db.mjs`
- Test: `tests/unit/backend/backup.test.mjs`

**Interfaces:**
- Consumes: `storeFile`, `trashStoredFile` (Task 5); `connectedDriveApi`, `driveConfig` (Tasks 1 and 3); `database`, `databasePath` (plan 2).
- Produces:

```ts
export const BACKUP_KEEP_DAYS = 14;
export function backupName(now: Date): string; // meabeclick-YYYY-MM-DD-HHmm.db, Israel time
export function snapshotDatabase(db: DatabaseSync, dir: string, now: Date): string; // VACUUM INTO; file mode 0600; returns the path
export function pruneLocalBackups(dir: string, keepDays: number, now: Date): string[]; // names removed
export function pruneDriveBackups(db: DatabaseSync, api: DriveApi, keepDays: number, now: Date): Promise<number>; // rows trashed
export function runBackup(deps: { db: DatabaseSync; dir: string; api: DriveApi | null; now: Date; log: (line: string) => void }): Promise<{ path: string; uploaded: boolean }>;
```

**Behavior:**
- **Retention:**
  - A backup's date is the `YYYY-MM-DD` in its name.
  - Files whose date is more than `keepDays − 1` days before today (Israel date) are pruned.
  - Locally, only files matching `/^meabeclick-\d{4}-\d\d-\d\d-\d{4}\.db$/` are touched.
  - On Drive, only untrashed `drive_files` rows of kind `backup` are touched, and never the newest one.
- **`runBackup`:**
  1. Snapshots, then prunes locally.
  2. With an `api`, it uploads with `storeFile` (folder `backups`, kind `backup`, MIME `application/x-sqlite3`), then calls `pruneDriveBackups`.
  3. Pruning runs only after a successful upload.
  4. Any upload or prune error is logged as `drive upload failed: <code or message>` and gives `uploaded:false`. It never throws.
  5. With no `api` it logs `drive not connected; local backup only`.
- **`backup-db.mjs`:**
  - Directory: `BACKUP_DIR`, else `<DATA_DIR or ./data>/backups`, created with mode 0700.
  - It prints the path, then `uploaded` or `local only`.
  - It exits 1 only if the snapshot fails.
  - Wiring it into the nightly timer, in place of `server/backup-db.sh`'s `results.db` step, is plan 7's cutover. *Ruling:* the old database is still the live one until then.

- [ ] **Step 1: Write the failing tests**, using a temp directory and an on-disk database from `openDatabase(<tmp>/live.db)`:
  - `a snapshot is a full, private copy`:
    1. Insert a tutor, then snapshot.
    2. `openDatabase(path)` on the copy has that tutor.
    3. The file mode is `0o600`.
    4. The name matches `backupName(now)`, for example `meabeclick-2026-12-19-1200.db` for `2026-12-19T10:00:00.000Z`.
  - `local retention keeps 14 days and only backup files`:
    - with files dated 2026-12-05, 2026-12-06 and 2026-12-19, plus `notes.txt`, at now 2026-12-19, only the 12-05 file is removed;
    - `notes.txt` stays.
  - `a failed upload keeps the local backup and reports it`:
    - an api whose `upload` throws `DriveError('quota')` gives `uploaded:false`;
    - the local file exists;
    - the log has `drive upload failed: quota`;
    - nothing is trashed.
  - `Drive retention keeps the newest backup and touches only backup rows`. With backup rows dated 2026-12-01 and 2026-12-19, and a `family-file` row dated 2026-11-01, only the 12-01 row is trashed.
  - `the script backs up without Drive`:
    - `spawnSync` of `scripts/backend/backup-db.mjs` with `MEABECLICK_DB_PATH` and `BACKUP_DIR` set to temp paths, and no Google env;
    - it exits 0;
    - stdout ends with `local only`;
    - one `meabeclick-*.db` file exists.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/backup.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement `backup.ts` and `backup-db.mjs`.**
- [ ] **Step 4: Run the tests**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/`
  Expected: PASS.
- [ ] **Step 5: Commit** `frontend/lib/server/backup.ts scripts/backend/backup-db.mjs tests/unit/backend/backup.test.mjs` with the message "Backups: nightly database copy to Drive, 14 days".

### Task 7: The owner's Drive page

**Files:**
- Create: `frontend/lib/server/http.ts`
- Modify: `frontend/lib/server/auth/handlers.ts` (use `http.ts`; no behavior change)
- Create: `frontend/lib/server/drive/handlers.ts`
- Create: `frontend/lib/server/drive/default-deps.ts`
- Create: `frontend/app/tutor/drive/page.tsx`
- Create: `frontend/app/tutor/drive/connect/route.ts`
- Create: `frontend/app/tutor/drive/callback/route.ts`
- Modify: `frontend/app/tutor/page.tsx` (owner link)
- Test: `tests/unit/backend/drive-handlers.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–4; `readSession`, `readCookie`, `SESSION_COOKIE` (plan 2).
- Produces:

```ts
// http.ts
export function postGuard(req: Request, siteOrigin: string): Response | null; // plan 2's guard, moved here
export function respond(status: number, headers?: Record<string, string>, cookies?: string[]): Response; // always Cache-Control: no-store
export function seeOther(site: URL, path: string, cookies?: string[]): Response;
// drive/handlers.ts
export const DRIVE_FLOW_COOKIE = 'mb_drive_flow';
export interface DriveDeps { db: DatabaseSync; config: DriveConfig | null; fetchImpl?: typeof fetch; now: () => Date; siteUrl: string }
export function createDriveHandlers(deps: DriveDeps): { connect(req: Request): Promise<Response>; callback(req: Request): Promise<Response> };
export type DrivePageError = 'unavailable' | 'cancelled' | 'expired' | 'google' | 'scope' | 'account' | 'folders';
export const DRIVE_ERRORS: Record<DrivePageError, string>;
// drive/default-deps.ts
export function driveHandlers(): ReturnType<typeof createDriveHandlers>; // memoized: database(), driveConfig(), fetch, () => new Date(), SITE_URL
```

**Behavior:**
- **`connect`:**
  - It is a POST behind `postGuard`.
  - The session must be a tutor session with role `owner`, else `403`.
  - Without config it redirects to `/tutor/drive?error=unavailable`.
  - Otherwise it answers 303 to Google, setting cookie `mb_drive_flow` with `HttpOnly; SameSite=Lax; Path=/tutor/drive; Max-Age=600`, plus `Secure` on https.
- **`callback`** (GET) always clears the flow cookie, then:
  1. `error=access_denied` → `cancelled`.
  2. A session that is not the owner → `403`.
  3. A failed claim → `expired`.
  4. A `DriveConnectError` → its code. Any other error → `google`.
  5. `setUpRoot` failing → `folders`.
  6. Success → `/tutor/drive?connected=1`.
- **Page `/tutor/drive`:**
  - Owner only, else `redirect('/tutor')`.
  - Title `חיבור ל־Drive`.
  - One status line by `connectionStatus`, then a POST form to `/tutor/drive/connect` (none for `unavailable`).
  - `?error=` shows `DRIVE_ERRORS[code]` in `role="alert"`, ignoring unknown codes. `?connected=1` shows the success line in `role="status"`.
- **`/tutor`:** an owner sees a link `חיבור ל־Drive` to `/tutor/drive`.

**Copy, exact:**

| Where | Hebrew |
|---|---|
| unavailable | חיבור ל־Drive לא זמין כרגע, כי השרת עוד לא מוגדר לזה. |
| not-connected | האתר עוד לא מחובר ל־Drive. אחרי החיבור ניצור בו את התיקייה MeaBeclick ונשמור שם את הקבצים של השיעורים. |
| ok | מחובר ל־Drive של <bdi>{email}</bdi>. התיקייה MeaBeclick מוכנה. |
| broken | החיבור ל־Drive נותק, ולכן קבצים חדשים לא נשמרים. חברו אותו שוב. |
| button (not-connected) | חיבור ל־Drive |
| button (ok, broken) | חיבור מחדש |
| connected=1 | החיבור נשמר. התיקייה MeaBeclick מוכנה ב־Drive. |
| error unavailable | חיבור ל־Drive לא זמין כרגע, כי השרת עוד לא מוגדר לזה. |
| error cancelled | החיבור בוטל. אפשר לנסות שוב. |
| error expired | החיבור לקח יותר מדי זמן. נסו שוב. |
| error google | לא הצלחנו להשלים את החיבור עם Google. נסו שוב. |
| error scope | Google לא נתן הרשאה לשמור קבצים. נסו שוב, והשאירו את ההרשאה ל־Drive מסומנת. |
| error account | זה חשבון Google אחר מזה שכבר מחובר, והקבצים שמורים בחשבון הקודם. התחברו עם החשבון הקודם. |
| error folders | החיבור נשמר, אבל לא הצלחנו ליצור את התיקיות ב־Drive. נסו שוב. |

When the state is `ok` but `rootReady` is false, the ok line's second sentence reads `התיקיות עוד לא נוצרו.` instead.

- [ ] **Step 1: Write the failing tests:**
  - `only the owner can connect Drive`. With a fake fetch and a `:memory:` db holding an owner and a tutor:
    - a POST with the tutor's session cookie gives 403;
    - with the owner's it gives a 303 to `accounts.google.com`, with the flow cookie's attributes.
  - `a cross-site connect is refused`: an evil Origin gives 403.
  - `a full callback connects and builds the folders`:
    - the fake answers the token, the about call and the folder creates;
    - the result goes to `/tutor/drive?connected=1`;
    - `drive_folders` has 8 rows;
    - the flow cookie is cleared.
  - `a cancelled consent says so`: `error=access_denied` goes to `/tutor/drive?error=cancelled`.
  - `a folder failure after a saved connection says so`: when folder creation answers 500, it goes to `?error=folders`, and `readConnection` still exists.
  - `every Drive error has copy`: the keys of `DRIVE_ERRORS` equal the seven codes, and no value is empty.
  - `the auth handlers still pass`: covered by plan 2's suite, run in Step 4.
  - Source checks: `frontend/app/tutor/drive/{connect,callback}/route.ts` only delegate (`/driveHandlers\(\)\.\w+\(req\)/`, at most 6 lines); `connect` exports only POST.
- [ ] **Step 2: Run them to see them fail**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/drive-handlers.test.mjs`
  Expected: FAIL.
- [ ] **Step 3: Implement** `http.ts` (move the guard from `auth/handlers.ts` and switch it to `http.ts`), `drive/handlers.ts`, `drive/default-deps.ts`, the routes and the page.
- [ ] **Step 4: Run the tests and the type check**
  Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
  Expected: PASS, exit 0.
- [ ] **Step 5: Smoke test.** On a scratch database with an owner, start `npm --prefix frontend run dev` with `SITE_URL=http://localhost:3001` and no Google env. Then:
  - `curl` `/tutor/drive` without a cookie gives a 307 to `/signin`;
  - a POST to `/tutor/drive/connect` with Origin `http://localhost:3001` and no cookie gives `403`.

  Stop the server.
- [ ] **Step 6: Commit** every file above with the message "Drive: the owner's connection page".

## Final checks

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/unit/backend/ tests/unit/tree/ && npm --prefix frontend run check`
Expected: every test passes, and the type check exits 0.

Run: `git grep -nE "results\.db|from ['\"](\.\./)+src/lib/server" -- frontend/lib/server; git grep -nE "'anyone'|application/vnd\.google-apps\.(document|spreadsheet|presentation)" -- frontend/lib/server`
Expected: no output. There is no old database, no old server code, no link-sharing and no Docs, Sheets or Slides.
