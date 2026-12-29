/**
 * The environment a coding-agent subprocess is allowed to see.
 *
 * The app's own process holds every secret in .env (session signing key,
 * dashboard password, cron key, mail and Google credentials, webhook URLs).
 * `spawn` copies all of it into the child by default, and the agent runs with
 * a shell on text a parent or child typed. A prompt injection that gets it to
 * run `env` would then read all of them. Two layers, by how much each caller
 * needs:
 *
 *  - askAgentEnv: an ALLOWLIST for the student question box, which needs
 *    nothing but the engine itself.
 *  - scrubAgentEnv: a DENYLIST for lesson generation and review, which keep
 *    the rest of the environment (proxy and certificate settings, locale,
 *    tool paths) but never the app's secrets.
 *
 * What the engine needs is kept in both: PATH and HOME, CODEX_HOME (the
 * subscription credential is the file $CODEX_HOME/auth.json, not a variable),
 * and OPENAI_API_KEY, the metered alternative `engineHasCredentials` accepts.
 */

/** Every secret-like variable named in .env.example, docker-compose.yml and
 *  the code that reads the environment. */
export const APP_SECRET_ENV_NAMES: readonly string[] = [
  'SESSION_SECRET',
  'ADMIN_PASSWORD',
  'CRON_KEY',
  'LESSON_AGENT_KEY',
  'OPS_OBSERVER_KEY',
  'OPS_DISCORD_WEBHOOK_URL',
  'OPS_SLACK_WEBHOOK_URL',
  'OPS_CALLMEBOT_API_KEY',
  'OPS_CALLMEBOT_PHONE',
  'CALLMEBOT_API_KEY',
  'CALLMEBOT_PHONE',
  'GMAIL_USER',
  'GMAIL_APP_PASSWORD',
  'SMTP_PASSWORD',
  'SMTP_PROXY',
  'GOOGLE_SERVICE_ACCOUNT_EMAIL',
  'GOOGLE_SERVICE_ACCOUNT_KEY',
  'GOOGLE_SERVICE_ACCOUNT_KEY_FILE',
  'GOOGLE_WEB_CLIENT_ID',
  'GOOGLE_WEB_CLIENT_SECRET',
  'GOOGLE_LOGIN_CLIENT_ID',
  'GOOGLE_LOGIN_CLIENT_SECRET',
  'LEARNING_GOOGLE_CLIENT_ID',
  'LEARNING_GOOGLE_CLIENT_SECRET',
  'LEARNING_GOOGLE_TOKEN_KEY',
  'LEARNING_GOOGLE_REFRESH_TOKEN',
  'LEARNING_GOOGLE_WORKSPACE_FILE',
  'RELIABILITY_GITHUB_TOKEN',
  'RELIABILITY_HERMES_SECRET',
  'RELIABILITY_HERMES_URL',
  'RELIABILITY_TODOIST_TOKEN',
  'CALENDAR_ICS_URLS',
];

/** Names that look like credentials even when nobody listed them above. The
 *  engine's own credential variables are exempt (see ENGINE_ENV_PREFIXES). */
const SECRET_NAME = /(SECRET|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE_?KEY|CREDENTIAL|WEBHOOK|_KEY$|_KEY_FILE$)/i;

/** The engine's own variables: kept even where the pattern above would match
 *  (OPENAI_API_KEY is how a metered Codex login authenticates). */
const ENGINE_ENV_PREFIXES = ['CODEX_', 'OPENAI_'];

const isEngineVar = (name: string): boolean => ENGINE_ENV_PREFIXES.some(p => name.startsWith(p));

type Env = Record<string, string | undefined>;

/** A copy of `env` without the app's secrets. For callers that need write
 *  access and so keep the rest of the environment. */
export function scrubAgentEnv(env: Env): Record<string, string> {
  const denied = new Set(APP_SECRET_ENV_NAMES);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || isEngineVar(name)) {
      if (value !== undefined) out[name] = value;
      continue;
    }
    if (denied.has(name) || SECRET_NAME.test(name)) continue;
    out[name] = value;
  }
  return out;
}

/** Exactly what `codex exec` needs to start, authenticate and reach its
 *  endpoint, and nothing else. */
const ASK_ENV_ALLOW = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TMPDIR', 'TERM',
  // The Codex CLI reads the SYSTEM trust store (see the Dockerfile).
  'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
];

/** A fresh environment for the question box: the allowlist above, plus the
 *  engine's own CODEX_* / OPENAI_* variables. Nothing from .env else. */
export function askAgentEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (ASK_ENV_ALLOW.includes(name) || isEngineVar(name)) out[name] = value;
  }
  return out;
}
