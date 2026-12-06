// /api/health/ops behind the cron key: what the morning ops timer calls.
// The harness blocks Gmail, Drive, the calendar robot and every alert
// channel, and points SITE_URL at the test server itself — so this runs the
// real route with no outside network, and the "unconfigured" answers are
// the ones production must never give quietly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer, login } from './harness.mjs';

const CRON_KEY = 'test-cron-key';
const call = (baseUrl, method, key) => fetch(`${baseUrl}/api/health/ops`, {
  method, headers: {
    ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    ...(key ? { 'X-Cron-Key': key } : {}),
  },
});

test('the ops check refuses anyone without the key, tutor included', async () => {
  const { baseUrl, stop } = await startServer({ env: { CRON_KEY } });
  try {
    assert.equal((await call(baseUrl, 'GET', null)).status, 401);
    assert.equal((await call(baseUrl, 'POST', 'wrong')).status, 401);
    const cookie = await login(baseUrl);
    assert.equal((await fetch(`${baseUrl}/api/health/ops`, { headers: { Cookie: cookie } })).status, 401);
  } finally { await stop(); }
});

test('GET reports all five checks; missing marketing export is unavailable; POST with no channel is a 503', async t => {
  const missingExport = await mkdtemp(join(tmpdir(), 'ops-without-marketing-'));
  t.after(() => rm(missingExport, { recursive: true, force: true }));
  const { baseUrl, stop } = await startServer({ env: { CRON_KEY, CONTENT_MACHINE_HEALTH_DIR: missingExport } });
  try {
    const got = await call(baseUrl, 'GET', CRON_KEY);
    assert.equal(got.status, 200);
    const report = await got.json();
    assert.deepEqual(report.checks.map(c => c.name), ['uptime', 'backups', 'mail', 'calendar', 'workflows']);
    assert.equal(report.runtime.workflowHealth.workflows.length, 6);
    const by = Object.fromEntries(report.checks.map(c => [c.name, c]));
    assert.equal(by.workflows.ok, true);
    assert.deepEqual(by.workflows.problems, []);
    assert.equal(report.runtime.marketingWorker.available, false);
    assert.deepEqual(report.runtime.workflowHealth.workflows.slice(4).map(w => [w.id, w.status, w.alerts]),
      [['W5', 'unavailable', []], ['W6', 'unavailable', []]]);
    assert.equal(by.uptime.ok, true, `the site answered itself: ${by.uptime.problems}`);
    assert.equal(by.backups.ok, false);
    assert.match(by.backups.problems[0], /GOOGLE_OAUTH/);
    assert.equal(by.mail.ok, false);
    assert.match(by.mail.problems[0], /GMAIL_USER/);
    assert.equal(report.ok, false);
    assert.deepEqual(report.alertChannels, []);

    const posted = await call(baseUrl, 'POST', CRON_KEY);
    assert.equal(posted.status, 503);
    const body = await posted.json();
    assert.match(body.reason, /OPS_DISCORD_WEBHOOK_URL/);
    assert.deepEqual(body.sent, []);
  } finally { await stop(); }
});

test('observer key reads sanitized runtime only and cannot POST or authorize other cron routes', async () => {
  const observer = 'test-observer-only-key';
  const { baseUrl, stop } = await startServer({ env: { CRON_KEY, OPS_OBSERVER_KEY: observer } });
  try {
    const response = await fetch(`${baseUrl}/api/health/ops`, {headers: {'X-Ops-Observer-Key': observer}});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const report = await response.json();
    assert.deepEqual(Object.keys(report), ['runtime']);
    assert.deepEqual(report.runtime.workflowHealth.workflows.map(w => w.id), ['W1', 'W2', 'W3', 'W4', 'W5', 'W6']);
    for (const headers of [{'X-Ops-Observer-Key': observer}, {'X-Cron-Key': observer}]) {
      assert.equal((await fetch(`${baseUrl}/api/health/ops`, {method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}})).status, 401);
      assert.equal((await fetch(`${baseUrl}/api/reports/prompt`, {method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}})).status, 401);
    }
    assert.equal((await call(baseUrl, 'GET', observer)).status, 401);
    assert.equal((await call(baseUrl, 'GET', CRON_KEY)).status, 200);
  } finally { await stop(); }
});

test('W1 and W2 share the six-workflow signal in the observer and cron reports', async () => {
  const observer = 'test-observer-only-key';
  const { baseUrl, stop, dbPath } = await startServer({ env: { CRON_KEY, OPS_OBSERVER_KEY: observer } });
  try {
    const db = new DatabaseSync(dbPath, { enableForeignKeyConstraints: false });
    try {
      db.exec(`INSERT INTO booking_questionnaires
        (booking_id,student_id,account_id,evidence_json,evidence_hash,result_json,created_at,generation_started_at)
        VALUES (911,1,1,'{}','fixture','{"source":"fallback","failure":"in-progress","detail":"private-fixture"}',
          datetime('now','-5 minutes'),datetime('now','-5 minutes'));
        INSERT INTO native_lesson_jobs (booking_id,student_id,state,snapshot,error_code,created_at,updated_at)
        VALUES (912,1,'failed','{}','native_lease_expired',datetime('now'),datetime('now'));`);
    } finally { db.close(); }
    const observed = await fetch(`${baseUrl}/api/health/ops`, { headers: { 'X-Ops-Observer-Key': observer } });
    assert.equal(observed.status, 200);
    const { runtime } = await observed.json();
    const [w1, w2] = runtime.workflowHealth.workflows;
    assert.deepEqual(w1.codes, { interrupted: 1 });
    assert.equal(w1.stalled, 1);
    assert.deepEqual(w2.codes, { native_lease_expired: 1 });
    const cron = await call(baseUrl, 'GET', CRON_KEY);
    assert.equal(cron.status, 200);
    const report = await cron.json();
    assert.deepEqual(report.checks.map(c => c.name), ['uptime', 'backups', 'mail', 'calendar', 'workflows']);
    const workflows = report.checks.find(c => c.name === 'workflows');
    assert.deepEqual(workflows.problems.filter(p => /^W[12]_/.test(p)).map(p => p.split(':', 1)[0]),
      ['W1_QUESTIONNAIRE_FALLBACKS', 'W2_LESSON_JOB_FAILED']);
    assert.doesNotMatch(JSON.stringify(report.runtime), /private-fixture/);
  } finally { await stop(); }
});

test('replay off keeps a pending rule informational in the built ops route', async () => {
  const env = { CRON_KEY, LEARNING_FEEDBACK_ENABLED: 'true', LEARNING_RULE_REPLAY_ENABLED: 'false' };
  const { baseUrl, stop, dbPath } = await startServer({ env });
  const read = async () => (await call(baseUrl, 'GET', CRON_KEY)).json();
  const reason = report => report.runtime.workers.learningFeedback.ruleActivationBlockedReason;
  try {
    const db = new DatabaseSync(dbPath);
    const add = (id, proposal) => {
      db.prepare(`INSERT INTO learning_feedback_artifacts
        (file_id,title,mime_type,kind,source_version,feedback_hash,created_at,updated_at)
        VALUES (?,'Fixture','slides','slides','v','h',datetime('now'),datetime('now'))`).run(id);
      db.prepare(`INSERT INTO learning_feedback_runs
        (file_id,state,source_revision,content_hash,source_version,feedback_hash,fingerprint,comments,proposal,created_at,updated_at)
        VALUES (?,'awaiting-review','r','c','v','h','f','[]',?,datetime('now'),datetime('now'))`).run(id, proposal);
    };
    try {
      add('malformed-rule', '{');
      const baseline = await read();
      assert.equal(reason(baseline), null);
      add('pending-rule', '{"policySuggestion":"Show a worked example."}');
      const pending = await read();
      assert.equal(reason(pending), 'feedback_policy_replay_disabled');
      assert.deepEqual(pending.checks.find(c => c.name === 'workflows'), baseline.checks.find(c => c.name === 'workflows'));
    } finally { db.close(); }
  } finally { await stop(); }
});
