# Self-hosted server — Docker Compose

One Node process (SvelteKit + adapter-node) serves the site *and* the API,
in a container. Caddy (also containerized) terminates TLS and
reverse-proxies to it.

```
browser ──HTTPS──> Caddy container :443 ──> app container :3000 ──> SQLite
                   (auto TLS)                (this app)              (bind-mounted)
```

The app image is built by CI (GitHub Actions) and pushed to GHCR — the VPS
pulls a pre-built, pre-tested image rather than building from source. See
**Deploy** below, and **the manual VPS step is required reading** before
the first image-based deploy.

## Isolation

Runs under a dedicated `meabeclick` system user — not a personal/shared
account. That user's only jobs are: hold the git checkout, run
`docker compose`, and run the daily backup timer.

## Install (as the meabeclick user, once)

**This section is for a brand-new VPS with no prior deployment.** If this
box already runs the old Express deployment with real, live data on it
(`portal/`, `lessons/`, `drafts/`, `games/data/`), stop and read **Cutover
from the Express deployment** below FIRST — doing the steps below on a live
box in the wrong order destroys real student data irrecoverably.

```bash
git clone https://github.com/its-nix/meabeclick.git ~/mea-beclick
cd ~/mea-beclick
```

`data/` and `service-account.json` are gitignored, so a fresh clone doesn't
have them. Create `data/portal` **before the first
Compose start** — otherwise Docker creates the bind-mount source
itself, root-owned, and the app container (which runs as uid 1000, the
`node` user) can't write to it. Create them before the first
Compose start — see **Portal data** below for why this is a
separate step, not something the image or a mount handles for you:

```bash
mkdir -p data/portal
# Portal records are real student data and are not in git. On a box that
# replaces an existing one, restore data/ from the Drive backup (server/restore-db.sh,
# see "Backups"); a brand-new install starts with an empty data/portal.
# Own by uid 1000 (the container's `node` user) but KEEP the host group
# that already owns data/ — on the live VPS that is meabeclick (gid 1002),
# and the backup timer runs as that user, so a blanket `1000:1000` would
# take away its group-write. Read the current group rather than assuming:
chown -R 1000:"$(stat -c %g data)" data
```

Put the calendar robot's key at `service-account.json` (mode 400), owned by
uid 1000 so the container can read it — see "The calendar robot" below for
making one and swapping it in.

Create `.env` (chmod 600) — secret values only; non-secret config
(`ORIGIN`, `PROTOCOL_HEADER`, `HOST_HEADER`, `DATA_DIR`) is already set in
`docker-compose.yml` and must NOT be duplicated here:

```
ADMIN_PASSWORD=<your dashboard password>
SESSION_SECRET=<openssl rand -hex 32>
CALLMEBOT_API_KEY=<optional — WhatsApp notifications; see "The weekly reminder" below>
GMAIL_USER=<gmail address booking confirmations send from>
GMAIL_APP_PASSWORD=<gmail app password>
GOOGLE_SERVICE_ACCOUNT_EMAIL=<service account email, for writing calendar events>
GOOGLE_SERVICE_ACCOUNT_KEY_FILE=/app/service-account.json
SITE_URL=https://meabeclick.com
CRON_KEY=<openssl rand -hex 32>
```

Each tutor's lesson calendar, private iCal addresses and teaching hours are
not in `.env`. They live on the tutor's row (migration 029) and are set from
the dashboard's "מורים" card. A server upgraded from before that copies
`CALENDAR_ID` and `CALENDAR_ICS_URLS` onto the first tutor's row on its first
boot and logs `took over CALENDAR_ID and CALENDAR_ICS_URLS`; delete both lines
from `.env` after that, with a backup first.

### Calendar reads: what blocks a slot, and how fresh it is

Each tutor's private iCal addresses (one per line on their "מורים" card) are
the read side only. Writing a booking into the calendar is a separate
mechanism (`GOOGLE_SERVICE_ACCOUNT_*` + that tutor's lesson calendar), and the
two are fully independent: availability can look healthy while an event
failed to be written, which is why write failures are recorded and surfaced
separately. A feed that fails is shown on the dashboard by tutor and position
(«היומן השני של ליאור»), never by address.

**What counts as a blocking event.** A VEVENT blocks a slot unless it is:

| skipped | why |
|---|---|
| `STATUS:CANCELLED` | the event is off |
| `DTSTART;VALUE=DATE` (all-day) | an all-day marker is not a teaching conflict |
| `TRANSP:TRANSPARENT` | "free" in Google's own UI |
| an `EXDATE`'d occurrence | that instance was cancelled |
| a `RECURRENCE-ID` override with `STATUS:CANCELLED` | that instance was cancelled |

A moved instance (`RECURRENCE-ID` with new times) blocks at its **new**
time, not its original. Each of these has a test in
`tests/unit/calendar-ics.test.mjs`.

**Which feed shape production actually sends.** Measured 2026-09-21 on the
live feed: 4481 VEVENTs, 4341 of them `RECURRENCE-ID` instances, and
**zero RRULE**. That is Google's *expanded* shape — every occurrence ships
as its own VEVENT sharing one UID. node-ical keys its result by UID, so
those instances live in `ev.recurrences` and are invisible unless read
separately, which `busyFromIcs` does.

So the RRULE-expansion branch in `calendar.ts` is **not exercised in
production today**. It is kept because a private feed keeps RRULE and needs
expanding, and changing the feed URL can change the shape. Both paths are
tested; only one runs here.

**Refresh window: 5 minutes, and why that is the right number.** The iCal
read is cached for 5 minutes (`calendar.ts`). Measured on the live
endpoint:

```
cold (cache miss): 1.77s
warm (cached):     0.48-0.53s
```

Parsing 4481 events on every page load would make the booking page crawl,
and Google's own iCal publishing lag is longer than 5 minutes and outside
our control — so a shorter TTL buys accuracy we cannot actually have.

This is safe because **the cache is not what prevents double-booking**.
That is the booking *write* path: `readBookingsFor()` folds each tutor's lessons booked
here into the busy set, and the write path re-checks. A stale calendar read
can offer a slot Nicole has since filled in Google; it cannot let two
parents take the same slot through this site.

**When a feed cannot be read.** `/api/availability` returns
`calendarFailures` alongside `calendarConnected`, so a partial read is
never reported as a clean one, and the dashboard shows the tutor a banner:
«קריאת יומן נכשלה — ייתכן ששעות תפוסות מוצגות כפנויות». A failing feed is
identified **by position only** («יומן 1 מתוך 3»), never by URL — the URL is
a secret, and two tests assert that nothing derived from it reaches any
surfaced string, including when a fetch rejection carries the URL in its
own message.

A tutor who takes their bookable hours from tagged calendar events
(`availability_source = 'calendar'`, set on the "מורים" card) is the
exception: with no readable feed there are no hours, so `/api/availability`
offers that tutor nothing instead of showing slots that may be taken.

**Not verified here.** That a change or cancellation made in Google appears
in the feed within a stated time. That is a property of Google's publishing
lag rather than of this code, and measuring it needs a calendar carrying no
real student data — see the Todoist task's own dependency note.

### The calendar robot: writing lessons

Each booking is written into its tutor's lesson calendar (set on the
dashboard's "מורים" card) by a Google service account. The robot has no access of its own: it reaches only the
calendars shared with it ("Make changes to events"), and it asks for nothing
but `calendar.events`. Its key is `./service-account.json` (uid 1000, mode
400), mounted read-only at `/app/service-account.json`; the app reads it on
every booking.

**A new key, or a new robot** (rotating the key, or moving the robot to
another project):

1. In the console as `mea.beclick@gmail.com`, project `meabeclick-site`:
   enable the **Google Calendar API**, then IAM & Admin → Service accounts →
   create one with **no roles**, then Keys → Add key → JSON.
2. In Google Calendar as `mea.beclick@gmail.com`: share **every** tutor's
   lesson calendar with the robot's email, **Make changes to events**.
3. From a machine with `ssh mea`:
   `./scripts/connect-calendar.sh <key.json>`, or
   `./scripts/connect-calendar.sh <(ssh mac cat '~/Downloads/<key>.json')`
   when the key downloaded on Lior's Mac. The script lists every active
   tutor's lesson calendar from the running app's database, writes and
   deletes a test event in each with the new key before anything changes, writes it over the
   mounted file in place (no restart), probes again inside the running app,
   and puts the old key back if that probe fails. It leaves dated backups of
   the key and `.env` beside them.
4. Once real bookings have landed: unshare the lesson calendars from the old
   robot, delete the old robot's key in its project, and delete the backups.

The test event is dated 2000-01-01 and marked free, so one left behind by a
failed delete blocks no slot.

### The weekly reminder, and CALLMEBOT_API_KEY

`meabeclick-remind.timer` asks `/api/remind` once a week to nudge Nicole to
update her calendar before booking opens at 20:00. It prefers WhatsApp via
CallMeBot, because a Saturday-evening message gets read.

`CALLMEBOT_API_KEY` is **optional**. Without it the same reminder goes by
email, through the transport `/api/reports/prompt` already uses, and the
response says `{"ok":true,"channel":"email"}`. The route answers 503 — so
`curl --fail` fails the unit rather than recording a success that sent
nothing — only when neither channel can send, i.e. no CallMeBot key *and*
no `GMAIL_USER`/`GMAIL_APP_PASSWORD`.

Measured, 2026-09-20: the key was not set on this box, and the unit had
been failing with `curl (22) ... 503` since Sat 2026-09-19 — the first
Saturday after the 503 landed. The email fallback is what closes that.

To get the key anyway (WhatsApp is still the better channel): from the
phone that should receive the reminders, message `+34 644 59 78 46` with
"I allow callmebot to send me messages", then put the key it replies with
in `.env` and recreate the app with the pinned-running-image command below.

**Rotating `CRON_KEY` needs a restart, not just an edit.** The app container
reads `process.env` once, at container start, so changing `.env` alone
leaves it checking requests against the OLD key until the app container is
recreated. The two timers (below) read `.env` fresh on every run, so
they pick up the new key immediately — meaning a rotation without a
restart makes every run in between answer 401: up to an hour for the
report-prompt timer, or up to a week for the Saturday reminder. Rotate with:

```bash
# edit CRON_KEY in .env, then recreate the app ON THE TAG IT IS ALREADY
# RUNNING — never a bare `docker compose up -d`:
APP_TAG=$(docker inspect mea-beclick-app-1 --format '{{.Config.Image}}' | sed 's/.*://') \
  docker compose up -d
```

> A bare `docker compose up -d` here used to roll production backwards. It
> resolved the image to `:latest` and started the **locally cached** copy
> without pulling — on this box, one old enough to predate both the
> `/api/reports/prompt` route and the cron-key guard on `/api/remind`.
> Nothing failed; the site stayed up serving old code. `docker-compose.yml`
> now refuses to start without an explicit `APP_TAG`, so that mistake is
> no longer available.

### Teaching-rule activation

Artifact corrections continue with replay off. See the
[feedback runbook](../docs/quality/learning-feedback-loop.md#replay-rollout-and-manual-restore)
for the runtime health reason and owner approval. A changed authoring
manifest makes existing replay receipts stale.

### Lesson-authoring credentials

Native lesson authoring, feedback review and the question box shell out to the Codex CLI, installed globally in the app
image's **runtime** stage (not just the builder — see the Dockerfile
comment), so `codex` is already on `PATH` inside the container. `CODEX_BIN` is
not needed.

Its credentials are **not** an entry in `.env`. `codex login` writes
`auth.json` into `$CODEX_HOME` and refreshes it in place, so it is a mounted
directory (`./codex-home` → `/app/.codex`, read-write, see
`docker-compose.yml`). Set it up once:

```bash
mkdir -p codex-home
# uid 1000 = the image's `node` user; keep the host group that owns data/,
# for the same reason as the data/ chown above.
chown -R 1000:"$(stat -c %g data)" codex-home
APP_TAG=latest docker compose run --rm app codex login       # follow the printed URL
APP_TAG=latest docker compose exec app codex login status    # expect: Logged in
```

**Create this directory before the first deploy of this change.** It is a
bind mount, so if it does not exist Docker creates it — as root, owned by
root, and therefore unwritable by the container's `node` user. The result is
a directory that looks correct, a `codex login` that cannot save its token,
and generation that fails on credentials with nothing obviously wrong.

The mount must stay writable. A read-only mount works right up until the
first token refresh and then starts failing as an auth error — the most
confusing form of this failure.

`codex-home/` is git-ignored and holds a live credential: don't commit it and
don't copy it into `mea-beclick-kb/`.

If `codex login` fails with `error sending request for url (...)` while DNS
and egress are fine, the image is missing `ca-certificates`. Codex is a Rust
binary and trusts the system store; Node carries its own, so the app's own
HTTPS calls keep working and nothing else looks wrong. The Dockerfile
installs it and boot warns if it ever goes missing again.

On a headless box use `codex login --device-auth` — plain `codex login`
starts a callback server on `localhost:1455` *inside the container*, which
your browser cannot reach.

**Verifying it works**, without waiting for a real family to book:

```bash
export APP_TAG=$(docker inspect mea-beclick-app-1 --format '{{.Config.Image}}' | sed 's/.*://')
docker compose logs app | grep -i 'WARNING.*lesson\|no credentials'   # boot check
docker compose exec app codex exec --skip-git-repo-check -            # then type a prompt
```

Boot warns (never fails) when the CLI is missing or unauthenticated, and the
tutor dashboard now names which of the two went wrong instead of showing one
generic "technical error" for every cause.

The student question box (`/api/ask`) uses the same Codex credential when enabled.

Leave both MVP deferral switches unset in production. Each enables its feature
only when set to `true`.

- `STUDENT_ASSISTANT_ENABLED` controls the question box on student pages. With
  the switch off, `/api/ask` returns 503 to authorized callers before checking
  the rate limit or running Codex.
- `STUDENT_MEMORY_SYNC_ENABLED` controls the periodic memory pass, including
  consolidation proposals and comment review in the per-student `זיכרון למידה`
  Doc. `LEARNING_FEEDBACK_ENABLED` independently controls teaching feedback.
  Lesson generation and review use factual memory tiers (confirmed, measured,
  family) regardless of either switch. Restoring hypothesis input would require
  a product decision and a code change.

Before rolling out with memory sync off, notify tutors that existing
learning-memory Docs retain their last contents and open comments. The
rollout notice must tell tutors that replies there are paused, direct them to
lesson reports and practice records for current history, and direct teaching
feedback to lesson files.

After this deploy, pending practice candidates saved before the change without
`retainedPractice` are released for fresh preparation if they fail the current
scope check. Cleanup changes database rows only and leaves the original Drive
files intact.

```bash
APP_TAG=latest docker compose pull app
APP_TAG=latest docker compose up -d --no-build   # bootstrap only; every later deploy names a commit
curl -s https://meabeclick.com/api/me
```

## Cutover from the Express deployment

**Read this whole section before touching the box.** It applies ONLY the
first time this VPS moves from the old Express deployment to the
image-based SvelteKit deployment. Run it ONCE, on the VPS, BEFORE the first
image-based deploy, and BEFORE any `git` operation (`git pull`, `git
checkout`, `git reset` — anything that can touch the working tree).

> ⚠️ **Doing step 5 before step 1 destroys a real student's record
> irrecoverably.** The old Express deployment bind-mounted `./portal`
> straight into the container, so `portal/*.json` in the git working tree
> IS the live data the tutor and families have been reading and writing to
> for weeks — not a snapshot. It is also git-tracked, because it started
> life as a seed file before it became a live one. That combination means
> the working tree is dirty on that path right now, on the box, and the
> ONLY safe way to make `git pull` succeed again is to copy the LIVE
> content out first (step 1) and only then discard the dirty tracked copy
> (step 5). Reaching for `git checkout -- portal/` or `git reset --hard`
> before step 1 overwrites the live file with whatever was last committed
> — silently deleting every lesson, homework state and `nextLesson` written
> since that commit. There is no undo.
>
> This is also why the deploy's forced SSH command
> (`git pull --ff-only && export APP_TAG=$(git rev-parse HEAD) && docker
> compose pull app && docker compose up -d --no-build`) is chained with
> `&&`: if `git pull` aborts on the dirty
> `portal/` path (which it will, until this section is done), the pull AND
> the redeploy never run — the site just silently keeps serving whatever
> was already running, with no error visible anywhere. This section is
> what stops that abort from ever happening.

The old `docker-compose.yml` mounted five directories into the app
container: `./data`, `./lessons`, `./portal`, `./games/data`, `./drafts`.
The new one mounts `./data` alone (see **Data & generated content** below).
Nothing about the new image or its compose file moves the other four
directories' contents into `./data` for you — that is what steps 1–2 below
do, by hand, once.

1. **Seed portal from the WORKING TREE, not from git** — the live content
   on disk is what must survive, and it is newer than anything in git
   history:

   ```bash
   mkdir -p data/portal && cp -n portal/*.json data/portal/
   ```

2. **Move the other three generated-content directories** into their new
   homes under `./data`:

   ```bash
   mkdir -p data/lessons data/drafts
   cp -rn lessons/* data/lessons/
   cp -rn drafts/* data/drafts/
   ```

   (`lessons/` and `drafts/` are gitignored, so their contents are real,
   untracked, and invisible to `git status`. The site no longer serves
   `/lessons/<slug>` (the route is gone; lessons are native games and Drive
   files now), so this copy is not needed to keep any page working. Do it
   only to keep the old generated files with the rest of the backup, and
   note that every draft the tutor had not reviewed yet exists only in
   those directories.)

3. **Fix ownership** so the app container (uid 1000) can write to
   everything just copied in. Set the owner to 1000, but KEEP whatever
   group already owns `data/` — on this VPS that is `meabeclick` (gid
   1002), and the backup timer runs as that user, so a blanket
   `1000:1000` would silently remove its group-write access:

   ```bash
   chown -R 1000:"$(stat -c %g data)" data
   ```

   Verify it matches what already works — `data/results.db` has been
   written by the container for months, so its owner:group is the pattern
   to copy:

   ```bash
   stat -c '%n %u:%g' data data/results.db data/portal
   ```

4. **Only now discard the dirty tracked path** so `git pull` can proceed —
   the live content was already copied out in step 1, so this is safe:

   ```bash
   git checkout -- portal/
   ```

6. Then the documented **GHCR login** and **`authorized_keys`** steps
   under **Manual VPS steps** below, then deploy as normal.

## Data & generated content

One host directory and one file are mounted into the `app` container:

- `./data` (`DATA_DIR=/app/data`) — everything the app generates or writes
  at runtime under `DATA_DIR`: SQLite DB (`results.db`) + daily backups,
  generated lesson material and unreviewed drafts. This replaced five separate app-owned mounts; see
  `docker-compose.yml`'s comment.
- `./service-account.json` — Google service-account key (gitignored, never
  baked into the image)

**No longer mounted (as of 5.9.2026):** `./mea-beclick-kb/pricing`, the
tutor's hand-kept Markdown payment ledger. The parent portal's balance now
comes from the `payments` table inside `./data`'s SQLite DB, not from that
file. `mea-beclick-kb/pricing/Summary.md` still holds real payment records
(PII) as a historical record, but the app no longer reads it and the
container no longer has a path into that directory at all — the KB (student
records included) stays entirely out of the container.

`templates/plans/` is static, checked-in config, not generated content —
it's baked into the image itself (see the Dockerfile), not bind-mounted.

### Portal data

Per-student portal JSON does **not** live under `DATA_DIR` — it has its
own env var, `PORTAL_DIR`, deliberately kept separate (see the header
comment on `src/lib/server/paths.ts`: folding it into `DATA_DIR`'s
`contentPath()` would silently change where real student PII resolves to
for anyone relying on the unset default). `docker-compose.yml` sets
`PORTAL_DIR=/app/data/portal` — a subdirectory *inside* the `./data`
mount, so it persists across redeploys, without changing that code
default.

Because of this, portal data lives only in the mount. Portal records are
real student data, so they are not in git (the last tracked one,
`portal/noga.json`, left the index on 2026-09-25) and the Dockerfile never
copies them into the image (student PII is a mounted-volume concern, not
something baked into an image that ends up in a registry). A replacement
box gets them by restoring `data/` from the backup; a brand-new install
starts with an empty `data/portal`. On a
box that already has a live Express deployment on it, seed from the
WORKING TREE instead, per **Cutover from the Express deployment** above —
git's copy is stale the moment the old deployment starts writing to it. If
you skip this, `checkPortalDir()` (`src/lib/server/boot-checks.ts`) still
lets the container boot — the directory exists and is writable — but any
existing student's portal read 404s exactly like a wrong PIN (the
uniform-denial behavior in `/api/portal/[code]` that stops the endpoint
enumerating valid codes also hides this misconfiguration from an admin
just watching logs for errors).

`checkPortalDir()` logs the fully resolved `PORTAL_DIR` path at boot
(`[boot] PORTAL_DIR resolved to ...`) and refuses to start if that
directory doesn't exist or isn't writable — the same fail-fast treatment
`DATA_DIR` already gets. Confirm the logged path is `/app/data/portal`,
not something under `/app/build`.

## Caddy — TLS, containerized

No host-level Caddy install. `server/Caddyfile` is bind-mounted read-only
into the `caddy` service; it already lists `meabeclick.com` and
`www.meabeclick.com`. Point the domain's A record at the server (already
done — see the design spec), and Caddy fetches the certificate on first
request. Nothing else to do — renewal is automatic, and certs persist across
container recreates in the `caddy_data` named volume.

## Operating

```bash
export APP_TAG=$(docker inspect mea-beclick-app-1 --format '{{.Config.Image}}' | sed 's/.*://')
docker compose logs -f app
docker compose logs -f caddy
docker compose restart app
# After a git pull, select that checkout explicitly before redeploying:
export APP_TAG=$(git rev-parse HEAD)
docker compose pull app && docker compose up -d --no-build
```

## Private staging

The VPS keeps staging files in `/srv/meabeclick-staging`. The Compose
project uses its own `data/` and `staging.env`, including freshly generated
tutor and session secrets. The app listens on its own loopback and CI runs its
checks inside the container. Use synthetic records in staging.

After publishing the release image, the `staging` job sends the commit SHA
and registry digest to the VPS. The environment secret `STAGING_DEPLOY_SSH_KEY` connects
as `meabeclick-stage` and can only invoke the root-owned
`/usr/local/sbin/meabeclick-staging-deploy` (source in `server/staging/deploy.sh`).
The job provides a short-lived registry token. The deploy command uses
Docker Buildx to verify the digest against the commit tag in GHCR, including
when the image is cached.
The VPS serializes staging requests with a lock. While holding it, the deploy
command checks the current tip of `main` and skips superseded requests. For
the current request, it checks the running image ID and verifies startup,
the booking page and tutor sign-in. Lock waits, registry operations and
container checks have server-side deadlines. Deployments to the GitHub `staging`
environment are restricted to `main`.

For a new VPS, create `meabeclick-stage` as a dedicated account with a shell
and no password or Docker group membership. Keep its home, `.ssh` directory
and `authorized_keys` owned by root, and give the account read access to
`authorized_keys` with mode 0644. Install the CI public key as a single line
with these options (substitute the complete public key):

```text
restrict,command="sudo -n /usr/local/sbin/meabeclick-staging-deploy" ssh-ed25519 <staging-public-key>
```

`restrict` disables forwarding, PTY allocation and user startup scripts.
Install the root-owned deploy script as `/srv/meabeclick-staging/deploy.sh`
with mode 0755 and symlink `/usr/local/sbin/meabeclick-staging-deploy` to it.
Use `visudo -f /etc/sudoers.d/meabeclick-staging` to grant only the fixed command
with no arguments:

```sudoers
meabeclick-stage ALL=(root) NOPASSWD: /usr/local/sbin/meabeclick-staging-deploy ""
```

When updating this configuration, install the Compose file and deploy script
on the VPS before running CI. Keep `staging.env` and `proxy-password` outside
the checkout with mode 0600. The staging app uses test settings with lesson
authoring disabled until dedicated Google staging credentials and an outbound
network are attached.

### Staging HTTPS

After the `staging.meabeclick.com` A record resolves to the VPS, create the
shared ingress bridge with `docker network create --internal --opt
com.docker.network.bridge.gateway_mode_ipv4=isolated meabeclick-staging-ingress`.
Only the edge Caddy and the staging app join this bridge. The staging app
has no published port.

Install `server/staging/proxy.compose.yml` as `docker-compose.override.yml`
next to the VPS production Compose file (git-ignored). Install
`server/staging/proxy.caddy` as `/srv/meabeclick-staging/proxy/staging.caddy`.
In the same private directory, create `users` with one
`operator <bcrypt-hash>` line. Generate a dedicated staging proxy password
stored in `/srv/meabeclick-staging/proxy-password` (mode 0600) and hash it with
Caddy's `hash-password` command. Keep the cleartext password out of deployment
files and Git.

Install `server/staging/https.compose.yml` next to the staging Compose file,
then run the staging deployment to apply the HTTPS origin and bridge. Apply
the production Caddy Compose override after validating both configurations.
When `https.compose.yml` is present, `/srv/meabeclick-staging/deploy.sh`
automatically verifies the live HTTPS route after the container probe:
unauthenticated requests to `/api/me`, `/booking`, and `/api/login` receive `401`
with a `WWW-Authenticate: Basic` challenge, authenticated `/booking` returns
`200` with `noindex` and `no-store`, and authenticated tutor login + `/api/me`
over HTTPS confirms `x-meabeclick-release` matches the deployed commit and digest.
The Google OAuth redirect URI for the staging project is
`https://staging.meabeclick.com/auth/google/callback`. The ingress bridge handles local proxy traffic.

### Staging Google lessons

Install `learning.compose.yml` and `learning-squid.conf` from `server/staging/`
alongside the staging Compose file. Before deploying, pull the exact Squid image
digest named in the overlay. The deploy script loads the learning overlay when
both it and the HTTPS overlay are installed. The app uses the internal client
bridge. Only the proxy has an outbound bridge and its ACL permits HTTPS CONNECT
to the listed Google and lesson-authoring hosts, and CONNECT to `smtp.gmail.com`
port 465 for mail. Set `GMAIL_USER` and `GMAIL_APP_PASSWORD` in `staging.env` to
send booking mail; the overlay's `SMTP_PROXY` routes it through the proxy. After
changing `learning-squid.conf`, restart the proxy container: the file is a
single-file bind mount, so a replaced file is not seen by `squid -k reconfigure`.

Use a private staging Drive folder, a staging-owned workspace configuration and
a web OAuth client from `meabeclick-stage` with the redirect URI above.
Set `LEARNING_GOOGLE_CLIENT_ID`, `LEARNING_GOOGLE_CLIENT_SECRET`,
`LEARNING_GOOGLE_WORKSPACE_FILE`, a fresh 64-hex-character
`LEARNING_GOOGLE_TOKEN_KEY` and a dedicated `CRON_KEY` in `staging.env`.
Keep the workspace file inside the staging data volume, readable by the app
user, with mode 0600. Recreate the staging app to apply changes.
Sign in as the staging tutor, open `/app/library/connection`, authorize the
workspace owner, select the staging learning folder and enable automatic sync.
Provision the author login in the staging container's own `CODEX_HOME` before
enabling lesson authoring.

Install the two `meabeclick-staging-learning-sync.*` units in
`/etc/systemd/system/`, run `systemctl daemon-reload` and enable the timer
with `systemctl enable --now meabeclick-staging-learning-sync.timer`.
The timer calls the staging container's sync endpoint every five minutes.
A successful timer invocation verifies the HTTP call. To verify the lesson
workflow, book a synthetic lesson, inspect the generated Slides and homework
Doc, approve the bundle in its staging Sheet, and check release, student and
parent access, and the tutor's filed Slides version.

## Deploy

CI (`.github/workflows/deploy.yml`) runs code checks (`verify-code`),
impact-selected Playwright suites (`verify-ui`) and Next runtime parity
(`verify-next`) in parallel. On `main`, `verify-code` and `verify-next` do not
repeat tests that a pull request run already passed on exactly the same files
(`scripts/tested-tree.sh`); `verify-ui` still runs every journey there. CI
cancels superseded PR runs. Once all three pass,
the required `build` job builds and boots the `next-app` image in an isolated
container. The image smoke
check signs in as a synthetic tutor, books a synthetic lesson and verifies that
the native preparation job stays private. The container uses scratch data, a
loopback calendar feed and no external network.

Only a successful `main` run publishes that same image to GHCR, tagged with
the commit SHA and `latest`, then deploys and verifies that exact digest in the
`staging` environment (`https://staging.meabeclick.com`). The staging job
records the commit and digest in its run summary and uploads a staging receipt.
After live acceptance and authorization, promote the accepted digest using
the staging workflow run ID and the digest from that run:

```bash
gh workflow run deploy.yml --ref main \
  -f staging_run_id=<run-id> -f staging_digest=<sha256-digest>
```

The promotion run verifies the receipt against current `main`, deploys the
recorded image by digest, and checks `https://meabeclick.com` after rollout.
If `main` moves before promotion, accept its staged release first.

### Unified Next cutover on Hostinger

Before dispatching the authorized promotion, record the active application
digest and the mounted Caddy preview snippet. The old preview matcher in
`/srv/meabeclick-frontend/next-frontend.caddy` intercepts `/_next/*` and
selected application pages. After live staging approval, move the snippet to
a filename outside the `*.caddy` include and retain it for rollback. Validate
and reload Caddy before dispatching promotion:

```bash
docker exec mea-beclick-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker exec mea-beclick-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Check the active Caddy HTTP routes for `meabeclick.com` and confirm the
`frontend:3001` upstream is absent before dispatching. The existing app
serves those routes during the switch. After promotion, CI checks public
booking and fetches Next JavaScript and CSS from the booking response through
Caddy. For rollback, restore the recorded app digest and preview snippet and
validate and reload Caddy again. Keep the preview app available during the
rollback window if the recorded configuration uses it.

To run the image check locally, use `bash scripts/smoke-release-image.sh IMAGE`
with an image already built or loaded in Docker.

The production promotion triggers the SSH step, which connects to the VPS as
`meabeclick`. That SSH key is forced (via `command=` in `meabeclick`'s
`~/.ssh/authorized_keys`) to run exactly one command server-side and
nothing else, so a leaked key can only trigger a redeploy of this repo — it
can't open a shell. **The actual command CI's SSH client sends is ignored**;
only the forced command matters.

### Manual VPS steps — all done

One-time, on-the-box setup. Recorded because each one breaks the pipeline
silently when missing — no error surfaces in CI or in the workflow run — and
because a rebuilt box needs all three again.

**0. `codex-home/` created and authenticated.** ✅ See "Lesson-generation
credentials" above. Until this exists the site serves and books normally;
only lesson generation and the question box fail, and boot now says which.

**1. The VPS is authenticated to GHCR.** ✅ `docker compose pull app` needs
read access, and the package is private, so an unauthenticated pull 401s.
As the `meabeclick` user, once:

```bash
docker login ghcr.io -u <your-github-username>
# password: a GitHub personal access token (CLASSIC — GitHub Packages does
# not accept fine-grained tokens) with ONLY the read:packages scope.
```

The credential lands unencrypted in `~/.docker/config.json`, which is why the
token is scoped to reading packages and nothing else: a leak of it exposes
the container images and no more.

**Watch the expiry.** A classic PAT with a 90-day life stops every deploy on
day 91, and the failure reads as a registry problem rather than an expired
token. Either set no expiration or diary the renewal.

**2. The deploy runs CI's exact staging-verified image instead of rebuilding.** ✅
Install `server/deploy-production.sh` as `/usr/local/sbin/meabeclick-production-deploy`
(root-owned, mode `0755`). Provision a dedicated SSH keypair stored only in the
GitHub `production` environment secret `PRODUCTION_DEPLOY_SSH_KEY`, and authorize
its public key in `meabeclick`'s `~/.ssh/authorized_keys` as:

```text
restrict,command="/usr/local/sbin/meabeclick-production-deploy" ssh-ed25519 <production-public-key>
```

Using a dedicated `PRODUCTION_DEPLOY_SSH_KEY` (and retiring the legacy
`DEPLOY_SSH_KEY` entry on the VPS) makes activation fail closed: an un-migrated
host rejects the connection rather than running an old unpinned forced command.

CI pipes the commit SHA and staging-verified `sha256` digest on stdin. Under an
exclusive lock, the script checks `origin/main`, fast-forwards strictly to that
commit (`git merge --ff-only "$commit"`), pulls the verified digest and commit
tag and confirms their image IDs match, pins the effective Compose `app` image
to the verified immutable digest (verified via `docker compose config` before
startup so a host-local `docker-compose.override.yml` cannot substitute another
image), starts Compose with `--pull never`, and verifies both the running
container image ID and loopback readiness before reporting success.

A backup of the previous file is kept alongside it as
`authorized_keys.bak-<timestamp>`.

**When `main`'s history is rewritten, the box needs one manual reset.**
`--ff-only` is doing its job when it refuses a rewritten history — it cannot
tell a purge from an accident, and it should not guess. It fails with
`fatal: Not possible to fast-forward, aborting.`, which the deploy workflow
now recognises and reports as such instead of retrying it as a network
fault. The fix, once, as `meabeclick`:

```
sudo -u meabeclick git -C /home/meabeclick/mea-beclick fetch origin
sudo -u meabeclick git -C /home/meabeclick/mea-beclick reset --hard origin/main
```

Run it **as `meabeclick`**, not as root. `ssh mea` lands you on root, and
root in that directory gets `fatal: detected dubious ownership` — which git
is right about. The tempting fix, adding a `safe.directory` exception, would
work once and leave root-owned objects in a tree the deploy user has to
write to afterwards. Dropping to the owner costs nothing and leaves nothing.

The box has no local commits — it only ever reads — so the reset discards
nothing. After it, deploys fast-forward normally again. This happened on
2026-09-22, when student records were purged from history.

### Rollback

Select and re-pull a previous tag — every image is tagged with its full commit
SHA, so any past build stays addressable in GHCR. This deliberately leaves the
checkout on `main`; the next forced-command deploy advances the image to that
checkout's SHA again.

```bash
export APP_TAG=<previous-sha>
docker pull ghcr.io/its-nix/meabeclick:$APP_TAG
docker compose up -d --no-build
```

(`<previous-sha>` is a full commit SHA from `git log` — GitHub Actions'
run history for `deploy.yml` also lists which SHA each successful build
pushed.)

## Backups

A `systemd --user` timer runs `server/backup-db.sh` daily, keeping 14 days in
`~/backups` (override with `BACKUP_DIR`). Install once:

```bash
cp server/meabeclick-backup.service server/meabeclick-backup.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now meabeclick-backup.timer
```

By hand: `bash server/backup-db.sh`.

Each run produces two files:

| file | holds |
|---|---|
| `results-<date>.db` | the database, via `sqlite3 .backup` (a consistent snapshot of a live file, which `cp` is not) |
| `files-<date>.tar.gz` | `portal/`, `lessons/`, `drafts/` |

### Why both, and what a drill proved

Until 2026-09-08 this backed up `results.db` alone, and a restore drill
showed what that was worth. The database came back perfectly — integrity
`ok`, zero foreign-key violations, every row count matching live — and a
legitimately authorised student's board answered **HTTP 500**, because
`/api/portal/[code]` reads a per-student JSON file that had never been in a
backup. The database records that a student exists; the portal file is what
they see. `drafts/` is worse still: lessons held for review exist nowhere
else at all.

Re-run with both files, the same board answers 200 and serves its content.

Backups also moved out of `data/backups`. They used to sit inside the
directory being backed up, on the same volume, inside the container's own
writable mount — so a bad cutover, an `rm -rf data`, or the app itself could
take the backups with the original. Old copies under `data/backups` are left
alone; delete them once you are happy with `~/backups`.

### Restoring

`server/restore-db.sh` restores into an isolated directory and checks it. It
**never writes to `./data`**, and it refuses a target that is `./data`, the
repo root, anything else inside the repo (the one exception is
`./restore-drill`), `/`, `$HOME`, the backup directory, or anything inside
`./data` (including a symlink that resolves there) before it deletes
anything. Promoting a verified restore into production is a separate,
deliberate act, because overwriting live student records is the mistake
this exists to prevent.

```bash
bash server/restore-db.sh                    # newest -> ./restore-drill
bash server/restore-db.sh 2026-09-08 /tmp/r  # a specific day, elsewhere
```

It unpacks the database and the files archive into a scratch directory
beside the target, runs `integrity_check` and `foreign_key_check` there,
and replaces the previous restore only after that. It fails unless
`integrity_check` is exactly `ok`. A corrupt database or archive leaves
any previous restore in place. Restore requires `python3` (standard library
only) to validate archive members before extraction and the extracted tree
before swapping. Only regular files and directories under `portal/`,
`games-data/`, `lessons/`, and `drafts/` are accepted; all symbolic/hard
links, special files, absolute/traversing paths, and unknown roots fail
closed. Root `results.db` and `results.db-*` regular files remain excluded
so the archive cannot replace the checked database. The archive is copied
into private scratch space so validation and extraction use the same copy.
The checkout boundary uses its physical path even when invoked through a
symlink. A missing files archive still prints a warning and continues. It prints counts only (never records), and finishes
by printing the `docker run` that smoke-tests the restore on port 3100
without touching the live stack.

**Run it after any change to what gets backed up, and before any cutover.** A
backup nobody has restored is a hope, not a backup.

### Measured, 2026-09-18 — restored from Drive

The half that had never been done. `server/drive/fetch-backup.mjs` pulled
that morning's backup **back out of Google Drive**, `restore-db.sh` restored
it into a scratch directory, and it was booted on port 3101 against the
image production was running. Production was untouched; the copy, the
container and the downloaded bytes were deleted afterwards.

| | |
|---|---|
| Source | Google Drive, not the local backup |
| `foreign_key_check` | 0 violations |
| File state | portal 6, lessons 3, drafts 1 |
| Boot | clean |
| Portal board for a restored student | **HTTP 200**, name present, 4 homework entries, 5 games |

So "rebuild the box, restore from Drive, carry on" is now a measurement
rather than a claim.

**What it took to get there.** The off-box copy was write-only: the
uploader could put a backup on Drive and nothing in the tree could take one
back. `downloadFile` and `fetch-backup.mjs` are that missing half.

Two traps worth knowing, both of which cost time here:

1. `readConfig()` returns `{ cfg, missing }`. Passing the wrapper straight
   to `accessToken()` sends three undefined credentials, and Google answers
   **401** — indistinguishable from a revoked refresh token. The nightly
   upload was working the whole time.
2. The drill's own smoke-test command used to print
   `ghcr.io/lior-nis/meabeclick:latest`. On a box deployed by commit sha
   for months, `:latest` is whatever was cached long ago — testing a fresh
   restore against ancient code proves nothing. It now reuses the tag
   production is running.

**Still unproven:** every drill so far has run on the same box. Restoring
onto genuinely fresh hardware is the only thing that proves the VPS is
disposable rather than merely backed up.

### Measured, 2026-09-16

A full drill on the live box, restoring that morning's backup into
`/tmp/restore-drill-verify` and booting it on port 3100 against the image
production was running. Production was never touched, and the restored copy
and its container were deleted afterwards.

| | |
|---|---|
| Backup age when restored | under 9 hours (timer fires 00:00; drill ran ~08:50) |
| **RPO** | 24 hours — one backup a day, so up to a day of writes is at risk |
| **RTO** | about 4 minutes of commands, plus the two fixes below |
| `integrity_check` | ok |
| `foreign_key_check` | 0 violations |
| File state restored | portal 6, lessons 3, drafts 1 |
| Boot | clean, after the two fixes |
| Portal board for a restored student | **HTTP 200**, name present, 4 homework entries, 5 games |
| `/api/students` | 200 (`/api/results` no longer exists; results are recorded by `/api/student-games/[bookingId]`, which needs a student session) |

The database and the file state both came back, and the 2026-09-08 failure
mode — a restored student whose board answered 500 — did not recur.

**Two defects in this runbook, found by running it and fixed in the same
change.** Both stopped the documented smoke test before it could start, which
is exactly how a restore procedure rots: it is written once and never
executed.

1. The printed `docker run` omitted `CALENDAR_ID`, which `boot-checks.ts`
   requires, so the drill container refused to start.
2. A restored `data/` carries the restoring user's ownership, but the
   container runs as uid 1000 and boot-checks demands DATA_DIR be
   **writable**. Production gets this from the setgid arrangement described
   above; a restore does not inherit it.

**Still unproven:** the Google Drive copy has not been restored from — this
drill used the local backup on the same box. A drill that rebuilds from Drive
onto a fresh box is what would actually prove the VPS is disposable.

### Measured, 2026-09-08

- **RPO — up to 24h.** The timer is daily at 00:00 UTC, so a failure at 23:00
  loses the day's writes.
- **RTO — seconds for the data.** Copy plus integrity check measured 21ms on
  a 160KB database; realistic recovery is dominated by provisioning a host,
  not by the restore.
- **Off-box copy: Google Drive**, owned by `mea.beclick@gmail.com`. See
  below. Until it is switched on, both files sit on the same VPS as the
  original and losing the box loses the backups.

### Off-box backups (Google Drive)

Backups upload to Drive at the end of every run, so the VPS becomes
disposable: rebuild the box, restore from Drive, carry on.

**Not the Calendar service account.** A service account has no Drive storage
quota and cannot own files — Google's guidance is a shared drive or OAuth on
behalf of a user, and a shared drive needs Workspace, which a
`@gmail.com` account is not. A service-account upload fails with 403
`storageQuotaExceeded` even into a folder shared with it, because what it
lacks is ownership, not permission. So this authenticates as the business
account itself, and the backups are owned by it — visible in its own Drive,
restorable by a human with no code at all.

Scope is `drive.file`: only files this app creates. It cannot read the rest
of that Drive, so a leaked refresh token exposes the backups it made and
nothing else.

**Setup, once.** Sign into the console as `mea.beclick@gmail.com` throughout
— the account that consents is the account that owns the backups.

1. **Project.** The backup client was in fact created in
   `plenary-network-508021-v7` (its client ID starts `770340101391-`), not
   in the Calendar service account's `zeta-instrument-492312-k7`, which is
   not under `mea.beclick@gmail.com` (checked 2026-10-16). New Google pieces
   go in `meabeclick-site`, owned by `mea.beclick@gmail.com`; see "Tutor Meet
   rooms" below.

2. **Enable the Drive API.** APIs & Services → Library → "Google Drive API"
   → Enable.

3. **OAuth consent screen.** APIs & Services → OAuth consent screen.
   - User type **External** — the only option for a `@gmail.com` account.
   - App name, support email, developer email. Nothing else is required.
   - Scopes: leave empty. The scope is requested at run time, and adding it
     here only affects the verification path.

4. **Publish it.** On the same screen, set publishing status to
   **In production**.

   This step is not optional and it is easy to skip. While the app is in
   **Testing**, Google expires refresh tokens after **seven days** — the
   backups would upload for a week and then stop, quietly, with a 401 in a
   log nobody reads. Publishing does not trigger a verification review here
   because `drive.file` is a non-sensitive scope: it grants access only to
   files this app itself creates.

5. **Create the client.** Credentials → Create credentials → OAuth client ID
   → **Desktop app**. Copy the client ID and secret.

   No redirect URI to fill in: a Desktop client accepts any port on
   `127.0.0.1`, which is what the next step uses.

6. **Consent, once**, on any machine with a browser:

   ```bash
   node server/drive/authorize.mjs <client-id> <client-secret>
   ```

   It opens a local listener, prints a URL, and captures the result when the
   browser returns — there is no code to copy. (Google blocked the
   copy-and-paste "out-of-band" flow in January 2023; anything still
   describing that will fail with `invalid_request`.)

   It prints the three values for `.env` on the VPS — chmod 600, never
   committed.

7. **Run it.** `bash server/backup-db.sh` uploads and prints the folder id.
   Setting `DRIVE_BACKUP_FOLDER_ID` to that skips a lookup on later runs.

To revoke later: myaccount.google.com/permissions, as
`mea.beclick@gmail.com`. Backups already in Drive are unaffected — they are
owned by the account, not by the app.

Retention matches the local copy: anything older than `BACKUP_KEEP_DAYS`
(default 14) is pruned, and only **after** a successful upload, so a failed
run never leaves Drive emptier than it found it.

**It cannot fail the nightly job.** With no credentials configured it says so
and exits 0; if Drive is down or the token is revoked it says that and exits
0. The local backup has already succeeded by then, and a Drive outage marking
the job failed would only train everyone to ignore it.

### Tutor Meet rooms (setup links)

A tutor connects their own Google Meet room from a setup link the dashboard
mints ("מורים" card → "שליחת קישור הגדרה"). They sign in with Google once.
The app creates a knock-only room *as the tutor* and saves it as
`teachers.meet_url`, then revokes the permission. Nothing Google-side is
stored. See `docs/superpowers/specs/2026-10-16-tutor-meet-setup-design.md`.

**Setup, once**, signed into the console as `mea.beclick@gmail.com`, in its
project `meabeclick-site` (done 2026-10-16):

1. APIs & Services → Library → **Google Meet REST API** → Enable.
2. Google Auth Platform: Audience **External**, app name "מאה בקליק", support
   and contact email `mea.beclick@gmail.com`, then Audience → **Publish app**
   (In production), so tutors need not be listed as test users. Leave Data
   Access empty: the scope is requested at run time.
3. Credentials → Create credentials → OAuth client ID → **Web application**.
   - Authorized redirect URI: `https://meabeclick.com/app/tutor-setup/callback`
     (`SITE_URL` + `/app/tutor-setup/callback`, exactly).
   - If the console asks for it, add `meabeclick.com` under the consent
     screen's Authorized domains.
4. Put the client's two values in `.env` (chmod 600, never committed):

   ```
   GOOGLE_WEB_CLIENT_ID=…
   GOOGLE_WEB_CLIENT_SECRET=…
   ```

   Recreate the container so it reads them (see Deploy).

Unset, the feature is off: the dashboard card says so and offers no link.
The scope `meetings.space.created` is *sensitive*. Until Google verifies
the app, a tutor sees an "unverified app" screen once, and the setup page
tells them how to pass it.

### Google sign-in

Google login is separate from Meet setup: it requests only `openid email profile`.
Use an OAuth **Web application** client. Register the exact redirect URI
`https://meabeclick.com/auth/google/callback` (or `SITE_URL` plus that path).
For localhost, register the exact local callback separately. The browser must
use the same origin as `SITE_URL` so the OAuth browser-binding cookie returns.
Caddy redirects `www.meabeclick.com` to the canonical `meabeclick.com` origin;
the Compose Caddy configuration-revision label recreates the proxy on this
release so that the new redirect takes effect without a separate SSH step.

Set these server-side values in the existing `.env` (never commit secrets):

```
GOOGLE_LOGIN_CLIENT_ID=…
GOOGLE_LOGIN_CLIENT_SECRET=…
GOOGLE_TUTOR_EMAILS=approved-tutor@gmail.com,another-approved-tutor@gmail.com
```

The approved deployment settings in `src/lib/server/google-login-settings.ts`
reuse `GOOGLE_WEB_CLIENT_ID` and `GOOGLE_WEB_CLIENT_SECRET`; the login callback
was registered before enabling that setting. Keep its Meet callback registered.
Setting either dedicated `GOOGLE_LOGIN_*` variable requires both to be present;
a partial dedicated pair stays disabled rather than mixing clients. Prefer a dedicated basic-sign-in client/project if the existing
project still shows Meet's sensitive-scope verification screen. Publish the OAuth
consent app for real users, rather than leaving it limited to test users.

The default tutor allowlist is exactly `nikates2929@gmail.com` and
`lior3226@gmail.com`, as approved for this deployment. `GOOGLE_TUTOR_EMAILS`
can override it; an explicit empty value disables Google on `/login`.
Migration 059 assigns ownership to the lowest-ID active teacher. If the roster has no active teachers, it creates a new
owner named מנהל המערכת with no linked Google email and keeps inactive staff disabled. Existing dashboard
sessions require a fresh login. Use `ADMIN_PASSWORD` to sign in as the owner and
set each teacher's Google email under **מורים → הגדרות הזמנה**. The address must
also appear on the allowlist. Active tutors see assigned students and their own
enrollments and bookings. An unassigned tutor starts with an empty roster.
Disabling a teacher invalidates their current session. Rotate the password if it was shared with tutors. Family Google login is hidden
until a complete dedicated or approved reused client configuration is present; email and student codes still work.
No Google API permissions, refresh tokens, or WhatsApp API credentials are needed.
The WhatsApp action opens a prepared message for the parent to send.

Migration 037 adds Google subject mappings, expiring OAuth transactions, and paired
invitation IDs. Existing family sessions and links remain valid. New student links
last 48 hours; codes remain 15 minutes. Reissuing supersedes unused invitations;
accepting either channel consumes its companion. Chat previews never accept them.

Use the existing commit-specific deployment process above when enabling the
configuration. Verify a real Google account on mobile Safari/Chrome, an invited
child, and an independent learner after configuration. Automated checks use a
local fake Google that signs real test JWTs and serves its own JWKS; production
has no fake-provider or token-verification bypass.

### Vision metrics

`scripts/vision-metrics.mjs` prints active students, the lesson automation
funnel, last month's revenue, plan mix and the booking funnel. Lesson automation
uses non-cancelled bookings that ended in the last 30 days. It counts completed
native drafts with slides and homework, tutor approval of the homework version,
and homework published to the student. Publication history captures manual Sheet
approvals and retains deliveries whose access was later withdrawn. The headline
uses delivered homework / lessons taught because SQLite
lacks a complete edit history for the generated bundle. Untouched is shown as
`n/a` (`null` in JSON). The report also counts taught bookings whose native
job recorded that authoring was disabled.

The script is read-only and can be piped into the production container.

    ssh mea 'docker exec -i $(docker ps -qf name=mea-beclick-app) node --input-type=module -' < scripts/vision-metrics.mjs

### Clearing a booking file

When a family asks to delete a file they attached to a booking, delete it in Drive first and empty it from the trash. Then clear its `booking_files` row, so no tutor page, email or brief keeps a dead link. The script imports nothing from `src/`, so it can be piped into the production container. Without `--yes` it only shows the row.

    ssh mea 'docker exec -i $(docker ps -qf name=mea-beclick-app) node --input-type=module - <Drive link or file id>' < scripts/clear-booking-file.mjs
    ssh mea 'docker exec -i $(docker ps -qf name=mea-beclick-app) node --input-type=module - <Drive link or file id> --yes' < scripts/clear-booking-file.mjs

### Skills covered (weekly, for Growth)

`scripts/skills-covered.mjs` counts the skills marked covered (`plan_events`
rows of type `covered`, written when a lesson report is filed or a skill is
marked «נלמד» by hand) in the last `--days` (default 7). A mark made when a
report is filed is dated by when the report was filed, not when the lesson
happened. `--by topic` (the default) groups those marks by the topic each
skill belongs to, and `--min-students` (default 2) is distinct students of
that topic, so a topic taught to two students through different skills
counts. `--by skill` groups by the template's skill key instead, and the
threshold is per skill. It prints topic titles — and, in skill mode, skill
names — with counts, never a student name or id. Read-only, not shipped in
the image:

    ssh mea 'docker exec -i $(docker ps -qf name=mea-beclick-app) node --input-type=module - --days 7 --by topic --json' < scripts/skills-covered.mjs

### Ops alert channels

Every daily check (`/api/health/ops`) and the host-side alert share one set of channels.

**Where it goes.** Every configured ops channel gets the one message:

- **New setups:** `OPS_DISCORD_WEBHOOK_URL`, an incoming webhook for the
  private Nix alerts **text channel**. Save the canonical
  `https://discord.com/api/webhooks/<id>/<token>` URL without query parameters.
  The app and host fallback wait for Discord's send confirmation and disable
  mentions. The app caps long summaries at 2,000 characters.
  The webhook is a credential; never put it in a task, shell argument or log.
- `OPS_SLACK_WEBHOOK_URL`: a Slack Incoming Webhook into `#meabeclick`
  retained for existing installations. Do not set up retired chat integrations.
  The URL is the
  credential: it is never logged or returned.
- `OPS_CALLMEBOT_PHONE` + `OPS_CALLMEBOT_API_KEY`: optional WhatsApp via
  CallMeBot. It is an unofficial, free, personal-use bot that WhatsApp
  periodically restricts, so expect outages. Use a personal number, not the
  WhatsApp Business one families know.

`OPS_ALERT_EMAIL` adds one approved mailbox through the app's existing
`GMAIL_USER` / `GMAIL_APP_PASSWORD` transport. It must be a single ordinary
address (no display name or recipient list); no recipient is defaulted.
It receives the same existing ops summary, with escaped HTML, without adding
learner data. Responses/logs label it `email (OPS_ALERT_EMAIL)` and use a
fixed send-error message, never the recipient or SMTP error body.

With no ops channel it falls back to the tutor's `CALLMEBOT_*` channel.
With nothing at all, a half-set pair, an invalid webhook/address, or email
without Gmail credentials, it answers 503 (even on a healthy day).
If any configured channel can't be reached it answers 502. Either way the
unit fails (`systemctl --user --failed`), so the check is never silently
mute. A failure of the unit (503/502, or the app not answering) also
triggers the host-side alert below.

### Ops health (daily)

`meabeclick-ops-health.timer` runs every morning at 08:00 Israel time and
`POST`s `/api/health/ops` (cron key). Channels and rules are in
`src/lib/server/ops-alert.ts`: **one**
message when anything failed, nothing on a healthy day, 503 with no
channel, 502 when a channel refused. Everything it does is read-only.

| check | what fails it |
|---|---|
| uptime | `SITE_URL` (the public site, through DNS, Caddy and TLS) not answering 2xx within 15s, or its TLS certificate under 14 days from expiry (Caddy renews at 30, so it has stopped) |
| backups | on Drive (the off-box copy; same `GOOGLE_OAUTH_*` login the uploader uses): the newest `results-<date>.db` older than 26 hours or empty, or no `files-<date>.tar.gz` beside it. No Drive login, a revoked token or no backup folder is a failure too: the nightly job is built never to fail on Drive, so this is where that shows up |
| mail | the Gmail credentials refused at SMTP login (nodemailer `verify`; nothing is sent), or not set |
| calendar | any unresolved `calendar_failures` row (reported every morning until it is marked resolved on the dashboard, by booking id and lesson time, never by family name); the calendar robot unable to sign in; or unable to see an active tutor's lesson calendar (`events.list`, one row) |

To look without sending:

    curl -sS -H "X-Cron-Key: $CRON_KEY" http://127.0.0.1:3000/api/health/ops

For a scoped observer, `GET /api/health/ops` also accepts
`X-Ops-Observer-Key` against `OPS_OBSERVER_KEY`. This returns **only** `runtime`,
without live probes or channel configuration. Configure it independently of
`CRON_KEY`; the observer GET refuses a key equal to the cron key. The observer
key cannot authorize POST or other timer routes. No credential is provisioned
by this source change. Keep the cron key private to existing timer callers.
Both GET responses use `Cache-Control: no-store`.

The runtime projection accepts only a full 40-character lowercase build SHA,
the application's exact GHCR image repository with a full SHA256 digest, and
the HTTP(S) site origin (credentials, path, query and fragment removed).
Missing identities remain null. Worker `lastQueueRequestedAt` values record
process-local timer queue requests, including disabled/busy workers; they do
not prove completion or progress. Unavailable queue counts are null, with
`available=false`, rather than an empty queue.

#### Marketing status mount contract (requires deployment)

The existing content worker exports only `checked_at`, fixed `status`, nullable
`ready`, and allowlisted `blocker_codes` into a dedicated directory. It writes
via a temporary file and atomic rename on each existing heartbeat; no new
scheduler is added. Error messages, configuration, feedback and credentials
stay in the private worker state. Unknown blocker codes become `unknown`.

The heartbeat is opt-in. This change adds the producer and reader code.
The checked-in Compose files still need a separate host-wiring change before
either deployment can use the heartbeat. That rollout needs these steps:

1. Create `/home/meabeclick/content-machine/health` as a **dedicated empty real
   directory**, owned by worker UID/GID 1002, mode 0755. Do not symlink or bind
   it to `state`, `secrets`, or the knowledge volume.
2. Configure the worker Compose file to bind `./health` read-write at
   `/run/content-machine-health` and set `CONTENT_MACHINE_HEALTH_DIR`. The worker writes
   the single sanitized `worker-health.json` mode 0644.
3. Configure production and staging Compose to bind the **directory** read-only at the same
   path. `CONTENT_MACHINE_HEALTH_HOST_DIR` can select that dedicated host
   directory when the topology differs; both consumers must select the same
   export as the producer. `create_host_path: false` intentionally refuses a
   missing path. Never mount a single file: atomic rename replaces its inode.
4. Recreate the existing containers through the approved deployment process,
   using the intended source/image identity; do not start another worker.
   An existing running container cannot acquire a new bind mount in place.
5. Verify a fresh observer GET reports the producer's current heartbeat and
   that the app mount is read-only. The reader opens only the dedicated export,
   refuses symlinks/non-files, reads at most 4097 bytes (4096-byte JSON limit),
   validates the root, and returns fixed `unavailable` for missing/malformed
   files or invalid/future timestamps. After 3900 seconds the observation is
   historical: `healthy=false`, `ready=null`. A running heartbeat has unknown
   readiness until a completed tick reports it.

Live verification requires the host-wiring change, observer credentials, and an
authorized deployment. The observer currently reports the staging image digest.
Production reports `null` until the host rollout passes the verified production
digest into the app environment. The canonical Hermes dispatcher remains unresolved.

**When the app itself is down** it cannot send anything, so both health
units carry `OnFailure=meabeclick-health-alert@%n.service`. That runs
`server/health-alert.sh` on the host, which sends one message through the
same `OPS_DISCORD_WEBHOOK_URL` / existing `OPS_SLACK_WEBHOOK_URL` /
`OPS_CALLMEBOT_*` (read by name from `.env`;
the webhook goes to curl on stdin, not argv) with the failed unit's last log
lines. At most one per hour, so two units failing together is one message.
If it cannot send either, it fails itself and says so in the journal.

### Completing email alert activation

After independent review, as the existing `meabeclick` service user in
`/home/meabeclick/mea-beclick`:

1. Edit the private `.env` to set `OPS_ALERT_EMAIL=<approved-owner-address>`
   to the address approved for this rollout. Keep the existing `GMAIL_USER`,
   `GMAIL_APP_PASSWORD`, `CRON_KEY` and `.cron-key.env`; no new credentials,
   provider, timer or framework is needed. Do not print the environment or
   copy the address into source control. Every configured ops channel gets
   the summary; an invalid channel still fails the whole run.
2. Promote the reviewed commit and staging-verified image digest through
   the existing production deploy workflow (`server/deploy-production.sh`).
   It recreates the existing Node app container with `.env`, pins the image
   to the verified digest and checks readiness. Editing `.env` or merely
   restarting the old container does not activate the new environment.
3. From the host, inspect configuration through the existing cron auth
   **inside the running container**, without printing credentials or the
   recipient (the observer key cannot inspect channels):

   ```bash
   docker exec -i mea-beclick-app-1 node --input-type=module - <<'JS'
   const response = await fetch('http://127.0.0.1:3000/api/health/ops', {
     headers: { 'X-Cron-Key': process.env.CRON_KEY },
   });
   const body = await response.json();
   console.log({ status: response.status, ok: body.ok,
     alertChannels: body.alertChannels, alertChannelProblem: body.alertChannelProblem });
   if (!response.ok || !body.alertChannels?.includes('email (OPS_ALERT_EMAIL)')) process.exitCode = 1;
   JS
   ```

4. Confirm the existing `meabeclick-ops-health.timer` is active. A normal
   POST via `systemctl --user start meabeclick-ops-health.service` uses the
   existing cron-key file: healthy is 200 with no email; missing/invalid
   config is 503; a send failure is 502. Review the unit result without
   dumping environment values. A healthy POST alone does **not** prove
   notification delivery. Keep the audit open until an authorized failing
   check has produced the single summary and its arrival in the approved
   mailbox has been verified; do not break production probes to force it.

Email depends on the app and its Gmail transport. It cannot report an app
outage or broken Gmail transport independently. `server/health-alert.sh`
still supports only Discord/Slack/WhatsApp; retain an independently working
host channel if required. This change does not close that outage coverage gap.

### Completing Discord alert activation

After the Discord-support change is reviewed, merged and deployed:

1. Create an incoming webhook scoped to the private Nix alerts text channel
   and save it securely in the server's `.env` as `OPS_DISCORD_WEBHOOK_URL`.
   No bot or permission to read unrelated channels is required. Follow
   the pinned-image environment-rotation procedure above to recreate the app.
2. Install the generation/ops services and timers and the host alert service
   from that deployed version, as the `meabeclick` service user, then reload
   the user systemd manager. Enable both health timers.
3. Use the read-only GET probes above: they must list
   `discord (OPS_DISCORD_WEBHOOK_URL)` without revealing the URL. These probes
   do not send a message.
4. With approval for a real test notification, exercise the host alert once
   and confirm receipt in the private channel. Confirm the timers' next
   trigger and the successful service result before closing the activation task.

The protocol follows [Discord's Execute Webhook documentation](https://docs.discord.com/developers/resources/webhook#execute-webhook):
`wait=true` confirms persistence; `allowed_mentions` prevents unintended pings.

## Scheduling: the lesson-report prompt and the booking reminder

Two more `systemd --user` timers, the same shape as the backup timer above:

- `meabeclick-report-prompt.timer` — hourly, `POST /api/reports/prompt`
  (emails the tutor about lessons that finished without a report).
- `meabeclick-remind.timer` — Saturday, `GET /api/remind` (the WhatsApp
  reminder to update the calendar before the booking window opens). This
  route used to run on a Vercel cron and has had no caller at all since
  that cron was deleted — closed by this section.
- `meabeclick-remind-family.timer` — **hourly**, `GET /api/remind-family`
  (emails the FAMILY before a booked lesson). Note the recipient: the
  reminder above goes to the tutor, so until this existed the only people
  nobody reminded were the ones who have to show up.

  Hourly rather than daily because the window is "between 2 and 24 hours
  before the lesson", not an hour of the day — a family booking tomorrow
  morning at 9pm tonight still gets reminded. Running it often is free:
  `UNIQUE (booking_id, kind)` on `lesson_reminders` means a double fire
  sends once, and that constraint IS the idempotency guarantee rather than
  a check some caller has to remember.

- `meabeclick-central-drive-sync.timer` — **every five minutes**, `GET /api/central-drive-sync`, queues the global personal learning-store worker. It returns aggregate status promptly; work continues in the app. Consent and app startup also queue a run. Install/enable this unit alongside the others. Once central storage is activated, the old business-account `/api/drive-sync` stands down, including while paused or disconnected; business backups remain separate. See `docs/quality/google-learning-workspace.md`.

These endpoints are reachable from the internet and driven by a timer rather
than a person, so both check a shared secret, `CRON_KEY`, rather than a
session cookie (`src/lib/server/cron-auth.ts`; constant-time, and closed
when the key isn't configured — see `.env.example`). `CRON_KEY` lives in
`.env` too (see the secret-value listing near the top of this file) — the
app reads it from there. The two timers below do NOT read `.env`: they
point at a separate, dedicated `~/mea-beclick/.cron-key.env` holding only
`CRON_KEY=...`, not the app's full secret set. `EnvironmentFile=` puts
every name it loads somewhere `systemctl --user show <unit>` will print,
and a unit that only ever uses `CRON_KEY` has no reason to expose
`ADMIN_PASSWORD`, `SESSION_SECRET` or the Gmail credentials that way —
systemd's env-file parser also differs from dotenv's, so a value docker
accepts happily can make systemd silently skip a line in the full `.env`,
which reads here as an unexplained 401.

Keep both files' `CRON_KEY` in sync — same value, two files, on purpose:

```bash
grep ^CRON_KEY= .env | tee ~/mea-beclick/.cron-key.env
chmod 600 ~/mea-beclick/.cron-key.env
```

**Rotating the key means updating both files and restarting the app** (see
the `.env` section above) — the timers pick up `.cron-key.env` on their
next run automatically, but the app container itself only re-reads `.env`
when it is recreated.

Install once:

```bash
cp server/meabeclick-*.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now meabeclick-report-prompt.timer meabeclick-remind.timer meabeclick-remind-family.timer meabeclick-ops-health.timer meabeclick-central-drive-sync.timer
systemctl --user list-timers

```

The POST units include `Origin: https://meabeclick.com` for compatibility.
The inspected deployed CSRF check excludes `application/json`; a missing Origin
on these JSON timer requests was **not** established as a cause of the earlier
failures. The shared cron key still authorizes these calls. On staging, match
the Origin header to the staging origin before enabling the units.

**Retired units (2026-11-18).** The per-student Drive sync and the daily
generation health check no longer exist: their endpoints answer 404, so a timer
left running turns red and fires the host alert. On a host that still has them:

```bash
systemctl --user disable --now meabeclick-drive-sync.timer meabeclick-generation-health.timer
rm -f ~/.config/systemd/user/meabeclick-drive-sync.{service,timer} ~/.config/systemd/user/meabeclick-generation-health.{service,timer}
systemctl --user daemon-reload
```


## Not done yet

- NotebookLM browser automation
