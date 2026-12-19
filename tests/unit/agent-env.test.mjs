// What a coding-agent subprocess may see of the app's environment, and the
// argument list the student question box gives it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CODEX_HOME = mkdtempSync(join(tmpdir(), 'codex-home-'));

const { scrubAgentEnv, askAgentEnv, APP_SECRET_ENV_NAMES } = await import('../../src/lib/server/lesson/agent-env.ts');
const { buildAskArgs } = await import('../../src/lib/server/ask.ts');

const APP_ENV = {
  PATH: '/usr/bin', HOME: '/home/node', CODEX_HOME: '/app/.codex', LANG: 'C.UTF-8', TMPDIR: '/tmp',
  SSL_CERT_FILE: '/etc/ssl/cert.pem', HTTPS_PROXY: 'http://proxy:3128', OPENAI_API_KEY: 'sk-engine',
  CHROME_BIN: '/usr/bin/chromium', NODE_ENV: 'production', DATA_DIR: '/app/data',
  SESSION_SECRET: 's1', ADMIN_PASSWORD: 's2', CRON_KEY: 's3', GMAIL_APP_PASSWORD: 's4',
  GOOGLE_WEB_CLIENT_SECRET: 's5', OPS_DISCORD_WEBHOOK_URL: 'https://hook', RELIABILITY_GITHUB_TOKEN: 's6',
  SOMETHING_NEW_TOKEN: 's7', OTHER_SERVICE_API_KEY: 's8', GOOGLE_SERVICE_ACCOUNT_KEY: 's9',
};
const SECRETS = ['SESSION_SECRET', 'ADMIN_PASSWORD', 'CRON_KEY', 'GMAIL_APP_PASSWORD', 'GOOGLE_WEB_CLIENT_SECRET',
  'OPS_DISCORD_WEBHOOK_URL', 'RELIABILITY_GITHUB_TOKEN', 'SOMETHING_NEW_TOKEN', 'OTHER_SERVICE_API_KEY', 'GOOGLE_SERVICE_ACCOUNT_KEY'];

test('scrubAgentEnv drops every app secret, named or merely secret-shaped', () => {
  const env = scrubAgentEnv(APP_ENV);
  for (const name of SECRETS) assert.ok(!(name in env), name);
});

test('scrubAgentEnv keeps what the engine and the lesson tools need', () => {
  const env = scrubAgentEnv(APP_ENV);
  for (const name of ['PATH', 'HOME', 'CODEX_HOME', 'LANG', 'TMPDIR', 'SSL_CERT_FILE', 'HTTPS_PROXY', 'OPENAI_API_KEY', 'CHROME_BIN', 'DATA_DIR', 'NODE_ENV']) {
    assert.equal(env[name], APP_ENV[name], name);
  }
});

test('scrubAgentEnv does not mutate its input', () => {
  const input = { ...APP_ENV };
  scrubAgentEnv(input);
  assert.deepEqual(input, APP_ENV);
});

test('the denylist covers every secret .env.example documents', async () => {
  const { readFile } = await import('node:fs/promises');
  const example = await readFile(new URL('../../.env.example', import.meta.url), 'utf8');
  const names = [...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map(m => m[1]);
  const secretish = names.filter(n => /(SECRET|PASSWORD|TOKEN|KEY|WEBHOOK)/.test(n));
  assert.ok(secretish.includes('SESSION_SECRET') && secretish.includes('CRON_KEY'));
  const env = scrubAgentEnv(Object.fromEntries(secretish.map(n => [n, 'x'])));
  for (const n of secretish) assert.ok(!(n in env) || n === 'OPENAI_API_KEY', `${n} still reaches the agent`);
  assert.ok(APP_SECRET_ENV_NAMES.includes('SESSION_SECRET'));
});

test('askAgentEnv is an allowlist: nothing from .env, only what the engine needs', () => {
  const env = askAgentEnv(APP_ENV);
  assert.deepEqual(Object.keys(env).sort(), ['CODEX_HOME', 'HOME', 'HTTPS_PROXY', 'LANG', 'OPENAI_API_KEY', 'PATH', 'SSL_CERT_FILE', 'TMPDIR']);
  for (const name of [...SECRETS, 'DATA_DIR', 'CHROME_BIN', 'NODE_ENV']) assert.ok(!(name in env), name);
});

test('buildAskArgs runs the question box sandboxed, without a shell or the web', () => {
  const args = buildAskArgs('/tmp/d', '/tmp/d/answer.txt', {});
  assert.ok(!args.includes('--dangerously-bypass-approvals-and-sandbox'));
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.deepEqual(args.filter((a, i) => args[i - 1] === '--disable'), ['shell_tool', 'unified_exec']);
  assert.ok(args.includes('web_search="disabled"'));
  assert.ok(args.includes('--ephemeral') && args.includes('--ignore-user-config'));
  assert.equal(args[args.indexOf('-o') + 1], '/tmp/d/answer.txt');
  assert.ok(args.includes('model_reasoning_effort="low"'));
  assert.equal(args.at(-1), '-');
  assert.ok(!args.includes('-m'));
});

test('buildAskArgs honours ASK_MODEL and ASK_EFFORT', () => {
  const args = buildAskArgs('/d', '/d/a', { ASK_MODEL: 'm1', ASK_EFFORT: 'medium' });
  assert.equal(args[args.indexOf('-m') + 1], 'm1');
  assert.ok(args.includes('model_reasoning_effort="medium"'));
  assert.equal(args.at(-1), '-');
});
