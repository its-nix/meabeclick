// tests/characterization/harness.mjs
//
// Spawns the runtime production serves for each test: the Next.js app in
// frontend/ with the API handlers bundled by vite.api.config.ts
// (build-next-api/api-runtime.mjs). Build both before `npm test` — this
// harness does not build for you:
//
//   npm run build:next-api && npm run build --prefix frontend
//
// Browser tests that load the learning player's assets also need static/
// copied into Next's public folder, as the image does (`cp -R static/.
// frontend/public/`, after `node scripts/vendor-learning.mjs`).
//
// MEABECLICK_TEST_NEXT_STANDALONE runs a standalone Next server instead of
// `next start`. MEABECLICK_TEST_RUNTIME must be `next` (the default): the
// SvelteKit runtime it once also selected has been removed. Tests that still
// branch on it only ever take their `next` side.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Tests branch on this variable, so set the default before any test reads it.
process.env.MEABECLICK_TEST_RUNTIME ??= 'next';
if (process.env.MEABECLICK_TEST_RUNTIME !== 'next') {
  throw new Error(`MEABECLICK_TEST_RUNTIME=${process.env.MEABECLICK_TEST_RUNTIME} is not supported: the SvelteKit runtime was removed, and only \`next\` remains.`);
}

/**
 * Ports are OS-assigned per call (bind to 0, read the assigned port, release
 * it) so parallel test files — each `node --test` file runs in its own child
 * process — never collide. There is a small window between releasing the
 * probe socket and the real server binding it, so startServer retries a
 * fresh port on EADDRINUSE.
 */
async function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const BLOCKED = [
  'GOOGLE_SERVICE_ACCOUNT_KEY_FILE', 'GOOGLE_SERVICE_ACCOUNT_EMAIL',
  'GOOGLE_SERVICE_ACCOUNT_KEY', 'GMAIL_USER', 'GMAIL_APP_PASSWORD',
  'CALLMEBOT_API_KEY', 'OPENAI_API_KEY',
  // The health check's own alert channels: never from a test.
  'OPS_CALLMEBOT_PHONE', 'OPS_CALLMEBOT_API_KEY', 'OPS_SLACK_WEBHOOK_URL', 'OPS_DISCORD_WEBHOOK_URL', 'OPS_ALERT_EMAIL', 'OPS_OBSERVER_KEY',
  // The Drive login (the backups' and the lesson sync's): a test must never
  // create folders in the business's real Drive.
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REFRESH_TOKEN',
  // The tutor-setup web client: a test that wants it passes made-up values.
  'GOOGLE_WEB_CLIENT_ID', 'GOOGLE_WEB_CLIENT_SECRET',
  'GOOGLE_LOGIN_CLIENT_ID', 'GOOGLE_LOGIN_CLIENT_SECRET', 'GOOGLE_TUTOR_EMAILS',
  'LEARNING_GOOGLE_CLIENT_ID', 'LEARNING_GOOGLE_CLIENT_SECRET', 'LEARNING_GOOGLE_REFRESH_TOKEN',
  'LEARNING_GOOGLE_TOKEN_KEY', 'LEARNING_GOOGLE_WORKSPACE_FILE',
  'STUDENT_ASSISTANT_ENABLED', 'STUDENT_MEMORY_SYNC_ENABLED',
  // The site feedback form files public GitHub issues: a test must never do that.
  'GITHUB_FEEDBACK_TOKEN', 'GITHUB_FEEDBACK_REPO',
];

/* Nikol's busy times, for every test: a feed that answers with an empty
   calendar. A tutor with no busy address takes no bookings (tutor-settings.ts,
   takesBookings), and production has Nikol reading two — so without this the
   suite would book through a path production never takes. Served from this
   test process, once, and unref'd so it never keeps a test alive. Her row
   takes it over at boot, with CALENDAR_ID (adoptEnvCalendar). */
let emptyFeed;
function emptyFeedUrl() {
  emptyFeed ??= new Promise((resolve, reject) => {
    const feed = createHttpServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/calendar' });
      res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n');
    });
    feed.unref();
    feed.on('error', reject);
    feed.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${feed.address().port}/nikol.ics`));
  });
  return emptyFeed;
}

const MAX_PORT_ATTEMPTS = 3;

const FAKE_GOOGLE = fileURLToPath(new URL('./fake-google.mjs', import.meta.url));

/** `ports` is a test seam: ports to try before asking the OS for free ones,
 *  so harness.test.mjs can hand it a port something else already answers.
 *
 *  `fakeGoogle`: the server gets a made-up service-account key and loads
 *  fake-google.mjs, which answers Google's sign-in and calendar writes and
 *  records them; `googleRequests()` returns what it recorded. */
export async function startServer({ cwd, env = {}, ports = [], fakeGoogle = false, fakeMail = false } = {}) {
  for (let attempt = 1; attempt <= MAX_PORT_ATTEMPTS; attempt++) {
    const port    = ports[attempt - 1] ?? await getFreePort();
    const dataDir = await mkdtemp(join(tmpdir(), 'meabeclick-test-'));
    const dbPath  = join(dataDir, 'results.db');
    // checkPortalDir() (src/lib/server/boot-checks.ts) refuses to boot the
    // production build unless PORTAL_DIR already exists — by design, so a
    // real deployment can't silently run with student PII resolving to a
    // directory nobody provisioned (see server/README.md's "Portal data"
    // section: this is a one-time seeding step ops does by hand, e.g.
    // `mkdir -p data/portal`). The harness plays the same role here.
    await mkdir(join(dataDir, 'portal'), { recursive: true });

    const childEnv = { ...process.env };
    for (const key of Object.keys(childEnv)) {
      if (BLOCKED.includes(key) || key.startsWith('OTEL_')) delete childEnv[key];
    }

    // Deleting env vars is no longer enough to keep generation switched off.
    // Codex credentials are a FILE ($CODEX_HOME/auth.json), so on any machine
    // that has run `codex login` — every dev machine — the booking tests would
    // sail past the credential gate and spawn real, billed agent runs. Point
    // CODEX_HOME at an empty directory inside this test's own temp dir so the
    // gate sees what CI sees.
    const codexHome = join(dataDir, 'codex-home-empty');
    await mkdir(codexHome, { recursive: true });
    childEnv.CODEX_HOME = codexHome;
    // Belt and braces: even if some future change slipped past the gate, this
    // makes a spawn fail instantly and locally rather than call an API.
    childEnv.CODEX_BIN = join(dataDir, 'no-such-agent');
    Object.assign(childEnv, {
      PORT: String(port),
      DB_PATH: dbPath,
      DATA_DIR: dataDir,
      PORTAL_DIR: join(dataDir, 'portal'),
      ADMIN_PASSWORD: 'test-password',
      NATIVE_LESSON_AUTHORING_ENABLED: 'false',
      SESSION_SECRET: 'test-secret-not-a-real-one',
      SITE_URL: `http://127.0.0.1:${port}`,
      ORIGIN: `http://127.0.0.1:${port}`,
      // Required by boot-checks.ts (Task 21) — see src/routes/api/login/+server.ts's
      // comment on the cookie `secure` flag for why adapter-node needs this set.
      PROTOCOL_HEADER: 'x-forwarded-proto',
      // Nikol's lesson calendar and busy feed: her row takes both over at
      // boot (adoptEnvCalendar). The calendar is never written to:
      // GOOGLE_SERVICE_ACCOUNT_* are in BLOCKED, so no test reaches Google.
      // Google sign-in is the only login page flow, so boot-checks.ts refuses to
      // start without it. Tests that exercise Google override these via `env`.
      GOOGLE_LOGIN_CLIENT_ID: 'harness-login-client.apps.googleusercontent.com',
      GOOGLE_LOGIN_CLIENT_SECRET: 'harness-synthetic-secret',
      CALENDAR_ID: 'test-calendar@example.com',
      CALENDAR_ICS_URLS: await emptyFeedUrl(),
      // The app refuses calendar feeds that are not public https (SSRF guard
      // in calendar.ts); these tests serve their feeds from http://127.0.0.1.
      CALENDAR_ALLOW_PRIVATE_FEEDS: '1',
      ...env,
    });

    const googleLog = join(dataDir, 'google-requests.jsonl');
    if (fakeGoogle) {
      // Made up here, never a real key: it only has to sign a JWT the fake accepts.
      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
      const keyFile = join(dataDir, 'fake-service-account.json');
      await writeFile(keyFile, JSON.stringify({ client_email: 'robot@example-project.iam.gserviceaccount.com', private_key: privateKey }));
      await writeFile(googleLog, '');
      Object.assign(childEnv, { GOOGLE_SERVICE_ACCOUNT_KEY_FILE: keyFile, FAKE_GOOGLE_LOG: googleLog });
    }

    // See this module's header comment for what must be built first. A
    // missing build surfaces as a boot error below, not a silent hang.
    const mailLog = join(dataDir, 'mail.jsonl');
    if (fakeMail) {
      await writeFile(mailLog, '');
      Object.assign(childEnv, {
        FAKE_MAIL_LOG: mailLog, GMAIL_USER: 'sender@example.test', GMAIL_APP_PASSWORD: 'fake',
        BOOKING_EMAIL_TO: 'owner@example.test',
      });
    }
    const standalone = process.env.MEABECLICK_TEST_NEXT_STANDALONE;
    const entry = standalone ? [standalone] : [
      fileURLToPath(new URL('../../frontend/node_modules/next/dist/bin/next', import.meta.url)),
      'start', fileURLToPath(new URL('../../frontend', import.meta.url)), '--hostname', '127.0.0.1', '--port', String(port),
    ];
    Object.assign(childEnv, {
      MEABECLICK_NEXT_API_ENTRY: fileURLToPath(new URL('../../build-next-api/api-runtime.mjs', import.meta.url)),
      HOSTNAME: '127.0.0.1',
      NEXT_TELEMETRY_DISABLED: '1',
    });
    const args = [
      ...(fakeGoogle ? ['--import', FAKE_GOOGLE] : []),
      ...(fakeMail ? ['--import', fileURLToPath(new URL('./fake-booking-mail.mjs', import.meta.url))] : []),
      ...entry,
    ];
    const child = spawn('node', args, { cwd, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    child.stderr.on('data', c => { stderr += c; });
    /* Next prints "Ready in" once its server listens — only once THIS
       child owns the port. See the readiness loop below for why an answer
       on the port is not enough. */
    let listening = false;
    let stdout = '';
    child.stdout.on('data', c => {
      if (listening) return;
      stdout += c;
      listening = /Ready in/.test(stdout);
    });

    const baseUrl = `http://127.0.0.1:${port}`;

    // Kills the child (if it's still alive) and removes the temp dir. Safe
    // to call whether the child is running, already exited, or already
    // killed — used both by the failure paths below and as the returned
    // `stop()`.
    const cleanup = async () => {
      if (child.exitCode === null && child.signalCode === null) {
        // A loaded renderer can leave background handles alive after the HTTP
        // server closes. Bound teardown of this disposable process only.
        const exited = new Promise(res => child.once('exit', res));
        const forceStop = setTimeout(() => child.kill('SIGKILL'), 3000);
        forceStop.unref();
        child.kill('SIGTERM');
        try { await exited; } finally { clearTimeout(forceStop); }
      }
      await rm(dataDir, { recursive: true, force: true });
    };

    // Poll until it answers, the child dies, or we time out. /api/me is
    // unauthenticated and always 200.
    //
    // An answer alone proves only that SOMETHING listens on the port. Under
    // load, parallel test files raced for one port between getFreePort()
    // releasing it and a child binding it: the loser died with EADDRINUSE,
    // but not before the probe had been answered by the winner, so the
    // losing test ran against another test's server and database —
    // 'fetch failed' when that test stopped it, rows missing, 'database is
    // locked'. So the answer only counts once our own child has said it
    // holds the port.
    const deadline = Date.now() + 15_000;
    let bootError = null;
    for (;;) {
      if (child.exitCode !== null) {
        bootError = new Error(`server exited ${child.exitCode} before listening:\n${stderr}`);
        break;
      }
      try {
        if (listening) {
          const r = await fetch(`${baseUrl}/api/me`);
          if (r.ok) break;
        }
      } catch { /* not up yet */ }
      if (Date.now() > deadline) {
        bootError = new Error(`server never listened:\n${stderr}`);
        break;
      }
      await new Promise(res => setTimeout(res, 100));
    }

    if (bootError) {
      await cleanup();
      const raced = /EADDRINUSE/.test(stderr);
      if (raced && attempt < MAX_PORT_ATTEMPTS) continue; // try another port
      throw bootError;
    }

    const googleRequests = () => readFileSyncLines(googleLog);
    return { baseUrl, stop: cleanup, dbPath, dataDir, googleRequests, mail: () => readFileSyncLines(mailLog) };
  }
  // Unreachable: the loop above always either returns or throws.
}

/** Logs in as the owner and returns the raw Cookie header value. */
export async function login(baseUrl, password = 'test-password') {
  const r = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!r.ok) throw new Error(`login failed: ${r.status}`);
  const raw = r.headers.getSetCookie().find(c => c.startsWith('maab_session='));
  if (!raw) throw new Error('no session cookie in login response');
  return raw.split(';')[0];
}

/** Exchanges a fragment-delivered one-time link exactly as the confirmation
 * page does. Opening /enter itself is intentionally inert. */
export async function redeemFamilyLink(enterUrl, cookie = null) {
  const url = new URL(enterUrl);
  const token = url.hash.slice(1);
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  return fetch(`${url.origin}/api/access/redeem`, {
    method: 'POST', headers, body: JSON.stringify({ token }), redirect: 'manual',
  });
}

/** Returns the raw family cookie established by a one-time link. */
export async function familySession(enterUrl) {
  const r = await redeemFamilyLink(enterUrl);
  const raw = r.headers.getSetCookie().find(c => c.startsWith('maab_family='));
  if (!raw) throw new Error(`no family cookie from ${enterUrl} (status ${r.status})`);
  return raw.split(';')[0];
}

/** The fake Google's record, one request per line (see fake-google.mjs). */
function readFileSyncLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}
