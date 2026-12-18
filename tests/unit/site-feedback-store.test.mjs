/**
 * The site feedback store: a message is saved first, then filed as a GitHub
 * issue. A GitHub failure must never lose the message or surface to the
 * visitor, and an unsent row is retried on a later submission.
 *
 * The fake fetch records every request so the exact call is asserted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'site-feedback-')), 'results.db');

const { handle } = await import('../../src/lib/server/db.ts');
const { buildIssue } = await import('../../src/lib/server/site-feedback.ts');
const S = await import('../../src/lib/server/site-feedback-store.ts');

const URL_OK = 'https://github.com/its-nix/meabeclick/issues/9';

function fakeFetch(respond) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return respond(calls.length);
  };
  return { calls, fetchImpl };
}

const created = () => new Response(JSON.stringify({ html_url: URL_OK }), { status: 201 });
const cfgWith = (fetchImpl, token = 'tok-123') => ({ token, repo: 'its-nix/meabeclick', fetchImpl });
const noToken = (fetchImpl) => ({ repo: 'its-nix/meabeclick', fetchImpl });
const row = (id) => handle().prepare(`SELECT * FROM site_feedback WHERE id = ?`).get(id);

test('a successful submit files the exact issue and records it', async () => {
  const { calls, fetchImpl } = fakeFetch(created);
  const res = await S.submitFeedback(
    { message: 'הכפתור לא עובד', page: '/booking' },
    cfgWith(fetchImpl),
    new Date('2026-12-17T10:00:00Z'),
  );
  assert.equal(res.sent, true);
  const r = row(res.id);
  assert.equal(r.issue_url, URL_OK);
  assert.ok(r.sent_at);
  assert.equal(r.created_at, '2026-12-17T10:00:00.000Z');

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/its-nix/meabeclick/issues');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok-123');
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github+json');
  assert.equal(calls[0].init.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.deepEqual(JSON.parse(calls[0].init.body), buildIssue('הכפתור לא עובד', '/booking'));
});

test('a GitHub 500 keeps the row unsent and does not throw', async () => {
  const { fetchImpl } = fakeFetch(() => new Response('boom', { status: 500 }));
  const res = await S.submitFeedback({ message: 'שגיאה 500', page: null }, cfgWith(fetchImpl));
  assert.equal(res.sent, false);
  const r = row(res.id);
  assert.equal(r.sent_at, null);
  assert.equal(r.issue_url, null);
  assert.equal(r.attempts, 1);
});

test('a fetch that throws is treated like a 500', async () => {
  const { fetchImpl } = fakeFetch(() => { throw new Error('network down'); });
  const res = await S.submitFeedback({ message: 'רשת נפלה', page: null }, cfgWith(fetchImpl));
  assert.equal(res.sent, false);
  const r = row(res.id);
  assert.equal(r.sent_at, null);
  assert.equal(r.attempts, 1);
});

test('without a token GitHub is never called and the row is stored', async () => {
  const { calls, fetchImpl } = fakeFetch(created);
  const res = await S.submitFeedback({ message: 'בלי טוקן', page: null }, noToken(fetchImpl));
  assert.equal(res.sent, false);
  assert.equal(calls.length, 0);
  const r = row(res.id);
  assert.equal(r.message, 'בלי טוקן');
  assert.equal(r.sent_at, null);
  assert.equal(r.attempts, 0);
});

test('an unsent row is filed on the next successful submission', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const failing = fakeFetch(() => new Response('', { status: 503 }));
  const first = await S.submitFeedback({ message: 'ראשונה', page: null }, cfgWith(failing.fetchImpl));
  assert.equal(first.sent, false);

  const ok = fakeFetch(created);
  const second = await S.submitFeedback({ message: 'שנייה', page: null }, cfgWith(ok.fetchImpl));
  assert.equal(second.sent, true);
  await second.retried;
  assert.equal(ok.calls.length, 2, 'the new message and the retried one');
  const retried = row(first.id);
  assert.equal(retried.issue_url, URL_OK);
  assert.ok(retried.sent_at);
  const titles = ok.calls.map((c) => JSON.parse(c.init.body).title).sort();
  assert.deepEqual(titles, ['ראשונה', 'שנייה'].sort());
});

test('a row that already used 5 attempts is not retried', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  handle()
    .prepare(`INSERT INTO site_feedback (message, page, created_at, attempts) VALUES (?, NULL, ?, 5)`)
    .run('נטושה', '2026-12-01T00:00:00.000Z');
  const { calls, fetchImpl } = fakeFetch(created);
  const res = await S.submitFeedback({ message: 'חדשה', page: null }, cfgWith(fetchImpl));
  assert.equal(res.sent, true);
  await res.retried;
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].init.body).title, 'חדשה');
});

test('retries are capped at 3 other rows per submission', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const ins = handle().prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, NULL, ?)`);
  for (let i = 0; i < 5; i++) ins.run(`ישנה ${i}`, `2026-12-0${i + 1}T00:00:00.000Z`);
  const { calls, fetchImpl } = fakeFetch(created);
  const res = await S.submitFeedback({ message: 'חדשה', page: null }, cfgWith(fetchImpl));
  await res.retried;
  assert.equal(calls.length, 4);
});

test('the visitor waits for the new row only, not for the retry pass', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  handle()
    .prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, NULL, ?)`)
    .run('ישנה', '2026-12-01T00:00:00.000Z');
  // The new message is answered at once; the old row's request stays open
  // until the test releases it.
  let release;
  const held = new Promise((resolve) => { release = () => resolve(created()); });
  const posted = [];
  const fetchImpl = (url, init) => {
    const title = JSON.parse(init.body).title;
    posted.push(title);
    return title === 'חדשה' ? Promise.resolve(created()) : held;
  };

  const res = await S.submitFeedback({ message: 'חדשה', page: null }, cfgWith(fetchImpl));
  assert.equal(res.sent, true);
  assert.equal(row(res.id).issue_url, URL_OK);

  let settled = false;
  res.retried.then(() => { settled = true; });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(posted, ['חדשה', 'ישנה'], 'the retry started, in the background');
  assert.equal(settled, false, 'submitFeedback returned while the retry was still running');

  release();
  await res.retried;
  assert.ok(row(res.id).sent_at);
  assert.equal(handle().prepare(`SELECT COUNT(*) AS n FROM site_feedback WHERE sent_at IS NULL`).get().n, 0);
});

test('the retry pass never rejects, even when every GitHub call fails', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const { fetchImpl } = fakeFetch(created);
  const res = await S.submitFeedback({ message: 'חדשה', page: null }, cfgWith(fetchImpl));
  await assert.doesNotReject(res.retried);

  const thrower = fakeFetch(() => { throw new Error('network down'); });
  handle()
    .prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, NULL, ?)`)
    .run('ישנה', '2026-12-01T00:00:00.000Z');
  const again = await S.submitFeedback({ message: 'עוד אחת', page: null }, cfgWith(thrower.fetchImpl));
  await assert.doesNotReject(again.retried);
});

test('overlapping submissions file each message to GitHub exactly once', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  // A fetch that only answers when the test says so, so both submissions
  // are in flight at the same time.
  const waiting = [];
  const posted = [];
  const fetchImpl = (url, init) => {
    posted.push(JSON.parse(init.body).title);
    return new Promise((resolve) => waiting.push(() => resolve(created())));
  };
  const cfg = cfgWith(fetchImpl);

  const a = S.submitFeedback({ message: 'אלף', page: null }, cfg);
  const b = S.submitFeedback({ message: 'בית', page: null }, cfg);
  const settle = async () => {
    // Answer one request at a time, oldest first, letting the caller that
    // got its answer run on (its retry pass runs in the background) before
    // the next one.
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setImmediate(r));
      if (waiting.length) waiting.shift()();
    }
  };
  const [ra, rb] = await Promise.all([a, b, settle()]);
  await Promise.all([ra.retried, rb.retried]);

  assert.deepEqual([...posted].sort(), ['אלף', 'בית'].sort(), 'one POST per message, no duplicates');
  assert.equal(ra.sent, true);
  assert.equal(rb.sent, true);
  for (const r of [ra, rb]) {
    const saved = row(r.id);
    assert.ok(saved.sent_at);
    assert.equal(saved.attempts, 1);
  }
});

test('githubConfigFromEnv reads the token and defaults the repo', () => {
  const saved = { t: process.env.GITHUB_FEEDBACK_TOKEN, r: process.env.GITHUB_FEEDBACK_REPO };
  try {
    delete process.env.GITHUB_FEEDBACK_TOKEN;
    delete process.env.GITHUB_FEEDBACK_REPO;
    assert.deepEqual(S.githubConfigFromEnv(), { token: undefined, repo: 'its-nix/meabeclick' });
    process.env.GITHUB_FEEDBACK_TOKEN = 'abc';
    process.env.GITHUB_FEEDBACK_REPO = 'org/other';
    assert.deepEqual(S.githubConfigFromEnv(), { token: 'abc', repo: 'org/other' });
  } finally {
    for (const [k, v] of [['GITHUB_FEEDBACK_TOKEN', saved.t], ['GITHUB_FEEDBACK_REPO', saved.r]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

test('the table has no column that could hold identifying data', () => {
  const columns = handle().prepare(`PRAGMA table_info(site_feedback)`).all().map((c) => c.name);
  assert.deepEqual(columns, ['id', 'message', 'page', 'created_at', 'sent_at', 'issue_url', 'attempts']);
  const offenders = columns.filter((c) => /name|phone|email|ip|session|cookie/i.test(c));
  assert.deepEqual(offenders, [], 'no column here may match this pattern');
});

test('a 2xx reply with an unreadable body still marks the row sent, so it is not filed twice', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const { calls, fetchImpl } = fakeFetch(() => new Response('<html>not json</html>', { status: 201 }));
  const res = await S.submitFeedback({ message: 'גוף לא קריא', page: null }, cfgWith(fetchImpl));
  await res.retried;
  assert.equal(res.sent, true);
  const r = row(res.id);
  assert.ok(r.sent_at);
  assert.equal(r.issue_url, null);

  // Same recorder for the second submission: a repost of the first message would show up in it.
  const next = await S.submitFeedback({ message: 'הבאה', page: null }, cfgWith(fetchImpl));
  await next.retried;
  assert.deepEqual(
    calls.map((c) => JSON.parse(c.init.body).title),
    ['גוף לא קריא', 'הבאה'],
    'each message was posted exactly once',
  );
});

test('an empty or whitespace-only token counts as no token', async () => {
  for (const token of ['', '   ', '\n']) {
    const { calls, fetchImpl } = fakeFetch(created);
    const res = await S.submitFeedback({ message: 'טוקן ריק', page: null }, cfgWith(fetchImpl, token));
    await res.retried;
    assert.equal(res.sent, false);
    assert.equal(calls.length, 0, `token ${JSON.stringify(token)} must not reach GitHub`);
  }
  const saved = process.env.GITHUB_FEEDBACK_TOKEN;
  try {
    process.env.GITHUB_FEEDBACK_TOKEN = '   ';
    assert.equal(S.githubConfigFromEnv().token, undefined);
    process.env.GITHUB_FEEDBACK_TOKEN = ' abc ';
    assert.equal(S.githubConfigFromEnv().token, 'abc');
  } finally {
    if (saved === undefined) delete process.env.GITHUB_FEEDBACK_TOKEN; else process.env.GITHUB_FEEDBACK_TOKEN = saved;
  }
});

test('each retry adds one attempt, and a failing row stops after 5', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const old = handle()
    .prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, NULL, ?)`)
    .run('ישנה שנכשלת', '2026-12-01T00:00:00.000Z');
  const oldId = Number(old.lastInsertRowid);
  const failing = fakeFetch(() => new Response('', { status: 502 }));
  for (let i = 1; i <= 6; i++) {
    const res = await S.submitFeedback({ message: `חדשה ${i}`, page: null }, cfgWith(failing.fetchImpl));
    await res.retried;
    assert.equal(row(oldId).attempts, Math.min(i, 5), `after submission ${i}`);
  }
});

test('the retry pass takes the oldest unsent rows first', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const ins = handle().prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, NULL, ?)`);
  for (let i = 1; i <= 5; i++) ins.run(`ישנה ${i}`, `2026-12-0${i}T00:00:00.000Z`);
  const { calls, fetchImpl } = fakeFetch(created);
  const res = await S.submitFeedback({ message: 'חדשה', page: null }, cfgWith(fetchImpl));
  await res.retried;
  assert.deepEqual(
    calls.map((c) => JSON.parse(c.init.body).title),
    ['חדשה', 'ישנה 1', 'ישנה 2', 'ישנה 3'],
  );
  assert.equal(handle().prepare(`SELECT COUNT(*) AS n FROM site_feedback WHERE sent_at IS NULL`).get().n, 2);
});

test('overlapping retry passes never push a row past 5 attempts', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const ins = handle().prepare(`INSERT INTO site_feedback (message, page, created_at, attempts) VALUES (?, NULL, ?, ?)`);
  ins.run('ישנה א', '2026-12-01T00:00:00.000Z', 0);
  const last = Number(ins.run('ישנה ב', '2026-12-02T00:00:00.000Z', 4).lastInsertRowid);

  // Pass 1 selects both old rows and stops at the first, whose request stays open.
  let release;
  const held = new Promise((resolve) => { release = () => resolve(created()); });
  const fetchImpl = (url, init) => {
    const { title } = JSON.parse(init.body);
    if (title === 'ישנה א') return held;
    if (title === 'ישנה ב') return Promise.resolve(new Response('', { status: 502 }));
    return Promise.resolve(created());
  };
  const first = await S.submitFeedback({ message: 'חדשה 1', page: null }, cfgWith(fetchImpl));
  // Pass 2 reaches the second old row first, fails it (4 -> 5) and finishes.
  const second = await S.submitFeedback({ message: 'חדשה 2', page: null }, cfgWith(fetchImpl));
  await second.retried;
  assert.equal(row(last).attempts, 5);

  // Pass 1 now resumes with its stale selection and must not claim the row again.
  release();
  await first.retried;
  assert.equal(row(last).attempts, 5);
  assert.equal(row(last).sent_at, null);
});

test('when GitHub accepted the issue but SQLite cannot record it, the row is never posted again', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  // Make every write of sent_at fail, as a locked or full database would.
  handle().exec(`CREATE TRIGGER block_sent BEFORE UPDATE OF sent_at ON site_feedback
                 BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  const { calls, fetchImpl } = fakeFetch(created);
  let first;
  try {
    first = await S.submitFeedback({ message: 'לא נרשמה', page: null }, cfgWith(fetchImpl));
    await first.retried;
  } finally {
    handle().exec(`DROP TRIGGER block_sent`);
  }
  assert.equal(first.sent, true, 'GitHub has it');
  assert.equal(row(first.id).sent_at, null, 'but the database could not say so');

  const next = await S.submitFeedback({ message: 'הבאה אחריה', page: null }, cfgWith(fetchImpl));
  await next.retried;
  assert.deepEqual(
    calls.map((c) => JSON.parse(c.init.body).title),
    ['לא נרשמה', 'הבאה אחריה'],
    'the unrecorded row was not posted a second time',
  );
});

test('a deleted row\'s id is never reused, so a held request cannot write onto another visitor\'s row', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  let release;
  const held = new Promise((resolve) => { release = () => resolve(created()); });
  const fetchImpl = (url, init) => (JSON.parse(init.body).title === 'נמחקת' ? held : Promise.resolve(created()));
  const pending = S.submitFeedback({ message: 'נמחקת', page: null }, cfgWith(fetchImpl));
  await new Promise((r) => setImmediate(r));
  const deleted = Number(handle().prepare(`SELECT MAX(id) AS id FROM site_feedback`).get().id);
  handle().prepare(`DELETE FROM site_feedback WHERE id = ?`).run(deleted);

  const other = await S.submitFeedback({ message: 'אחרת', page: null }, cfgWith(fetchImpl));
  assert.notEqual(other.id, deleted, 'the id of the deleted row is not handed out again');
  release();
  await pending;
  assert.equal(row(deleted), undefined);
  assert.equal(row(other.id).issue_url, URL_OK);
  assert.equal(handle().prepare(`SELECT COUNT(*) AS n FROM site_feedback`).get().n, 1);
});

test('the success write never overwrites a row that was marked sent meanwhile', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  let release;
  const held = new Promise((resolve) => { release = () => resolve(created()); });
  const pending = S.submitFeedback({ message: 'מקבילה', page: null }, cfgWith(() => held));
  await new Promise((r) => setImmediate(r));
  const id = Number(handle().prepare(`SELECT MAX(id) AS id FROM site_feedback`).get().id);
  handle().prepare(`UPDATE site_feedback SET sent_at = ?, issue_url = ? WHERE id = ?`).run('2026-01-01T00:00:00.000Z', 'https://example.test/other', id);
  release();
  await pending;
  assert.equal(row(id).sent_at, '2026-01-01T00:00:00.000Z');
  assert.equal(row(id).issue_url, 'https://example.test/other');
});

test('rows GitHub accepted but SQLite could not record are written down later and do not block retries', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  const { calls, fetchImpl } = fakeFetch(created);
  const ids = [];
  handle().exec(`CREATE TRIGGER block_sent2 BEFORE UPDATE OF sent_at ON site_feedback
                 BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  try {
    for (const m of ['א1', 'ב2', 'ג3']) {
      const r = await S.submitFeedback({ message: m, page: null }, cfgWith(fetchImpl));
      await r.retried;
      ids.push(r.id);
    }
  } finally {
    handle().exec(`DROP TRIGGER block_sent2`);
  }
  assert.ok(ids.every((id) => row(id).sent_at === null));
  // A genuinely unsent row, older than the next submission, that GitHub never got.
  const failing = fakeFetch(() => new Response('', { status: 502 }));
  const unsent = await S.submitFeedback({ message: 'לא נשלחה', page: null }, cfgWith(failing.fetchImpl));
  assert.equal(unsent.sent, false);

  const posted = calls.length;
  const next = await S.submitFeedback({ message: 'אחרונה', page: null }, cfgWith(fetchImpl));
  await next.retried;
  assert.ok(ids.every((id) => row(id).sent_at && row(id).issue_url === URL_OK), 'the unrecorded rows were written down');
  assert.deepEqual(
    calls.slice(posted).map((c) => JSON.parse(c.init.body).title),
    ['אחרונה', 'לא נשלחה'],
    'only the new row and the genuinely unsent one were posted',
  );
});

test('the retry pass only takes rows older than the submission that started it', async () => {
  handle().exec(`DELETE FROM site_feedback`);
  let release;
  const held = new Promise((resolve) => { release = () => resolve(created()); });
  const titles = [];
  const fetchImpl = (url, init) => {
    const { title } = JSON.parse(init.body);
    titles.push(title);
    return title === 'נוכחית' ? held : Promise.resolve(created());
  };
  const pending = S.submitFeedback({ message: 'נוכחית', page: null }, cfgWith(fetchImpl));
  await new Promise((r) => setImmediate(r));
  // A newer submission arrives (and failed to file) while the current one is still in flight.
  handle().prepare(`INSERT INTO site_feedback (message, page, created_at) VALUES (?, NULL, ?)`)
    .run('חדשה יותר', '2026-12-03T00:00:00.000Z');
  release();
  const res = await pending;
  await res.retried;
  assert.deepEqual(titles, ['נוכחית'], 'the newer row is left for its own submission');
});
