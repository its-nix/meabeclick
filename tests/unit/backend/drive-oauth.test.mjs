import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { driveConfig, readConnection, saveConnection } from '../../../frontend/lib/server/drive/connection.ts';
import { claimDriveFlow, finishDriveConnection, startDriveFlow } from '../../../frontend/lib/server/drive/oauth.ts';
import { NOW } from './helpers.mjs';

const now = new Date(NOW);
const config = driveConfig({
  LEARNING_GOOGLE_CLIENT_ID: 'cid', LEARNING_GOOGLE_CLIENT_SECRET: 'csecret',
  LEARNING_GOOGLE_TOKEN_KEY: 'b'.repeat(64), SITE_URL: 'https://site.example',
});

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('owner@example.com', 'Owner', 'owner', ?)").run(NOW);
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('t2@example.com', 'Other', 'tutor', ?)").run(NOW);
  const [owner, other] = db.prepare('SELECT id FROM tutors ORDER BY id').all().map(r => Number(r.id));
  return { db, owner, other };
}

/** A fetch that answers the token and about endpoints, recording each call. */
function fakeGoogle({ token = { access_token: 'at', refresh_token: 'rt', scope: 'openid https://www.googleapis.com/auth/drive.file' }, tokenStatus = 200, email = 'Owner@Example.com' } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify(token), { status: tokenStatus });
    if (String(url).startsWith('https://www.googleapis.com/drive/v3/about')) {
      assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${token.access_token}`);
      return Response.json({ user: { emailAddress: email } });
    }
    return new Response('no', { status: 404 });
  };
  return { fetchImpl, calls };
}

const stateOf = url => new URL(url).searchParams.get('state');

test('a flow is claimed once, by the browser and owner that started it', () => {
  const { db, owner, other } = setup();
  const { url, browserSecret } = startDriveFlow(db, config, owner, now);
  const state = stateOf(url);
  assert.equal(claimDriveFlow(db, state, 'x'.repeat(43), owner, now), null);
  assert.equal(claimDriveFlow(db, state, browserSecret, other, now), null);
  const claimed = claimDriveFlow(db, state, browserSecret, owner, now);
  assert.equal(claimed.verifier.length, 43);
  assert.equal(claimDriveFlow(db, state, browserSecret, owner, now), null);

  const second = startDriveFlow(db, config, owner, now);
  const late = new Date(now.getTime() + 10 * 60_000 + 1);
  assert.equal(claimDriveFlow(db, stateOf(second.url), second.browserSecret, owner, late), null);
});

test('the consent URL asks for Drive files offline with PKCE', () => {
  const { db, owner } = setup();
  const { url, browserSecret } = startDriveFlow(db, config, owner, now);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const p = u.searchParams;
  assert.equal(p.get('scope'), 'https://www.googleapis.com/auth/drive.file');
  assert.equal(p.get('access_type'), 'offline');
  assert.equal(p.get('prompt'), 'consent');
  assert.equal(p.get('include_granted_scopes'), 'false');
  assert.equal(p.get('redirect_uri'), 'https://site.example/tutor/drive/callback');
  assert.equal(p.get('code_challenge_method'), 'S256');
  const { verifier } = claimDriveFlow(db, p.get('state'), browserSecret, owner, now);
  assert.equal(p.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
});

test('a good callback saves the connection', async () => {
  const { db, owner } = setup();
  const g = fakeGoogle();
  const r = await finishDriveConnection({ db, config, fetchImpl: g.fetchImpl }, { code: 'c', verifier: 'v'.repeat(43), tutorId: owner }, now);
  assert.equal(r.googleEmail, 'owner@example.com');
  const c = readConnection(db, config);
  assert.equal(c.googleEmail, 'owner@example.com');
  assert.equal(c.refreshToken, 'rt');
  const body = new URLSearchParams(String(g.calls[0].init.body));
  assert.equal(body.get('code_verifier'), 'v'.repeat(43));
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('redirect_uri'), 'https://site.example/tutor/drive/callback');
});

test('a callback without the Drive scope or a refresh token saves nothing', async () => {
  for (const token of [{ access_token: 'at', refresh_token: 'rt', scope: 'openid email' }, { access_token: 'at', scope: 'https://www.googleapis.com/auth/drive.file' }]) {
    const { db, owner } = setup();
    const g = fakeGoogle({ token });
    await assert.rejects(finishDriveConnection({ db, config, fetchImpl: g.fetchImpl }, { code: 'c', verifier: 'v'.repeat(43), tutorId: owner }, now), { code: 'scope' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drive_connection').get().n, 0);
  }
});

test('reconnecting with another Google account is refused once folders exist', async () => {
  const { db, owner } = setup();
  saveConnection(db, config, { googleEmail: 'owner@example.com', refreshToken: 'rt0', tutorId: owner }, now);
  db.prepare("INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES ('root', 'f-root', 'MeaBeclick', ?)").run(NOW);
  const g = fakeGoogle({ email: 'other@example.com' });
  await assert.rejects(finishDriveConnection({ db, config, fetchImpl: g.fetchImpl }, { code: 'c', verifier: 'v'.repeat(43), tutorId: owner }, now), { code: 'account' });
  assert.equal(readConnection(db, config).googleEmail, 'owner@example.com');

  db.prepare('DELETE FROM drive_folders').run();
  await finishDriveConnection({ db, config, fetchImpl: g.fetchImpl }, { code: 'c', verifier: 'v'.repeat(43), tutorId: owner }, now);
  assert.equal(readConnection(db, config).googleEmail, 'other@example.com');
});

test('a failed token exchange is a google error', async () => {
  const { db, owner } = setup();
  const g = fakeGoogle({ tokenStatus: 400, token: { error: 'invalid_grant' } });
  await assert.rejects(finishDriveConnection({ db, config, fetchImpl: g.fetchImpl }, { code: 'c', verifier: 'v'.repeat(43), tutorId: owner }, now), { code: 'google' });
  const net = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(finishDriveConnection({ db, config, fetchImpl: net }, { code: 'c', verifier: 'v'.repeat(43), tutorId: owner }, now), { code: 'google' });
});

test('reconnecting under another Google client is refused once folders exist', async () => {
  const { db, owner } = setup();
  saveConnection(db, config, { googleEmail: 'owner@example.com', refreshToken: 'rt0', tutorId: owner }, now);
  db.prepare("INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES ('root', 'f-root', 'MeaBeclick', ?)").run(NOW);
  const other = driveConfig({
    DRIVE_GOOGLE_CLIENT_ID: 'cid2', DRIVE_GOOGLE_CLIENT_SECRET: 'cs2',
    LEARNING_GOOGLE_TOKEN_KEY: 'b'.repeat(64), SITE_URL: 'https://site.example',
  });
  const g = fakeGoogle();
  await assert.rejects(finishDriveConnection({ db, config: other, fetchImpl: g.fetchImpl }, { code: 'c', verifier: 'v'.repeat(43), tutorId: owner }, now), { code: 'account' });
  assert.equal(readConnection(db, config).refreshToken, 'rt0');
});
