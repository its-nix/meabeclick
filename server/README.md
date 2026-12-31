# Self-hosted server — Docker Compose

One Node process — the Next.js app in `frontend/` — serves the pages and the
server routes, in a container. Caddy (also containerized) terminates TLS and
reverse-proxies to it.

```
browser ──HTTPS──> Caddy container :443 ──> app container :3000 ──> SQLite
                   (auto TLS)                (this app)              (bind-mounted ./data)
```

The app image is built by CI (GitHub Actions) and pushed to GHCR — the VPS
pulls a pre-built, pre-tested image rather than building from source. See
**Deploy** below.

The move from the old site to this one is a one-time owner procedure:
[`docs/operations/2026-12-19-lean-loop-cutover-runbook.md`](../docs/operations/2026-12-19-lean-loop-cutover-runbook.md).

In the commands below, the app container is found by its Compose labels:

```bash
APP=$(docker ps -q --filter label=com.docker.compose.project=mea-beclick --filter label=com.docker.compose.service=app)
```

## Isolation

Runs under a dedicated `meabeclick` system user — not a personal/shared
account. That user's only jobs are: hold the git checkout, run
`docker compose`, and run the `systemd --user` timers.

## What runs on the server

One VPS runs everything (Lior, 2026-12-29): 2 processors, 8 GB of memory and
a 4 GB swap file (`/swapfile`).

- **The site:** the app and Caddy.
- **Umami** (`/srv/meabeclick-analytics`): visitor statistics, kept to try on
  the next products. The current site sends it nothing.
- **The lesson agent:** T3 Code and a small worker under their own user,
  `lessons`, with a 3 GB memory limit and no access to the site's data. Files and
  installer: [`lesson-agent/`](lesson-agent/); design:
  [the spec](../docs/superpowers/specs/2026-12-29-lesson-agent-design.md).
  - **On and off:** the same random key in the app's `.env` (`LESSON_AGENT_KEY`)
    and in `/home/lessons/private/site-key`. Without it nothing runs.
  - **Logs:** `/home/lessons/worker/worker.log`, ids only. Restart as `lessons`:
    `systemctl --user restart lesson-worker t3code`.
  - **Backup:** every night, one Git bundle per student, in Drive as
    `backups/lessons-<date>.tar`. Restore: untar, then
    `git clone s12.bundle s12`. On the server the history is in
    `private/git/s12.git`, away from the agent. The chat itself is only in T3 Code's database.
  - **Needs:** Ubuntu's `bubblewrap`, `poppler-utils` (PDF pages as pictures) and `/etc/apparmor.d/bwrap-userns-restrict`
    (from `apparmor-profiles`), `apps = false` in `~/.codex/config.toml`, and
    `"defaultThreadEnvMode": "local"` in `~/.t3/userdata/settings.json` (a thread the
    tutor opens then works in the student's folder, not in a copy).
  - **After updating Codex or T3 Code,** try the wall again (plan, task B1).
  - **To delete a student:** as `lessons`, `t3 project remove --force
    ~/students/s12`, then delete `~/students/s12`, `~/private/git/s12.git` and
    `~/tmp/s12`. Drive copies expire after 14 days.
  - **Lior's Mac opens this T3 Code over SSH** (Settings, Environments, Add
    environment, SSH, as `lessons`), because the server is signed in with the
    business account. The Mac's key is in `/home/lessons/.ssh/authorized_keys`,
    owned by root so the agent cannot change it. Delete that file to end the access.
  - **To remove it:** `loginctl disable-linger lessons`, then delete the user,
    `/etc/systemd/system/user-1003.slice.d`, `/etc/codex` and
    `/usr/local/sbin/{bwrap,git}`.
- **`content-machine-media`:** serves files that scheduled marketing posts may
  still use.

**Stopped on 2026-12-29, data kept:** Supercheck (`/opt/supercheck/deploy/docker`),
k3s, which only Supercheck used, and two leftover marketing test containers.
They held about 3 GB of memory. To bring Supercheck back, as root:

```bash
systemctl enable --now k3s
docker start $(docker ps -aq --filter label=com.docker.compose.project=supercheck)
```

**What checks the site now:** the server opens the public site in a real
browser every hour (`meabeclick-public-check`, below), and runs its own health
check every morning (**Ops health** below). GitHub runs the same public checks
from outside (`.github/workflows/reliability.yml`), but starts them only every
4 to 8 hours whatever the schedule says. That outside run is the only one that
notices when the whole server is down.

## Install (as the meabeclick user, once)

**This section is for a brand-new VPS.** A box that already runs the site
keeps its `data/`; on a replacement box, restore `data/meabeclick.db` from a
backup first (see **Backups**).

```bash
git clone https://github.com/its-nix/meabeclick.git ~/mea-beclick
cd ~/mea-beclick
```

`data/`, `codex-home/`, `service-account.json` and `.env` are gitignored, so
a fresh clone has none of them. Create `data/` and `codex-home/` **before the
first Compose start** — otherwise Docker creates the bind-mount sources
itself, root-owned, and the app container (which runs as uid 1000, the
`node` user) can't write to them:

```bash
mkdir -p data codex-home
# Own by uid 1000 (the container's `node` user) but KEEP the host group
# that owns the checkout — on the live VPS that is meabeclick (gid 1002) —
# so the meabeclick user can still read backups and run restore drills.
chown -R 1000:"$(stat -c %g .)" data codex-home
```

Put the calendar robot's key at `service-account.json` (mode 400), owned by
uid 1000 so the container can read it — see **The calendar robot** below.

Create `.env` (chmod 600) with secret values only — see **Environment**.
Create `.cron-key.env` (chmod 600) holding one line, `CRON_KEY=` with the
same value as in `.env`; the timers read only that file (see **Timers**).

Log in to GHCR and Codex once — see **Manual VPS steps** under Deploy and the
one-time `codex login` comment in `docker-compose.yml`.

After the first deploy, add the owner as the first tutor (Google sign-in is
allowed only for tutors in the database):

```bash
docker exec "$APP" node scripts/backend/add-tutor.mjs <email> "<name>" owner
```

## Environment

`.env` holds secret values only, and is read by the app container through
`env_file:`. Non-secret config — `NODE_ENV`, `PORT`, `SITE_URL`, `DATA_DIR`,
`CODEX_HOME` — is set in `docker-compose.yml` and must NOT be duplicated in
`.env`. List the names on the box without printing values:
`grep -oE '^[A-Z_]+=' .env | sort`.

| Name | Needed for |
|---|---|
| `CRON_KEY` | the `/cron/*` routes the timers call (`openssl rand -hex 32`) |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | every email: booking, sign-in links, reminders, alerts |
| `GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET` (or `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_WEB_CLIENT_SECRET`) | Google sign-in, redirect URI `https://meabeclick.com/signin/google/callback` |
| `DRIVE_GOOGLE_CLIENT_ID`, `DRIVE_GOOGLE_CLIENT_SECRET` (or `LEARNING_GOOGLE_CLIENT_ID`, `LEARNING_GOOGLE_CLIENT_SECRET`) | the owner's Drive connection, redirect URI `https://meabeclick.com/tutor/drive/callback` |
| `DRIVE_TOKEN_KEY` (or `LEARNING_GOOGLE_TOKEN_KEY`) | encrypting the stored Drive token: 64 hex characters (`openssl rand -hex 32`) |
| `GOOGLE_SERVICE_ACCOUNT_KEY_FILE` (`/app/service-account.json`), or `GOOGLE_SERVICE_ACCOUNT_KEY` with `GOOGLE_SERVICE_ACCOUNT_EMAIL` | the calendar robot |
| `PRACTICE_MODEL` | optional: the Codex model for games and homework |
| `CALLMEBOT_PHONE`, `CALLMEBOT_API_KEY` | optional: the weekly calendar reminder by WhatsApp to the tutor (email otherwise) |
| `BACKUP_DIR` | optional: where local backups go (default `data/backups`) |

Each tutor's lesson calendar, private iCal addresses and Meet
room are not in `.env`: they live on the tutor's row and are set on
`/tutor/calendar` (or with `scripts/backend/tutor-calendar.mjs`).

**Changing `.env` needs a recreate.** The app reads `process.env` once, at
container start. Recreate it on the image it is already running — never a
bare `docker compose up -d`. Paste the whole block: it runs in a subshell, so
a failed step stops it without closing your session.

```bash
(
  set -euo pipefail
  cd /home/meabeclick/mea-beclick
  image=$(docker inspect mea-beclick-app-1 --format '{{.Config.Image}}')
  pin=$(mktemp); trap 'rm -f "$pin"' EXIT
  printf 'services:\n  app:\n    image: %s\n' "$image" > "$pin"
  export APP_TAG=running-image   # compose insists on a value; the pin file wins
  files=(-f docker-compose.yml)
  [ -f docker-compose.override.yml ] && files+=(-f docker-compose.override.yml)
  files+=(-f "$pin")
  # `--pull never` needs every image on the box, Caddy's included.
  docker compose "${files[@]}" config --images | while read -r img; do
    docker image inspect "$img" >/dev/null 2>&1 || docker pull "$img"
  done
  docker compose "${files[@]}" up -d --no-build --pull never
  docker compose "${files[@]}" ps
)
```

Production runs the app **by digest**, so do not derive `APP_TAG` from the
running image with `sed`; the pin file names the exact running image, the
same way `server/deploy-production.sh` does. `docker-compose.yml` refuses to
start without an explicit `APP_TAG`.

**Rotating `CRON_KEY`:** change it in both `.env` and `.cron-key.env`, then
recreate the app as above. Until the recreate, every timer run answers 401.

## Tutors, sign-in and calendars

- **Tutors** are rows in `tutors`. Add one with
  `docker exec "$APP" node scripts/backend/add-tutor.mjs <email> "<name>" <owner|tutor>`.
  Only active tutors can sign in at `/signin` → כניסת מורים, with Google.
- **Families** sign in with Google or an emailed sign-in link at `/signin`. A
  link the site sends signs in for that browser session only.
- **Calendar settings** are on `/tutor/calendar`: where bookable hours come
  from (timed events titled `זמין להוראה` only), the private iCal
  addresses that say when the tutor is busy, the lesson calendar bookings are
  written into (an address's calendar that is also shared with the service
  account with "see all event details" is read through the Calendar API
  instead, without the address's delay), and the Meet room. Each tutor changes only their own, the owner too.

### Calendar reads: what blocks a slot, and how fresh it is

The private iCal addresses are the read side only. Writing a booking into the
calendar is a separate mechanism (the calendar robot and the tutor's lesson
calendar), and the two are independent: availability can look healthy while
an event failed to be written, which is why write failures are recorded and
shown to the tutor separately, and reported by the morning health check. A
feed that fails is shown by position, never by address: the address is a
secret.

**What counts as a blocking event.** A VEVENT blocks a slot unless it is:

| skipped | why |
|---|---|
| `STATUS:CANCELLED` | the event is off |
| `DTSTART;VALUE=DATE` (all-day) | an all-day marker is not a teaching conflict |
| `TRANSP:TRANSPARENT` | "free" in Google's own UI |
| an `EXDATE`'d occurrence | that instance was cancelled |
| a `RECURRENCE-ID` override with `STATUS:CANCELLED` | that instance was cancelled |

A moved instance (`RECURRENCE-ID` with new times) blocks at its **new** time.
Google's feeds usually arrive *expanded* — every occurrence its own VEVENT
sharing one UID — and both that shape and `RRULE` expansion are handled
(`frontend/lib/server/booking/ical.ts`).

**Refresh window: 5 minutes.** The iCal read is cached for 5 minutes. Google's
own publishing lag is longer than that, so a shorter cache buys accuracy we
cannot have. The cache is not what prevents double-booking: the booking write
path re-checks the tutor's booked lessons and live holds in the database. A
stale read can offer a slot the tutor has since filled in Google; it cannot
let two families take the same slot through this site.

A tutor whose feed cannot be read offers nothing,
rather than slots that may be taken.

### The calendar robot: writing lessons

Each booking is written into its tutor's lesson calendar by a Google service
account. The robot has no access of its own: it reaches only the calendars
shared with it ("Make changes to events"), and it asks only for
`calendar.events`. Its key is `./service-account.json` (uid 1000, mode 400),
mounted read-only at `/app/service-account.json`.

**A new key, or a new robot:**

1. In the Google Cloud console project that owns the robot: enable the
   **Google Calendar API**, then IAM & Admin → Service accounts → create one
   with **no roles**, then Keys → Add key → JSON.
2. In Google Calendar: share **every** active tutor's lesson calendar with the
   robot's email, **Make changes to events**.
3. On the VPS, keep the old key aside (`cp service-account.json service-account.json.old`),
   write the new one over `service-account.json` in place (same owner and
   mode), and book a test lesson far ahead; the event must appear. Cancel it
   from the tutor's student page and delete the event by hand.
4. Once real bookings have landed: unshare the lesson calendars from the old
   robot, delete the old robot's key in its project, and delete the `.old`
   file.

## Drive

Everything the app keeps in Drive is in the owner's **personal** Google
account, under one root folder, `MeaBeclick/` (`library/`, `students/`,
`inbox/`, `backups/`). The scope is `drive.file`: the app sees only files it
created. The owner connects it once at `/tutor/drive` (owner only) and runs
the root setup there; the refresh token is stored encrypted with
`DRIVE_TOKEN_KEY`. The root is shared as **viewer** with every active tutor;
nothing is shared with families, and no file is link-shared. Every file the
app writes has a row in the database, and the app checks a file's fingerprint
before showing it.

If the morning health check reports the Drive connection broken (a revoked or
expired token), reconnect at `/tutor/drive`. Uploads waiting meanwhile are
durable jobs and retry.

The consent screen of the Drive client must be **In production**: a
"Testing" app's refresh tokens expire after 7 days.

## Timers

`systemd --user` units in `server/` call the app's `/cron/*` routes on
`http://127.0.0.1:3000` with the `X-Cron-Key` header. They read the key from
`~/mea-beclick/.cron-key.env`, which holds only `CRON_KEY` — not the full
`.env`, because `systemctl --user show` prints every variable a unit loads.

| Unit | Calls | When |
|---|---|---|
| `meabeclick-report-prompt` | `/cron/report-prompt`: emails the tutor about a lesson that ended without a report | hourly |
| `meabeclick-remind-family` | `/cron/remind-family`: emails the family about a lesson that starts in 2–24 hours, once per lesson | hourly |
| `meabeclick-remind` | `/cron/remind-calendar`: asks the tutors to open teaching times for the coming week (WhatsApp via CallMeBot, else email) | Saturday 17:00 |
| `meabeclick-ops-health` | `/cron/ops-health`: the morning health check | 08:00 Israel time |
| `meabeclick-public-check` | `server/public-check.sh`: the public site checks in a real browser, against the public address | hourly, at :17 |
| `meabeclick-backup` | `server/backup-db.sh`, which runs `scripts/backend/backup-db.mjs` inside the app container | daily |

`meabeclick-ops-health`, `meabeclick-public-check` and `meabeclick-backup` name
`meabeclick-health-alert@.service` in `OnFailure=`: when they fail,
`server/health-alert.sh` sends the error from the host, one message an hour at
most, through the ops channels it reads from `.env`.

Install or update them, as `meabeclick`:

```bash
cd ~/mea-beclick
cp server/meabeclick-{backup,report-prompt,remind-family,remind,ops-health,public-check}.{service,timer} \
   server/meabeclick-health-alert@.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now meabeclick-backup.timer meabeclick-report-prompt.timer \
  meabeclick-remind-family.timer meabeclick-remind.timer meabeclick-ops-health.timer \
  meabeclick-public-check.timer
systemctl --user list-timers 'meabeclick-*'
```

A route answers 401 without the right key, 405 to anything but `POST`, and 503
when nothing could be sent (the calendar reminder) or the check could not
alert anyone; `curl --fail` turns those into a failed unit
(`systemctl --user --failed`).

### Ops health (daily)

Every morning the check emails the active owners **one** message when anything
is wrong, and nothing on a healthy day. It reports:

| problem | what it means |
|---|---|
| `backup-stale` | no local backup in the last 26 hours |
| `lessons-backup-stale` | the lesson agent is on and its nightly copy did not reach Drive; see `worker.log` |
| `drive-broken` | the Drive connection does not work; reconnect at `/tutor/drive` |
| `mail-missing` | the Gmail credentials are not set |
| `jobs-failed` | a background job failed in the last 48 hours; the dashboard lists it |
| `calendar-failed` | a lesson was not written to the calendar in the last 48 hours |
| `reminder-failed` | a family reminder failed in the last 48 hours |

The rules are in `frontend/lib/server/cron/ops-health.ts`.

## Backups

The daily `meabeclick-backup` timer runs `server/backup-db.sh`, which runs
`node scripts/backend/backup-db.mjs` inside the app container. It writes
`data/backups/meabeclick-<YYYY-MM-DD-HHmm>.db` (an SQLite online backup;
`BACKUP_DIR` overrides the directory), then uploads it to `MeaBeclick/backups/`
in Drive. Both keep 14 days. Its last line is `uploaded`, or `local only` when
Drive is not connected or the upload failed; a failed upload never fails the
local backup. The morning health check reports a backup older than 26 hours.

Run one by hand: `bash server/backup-db.sh`.

### Restoring

`server/restore-db.sh` restores a backup into an isolated directory and checks
it (`PRAGMA integrity_check` must say `ok`, `foreign_key_check` must be empty).
It never touches `./data`. The app writes backups as uid 1000 (the container's
`node` user) into a `0700` folder as `0600` files, so the `meabeclick` user
cannot read them: run the script with `sudo`.

```bash
sudo bash server/restore-db.sh                          # newest -> ./restore-drill
sudo bash server/restore-db.sh 2026-12-20-0300 /tmp/r   # one backup, elsewhere
```

It prints the path of the restored `meabeclick.db`. A backup nobody has
restored is a hope, not a backup: run a drill after any change to what gets
backed up.

**Promoting a restore into production** is a separate, deliberate act. Stop
the app (`docker compose stop app`), keep the live files aside
(`mv data/meabeclick.db data/meabeclick.db.before-restore-$(date +%F)`, and the
same for `-wal` and `-shm` if present), copy the checked file to
`data/meabeclick.db` with the same owner and group as before, then start the
app with the recreate block under **Environment**. For a backup that exists
only in Drive, download it from `MeaBeclick/backups/` into `data/backups/`
first.

The old site's database is kept read-only at `data/results.final.db` as an
archive. Nothing reads it.

### If the server is lost

Three things rebuild it: this repo, the newest database backup in Drive
(`MeaBeclick/backups/`), and the two files git does not hold, `.env` and
`service-account.json`. The owner keeps a copy of those two on their own
computer, in `~/.meabeclick-recovery/`. **Run this there after any change to
either file:**

```bash
bash server/save-keys.sh
```

To rebuild on a new box:

1. Follow **Install**, using the two saved files.
2. Download the newest backup from Drive into `data/backups/` and promote it as
   above.
3. Log Codex in again (**Install** shows how); its login is not saved.
4. Install the units (**Timers**) and point DNS at the new box.

Drilled on 2026-12-27: the newest Drive backup and the saved keys started a
separate, offline copy of the site, and the Drive login opened with them.

## Caddy — TLS, containerized

No host-level Caddy install. `server/Caddyfile` is bind-mounted read-only into
the `caddy` service; it lists `meabeclick.com` and `www.meabeclick.com`
(`www` redirects to the canonical origin). Caddy fetches and renews the
certificate itself, and certs persist across container recreates in the
`caddy_data` named volume. A change to the Caddyfile ships with a bump of the
`com.meabeclick.config-revision` label in `docker-compose.yml`, so the deploy
recreates the proxy.

## Operating

```bash
docker compose logs -f app
docker compose logs -f caddy
curl -sS http://127.0.0.1:3000/healthz        # {"ok":true} when the app can read its database
journalctl --user -u 'meabeclick-*' -n 50
```

To restart or re-read `.env`, use the recreate block under **Environment**.

## Deploy

CI (`.github/workflows/deploy.yml`) runs one verification job, `verify-code`:
`npm ci` in the root and in `frontend/`, `npm test`, `npm run check` (types)
and the frontend build. Then the `build` job builds the `next-app` image and
smoke-tests it in an isolated container (`scripts/smoke-release-image.sh`):
scratch data, no network, `/healthz`, the booking page, sign-in, the old-URL
redirects, Codex present, the backup and import scripts runnable. CI cancels
superseded PR runs.

Only a successful `main` run publishes that same image to GHCR, tagged with
the commit SHA and `latest`; the `deploy` job then deploys that exact digest
to production and checks `https://meabeclick.com/healthz` and `/book` after
rollout. There is no staging environment and no manual promotion: a merge to
`main` that passes goes live. If `main` moves while a deploy is queued, the
older run skips and the newest deploys. To roll back after a bad merge, revert
the commit on `main` (the revert deploys through the same pipeline), or follow
[Rollback](#rollback) to pin an earlier image by hand.

To run the image check locally: `docker build --target next-app -t meabeclick:local . && bash scripts/smoke-release-image.sh meabeclick:local`.

The `deploy` job's SSH step connects to the VPS as `meabeclick`. That SSH key
is forced (via `command=` in `meabeclick`'s `~/.ssh/authorized_keys`) to run
exactly one command server-side, so a leaked key can only trigger a redeploy
of this repo — it can't open a shell. **The command CI's SSH client sends is
ignored**; only the forced command matters.

### Manual VPS steps

One-time, on-the-box setup. Each one breaks the pipeline silently when
missing, and a rebuilt box needs all of them again.

**0. `codex-home/` created and logged in** on the business account the
servers use (the one-time `codex login` comment in `docker-compose.yml`).
Until then the site serves and books normally; only game and homework
generation fail. Check: `docker exec "$APP" codex login status`.

**1. The VPS is authenticated to GHCR.** The package is private, so an
unauthenticated pull 401s. As the `meabeclick` user, once:

```bash
docker login ghcr.io -u <your-github-username>
# password: a GitHub personal access token (CLASSIC — GitHub Packages does
# not accept fine-grained tokens) with ONLY the read:packages scope.
```

The credential lands unencrypted in `~/.docker/config.json`, which is why the
token is scoped to reading packages and nothing else. **Watch the expiry:** a
classic PAT with a 90-day life stops every deploy on day 91, and the failure
reads as a registry problem. Either set no expiration or diary the renewal.

**2. The deploy runs CI's exact verified image instead of rebuilding.**
Install `server/deploy-production.sh` as
`/usr/local/sbin/meabeclick-production-deploy` (root-owned, mode `0755`). A
deploy does not update that copy: reinstall it by hand after a change to the
script merges:

```bash
install -o root -g root -m 0755 /home/meabeclick/mea-beclick/server/deploy-production.sh /usr/local/sbin/meabeclick-production-deploy
```

Provision a dedicated SSH keypair stored only in the GitHub `production`
environment secret `PRODUCTION_DEPLOY_SSH_KEY`, and authorize its public key
in `meabeclick`'s `~/.ssh/authorized_keys` as:

```text
restrict,command="/usr/local/sbin/meabeclick-production-deploy" ssh-ed25519 <production-public-key>
```

Both options are required, in this order: `restrict` first (it switches off
forwarding, pty allocation and `~/.ssh/rc`; without it the key can still open
tunnels into the box's loopback services), then `command="..."` (it forces
that one program for every connection).

**`main` must require review.** Whoever can merge to `main` ships code to the
box. In the branch protection (or ruleset) for `main`, require a pull request
with at least one approving review, require the CI checks from `deploy.yml`,
disallow force pushes and deletions, and allow no bypass.

CI pipes the commit SHA and the verified `sha256` digest on stdin. Recreating
the app interrupts any running background job, so the script first waits up
to 30 minutes for leased jobs to finish, then deploys either way (an
interrupted job is retried when its lease runs out). Under an exclusive lock,
the script checks `origin/main`, fast-forwards strictly to that commit
(`git merge --ff-only`), pulls the verified digest and confirms the image IDs
match, pins the Compose `app` image to that digest (checked through
`docker compose config`, so a host-local `docker-compose.override.yml` cannot
substitute another image), starts Compose with `--pull never`, and checks the
running image and loopback readiness (`/healthz` and `/book`) before
reporting success.

**When `main`'s history is rewritten, the box needs one manual reset.**
`--ff-only` refuses a rewritten history and fails with
`fatal: Not possible to fast-forward, aborting.`. The fix, once, as
`meabeclick` (not root: root gets `detected dubious ownership` in that
directory, and a `safe.directory` exception would leave root-owned objects
behind):

```bash
sudo -u meabeclick git -C /home/meabeclick/mea-beclick fetch origin
sudo -u meabeclick git -C /home/meabeclick/mea-beclick reset --hard origin/main
```

The box has no local commits, so the reset discards nothing.

### Before merging a change that pins a new Caddy image

The deploy starts Compose with `--pull never`, so every image it names must
already be on the box. The installed `deploy-production.sh` pulls a missing
one first; if the installed copy predates that, pull the new `caddy:` image
(the digest in `docker-compose.yml`) as root before merging:

```bash
docker pull caddy:2-alpine@sha256:<digest from docker-compose.yml>
```

### Rollback

Select and re-pull a previous tag — every image is tagged with its full commit
SHA. This leaves the checkout on `main`; the next deploy advances the image to
that checkout's SHA again.

```bash
export APP_TAG=<previous-sha>
docker pull ghcr.io/its-nix/meabeclick:$APP_TAG
docker compose up -d --no-build
```

A rollback across a database migration needs the database from before it as
well: restore the last backup from before the deploy (see **Restoring**). The
one-time rollback to the old site is in the cutover runbook, section C.

## Retired at the lean-loop cutover

These are gone with the old site and are not run on the box any more: the
old SvelteKit app and its `/api/*` routes, family portal data and signed
`/enter` links, native lesson generation and its review Sheets, the central
Drive sync timer, the separate Drive backup login, the vision-metrics script,
the site feedback form and the marketing worker (a separate Compose project,
stopped). The runbook lists how each was switched off.
