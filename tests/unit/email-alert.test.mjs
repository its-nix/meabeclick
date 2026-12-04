import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// No network: exercise the real dispatcher and existing mail API with a fake SMTP transport.
globalThis.__opsMail = [];
globalThis.__opsMailError = false;
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'nodemailer') return {
      url: 'data:text/javascript,' + encodeURIComponent(\`
        export default { createTransport() { return { async sendMail(message) {
          if (globalThis.__opsMailError) throw new Error('private provider body owner@example.com test-password');
          globalThis.__opsMail.push(message);
          return {};
        } }; } };
      \`), shortCircuit: true, format: 'module'
    };
    return nextResolve(specifier, context);
  }
`)}`, import.meta.url);
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'email-alert-')), 'results.db');
process.env.GMAIL_USER = 'sender@example.com';
process.env.GMAIL_APP_PASSWORD = 'test-password';
const A = await import('../../src/lib/server/ops-alert.ts');
const O = await import('../../src/lib/server/ops-health.ts');
const ENV = { OPS_ALERT_EMAIL: 'owner@example.com', GMAIL_USER: 'sender@example.com', GMAIL_APP_PASSWORD: 'test-password' };
const email = { kind: 'email', to: ENV.OPS_ALERT_EMAIL };
const discord = { kind: 'discord', webhookUrl: 'https://discord.com/api/webhooks/123/token' };
const healthy = { ok: true, at: '2026-12-01T06:00:00Z', checks: [{ name: 'uptime', ok: true, problems: [] }] };
const failing = { ...healthy, ok: false, checks: [{ name: 'uptime', ok: false, problems: ['HTTP 502 <unavailable>'] }] };
const logs = [];
const log = { error: (s) => logs.push(s), warn: (s) => logs.push(s) };

test('email-only destination is recognized, labeled safely, and suppresses tutor fallback', () => {
  assert.deepEqual(A.alertChannels(ENV), { ok: true, channels: [email] });
  assert.deepEqual(A.alertChannels({ ...ENV, OPS_ALERT_EMAIL: ' owner@example.com ', CALLMEBOT_API_KEY: 'unused' }),
    { ok: true, channels: [email] });
  assert.equal(A.channelLabel(email), 'email (OPS_ALERT_EMAIL)');
});

test('invalid single address or missing transport fails closed with 503 even on a healthy day', async () => {
  for (const address of ['bad', 'a@example.com,b@example.com', 'Owner <owner@example.com>', 'owner@example.com\r\nBcc: other@example.com', '   ']) {
    const channels = A.alertChannels({ ...ENV, OPS_ALERT_EMAIL: address, OPS_DISCORD_WEBHOOK_URL: discord.webhookUrl });
    assert.equal(channels.ok, false);
    assert.ok(!channels.reason.includes(address));
    assert.equal((await O.runOpsHealthCheck({ health: healthy, channels, send: async () => assert.fail('must not send'), log })).status, 503);
  }
  for (const env of [{}, { GMAIL_USER: 'sender@example.com' }, { GMAIL_APP_PASSWORD: 'test-password' }, { GMAIL_USER: ' ', GMAIL_APP_PASSWORD: ' ' }]) {
    const channels = A.alertChannels({ OPS_ALERT_EMAIL: ENV.OPS_ALERT_EMAIL, ...env });
    assert.equal(channels.ok, false);
    assert.equal((await O.runOpsHealthCheck({ health: healthy, channels, send: A.sendAlert, log })).status, 503);
  }
  assert.equal(A.alertChannels({}).ok, false);
});

test('healthy report sends no email; failure sends exactly the existing summary through Gmail', async () => {
  globalThis.__opsMail.length = 0;
  logs.length = 0;
  const channels = A.alertChannels(ENV);
  const quiet = await O.runOpsHealthCheck({ health: healthy, channels, send: A.sendAlert, log });
  assert.equal(quiet.status, 200);
  assert.equal(globalThis.__opsMail.length, 0);
  const result = await O.runOpsHealthCheck({ health: failing, channels, send: A.sendAlert, log });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.sent, ['email (OPS_ALERT_EMAIL)']);
  assert.equal(globalThis.__opsMail.length, 1);
  const [message] = globalThis.__opsMail;
  assert.equal(message.to, ENV.OPS_ALERT_EMAIL);
  assert.equal(message.from, ENV.GMAIL_USER);
  assert.equal(message.text, O.formatOpsAlert(failing));
  assert.ok(message.html.includes('&lt;unavailable&gt;'));
  assert.ok(!JSON.stringify({ result, logs }).includes(ENV.OPS_ALERT_EMAIL));
});

test('SMTP exceptions and a false mail API result are safe failures; delivery returns 502', async () => {
  logs.length = 0;
  globalThis.__opsMailError = true;
  try {
    const result = await O.runOpsHealthCheck({ health: failing, channels: A.alertChannels(ENV), send: A.sendAlert, log });
    assert.equal(result.status, 502);
    assert.deepEqual(result.body.sendFailures, [{ channel: 'email (OPS_ALERT_EMAIL)', error: 'Email send failed' }]);
    for (const secret of [ENV.OPS_ALERT_EMAIL, ENV.GMAIL_APP_PASSWORD, 'private provider body']) {
      assert.ok(!JSON.stringify({ result, logs }).includes(secret));
    }
  } finally { globalThis.__opsMailError = false; }
  assert.deepEqual(await A.sendOpsEmail('summary', email.to, async () => false), { ok: false, error: 'Email send failed' });
  const skipped = await O.runOpsHealthCheck({ health: failing, channels: A.alertChannels(ENV), log,
    send: (text, c) => A.sendOpsEmail(text, c.to, async () => false) });
  assert.equal(skipped.status, 502);
});

test('a stalled email does not delay Discord or prevent a bounded response', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const channels = A.alertChannels({ ...ENV, OPS_DISCORD_WEBHOOK_URL: discord.webhookUrl });
  const sends = [];
  const delivery = O.runOpsHealthCheck({ health: failing, channels, log, send: async (_text, channel) => {
    sends.push(channel.kind);
    return channel.kind === 'email' ? new Promise(() => {}) : { ok: true };
  } });
  assert.deepEqual(sends, ['email', 'discord']);
  t.mock.timers.tick(15_000);
  const result = await delivery;
  assert.equal(result.status, 502);
  assert.deepEqual(result.body.sent, ['discord (OPS_DISCORD_WEBHOOK_URL)']);
  assert.deepEqual(result.body.sendFailures, [{ channel: 'email (OPS_ALERT_EMAIL)', error: 'delivery timed out' }]);
});

test('email coexists with every existing channel, sends one summary each, and preserves fallback', async () => {
  const channels = A.alertChannels({ ...ENV, OPS_DISCORD_WEBHOOK_URL: discord.webhookUrl,
    OPS_SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T/B/token', OPS_CALLMEBOT_PHONE: '123', OPS_CALLMEBOT_API_KEY: 'key' });
  assert.equal(channels.ok, true);
  assert.deepEqual(channels.channels.map(c => c.kind).sort(), ['discord', 'email', 'slack', 'whatsapp-ops']);
  const sends = [];
  const result = await O.runOpsHealthCheck({ health: failing, channels, log,
    send: async (text, c) => { sends.push({ text, kind: c.kind }); return c.kind === 'email' ? { ok: false, error: 'Email send failed' } : { ok: true }; } });
  assert.equal(result.status, 502);
  assert.equal(result.body.sent.length, 3);
  assert.equal(sends.length, 4);
  assert.ok(sends.every(s => s.text === O.formatOpsAlert(failing)));
  assert.deepEqual(A.alertChannels({ CALLMEBOT_API_KEY: 'key' }), { ok: true, channels: [{ kind: 'whatsapp-tutor', to: null }] });
  assert.equal(A.alertChannels({ ...ENV, OPS_CALLMEBOT_PHONE: '123' }).ok, false);
});
