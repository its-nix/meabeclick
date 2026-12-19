import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { createSession } from '../../../frontend/lib/server/auth/sessions.ts';
import { driveConfig, readConnection } from '../../../frontend/lib/server/drive/connection.ts';
import { createDriveHandlers, DRIVE_ERRORS, DRIVE_FLOW_COOKIE } from '../../../frontend/lib/server/drive/handlers.ts';
import { postGuard, respond, seeOther } from '../../../frontend/lib/server/http.ts';
import { NOW } from './helpers.mjs';

const SITE = 'https://site.example';
const now = new Date(NOW);
const config = driveConfig({
  LEARNING_GOOGLE_CLIENT_ID: 'cid', LEARNING_GOOGLE_CLIENT_SECRET: 'csecret',
  LEARNING_GOOGLE_TOKEN_KEY: 'b'.repeat(64), SITE_URL: SITE,
});

/** A fetch that answers Google's token, about, folder and permission endpoints, recording each call. */
function fakeGoogle({ folderStatus = 200, grant = { access_token: 'at', refresh_token: 'rt', scope: 'https://www.googleapis.com/auth/drive.file' } } = {}) {
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: init.method ?? 'GET' });
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      return new URLSearchParams(String(init.body)).get('grant_type') === 'authorization_code'
        ? Response.json(grant)
        : Response.json({ access_token: 'at2' });
    }
    if (u.startsWith('https://www.googleapis.com/drive/v3/about')) return Response.json({ user: { emailAddress: 'owner@example.com' } });
    if (u.includes('/permissions')) return Response.json({ id: `p${++n}` });
    if (u.startsWith('https://www.googleapis.com/drive/v3/files') && init.method === 'POST') {
      return folderStatus === 200 ? Response.json({ id: `f${++n}` }) : new Response('{}', { status: folderStatus });
    }
    return new Response('no', { status: 404 });
  };
  return { fetchImpl, calls };
}

function setup({ withConfig = true, folderStatus, grant } = {}) {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('owner@example.com', 'Owner', 'owner', ?)").run(NOW);
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('t2@example.com', 'Other', 'tutor', ?)").run(NOW);
  const [owner, tutor] = db.prepare('SELECT id FROM tutors ORDER BY id').all().map(r => Number(r.id));
  const sessionOf = id => `mb_session=${createSession(db, { kind: 'tutor', tutorId: id }, true, now).token}`;
  const google = fakeGoogle({ folderStatus, grant });
  const h = createDriveHandlers({ db, config: withConfig ? config : null, fetchImpl: google.fetchImpl, now: () => new Date(NOW), siteUrl: SITE });
  return { db, h, google, ownerCookie: sessionOf(owner), tutorCookie: sessionOf(tutor) };
}

const connectReq = ({ cookie, origin = SITE } = {}) => new Request(`${SITE}/tutor/drive/connect`, {
  method: 'POST', headers: { origin, ...(cookie ? { cookie } : {}) },
});

/** Starts a connect as the owner, then sends the callback with the flow cookie. */
async function connectAndReturn(s, query = 'code=c1') {
  const start = await s.h.connect(connectReq({ cookie: s.ownerCookie }));
  const flow = start.headers.getSetCookie()[0].split(';')[0];
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  return s.h.callback(new Request(`${SITE}/tutor/drive/callback?state=${state}&${query}`, { headers: { cookie: `${s.ownerCookie}; ${flow}` } }));
}

const locationOf = res => res.headers.get('location');
const clearsFlow = res => res.headers.getSetCookie().some(c => c.startsWith(`${DRIVE_FLOW_COOKIE}=;`) && c.includes('Max-Age=0') && c.includes('Path=/tutor/drive'));

test('only the owner can connect Drive', async () => {
  const s = setup();
  assert.equal((await s.h.connect(connectReq({ cookie: s.tutorCookie }))).status, 403);
  assert.equal((await s.h.connect(connectReq())).status, 403);
  const res = await s.h.connect(connectReq({ cookie: s.ownerCookie }));
  assert.equal(res.status, 303);
  assert.equal(new URL(locationOf(res)).origin, 'https://accounts.google.com');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const [cookie] = res.headers.getSetCookie();
  assert.match(cookie, new RegExp(`^${DRIVE_FLOW_COOKIE}=[A-Za-z0-9_-]{43};`));
  for (const attr of ['HttpOnly', 'SameSite=Lax', 'Path=/tutor/drive', 'Max-Age=600', 'Secure']) assert.ok(cookie.split('; ').includes(attr), attr);
});

test('a connect on http has no Secure flag', async () => {
  const s = setup();
  const h = createDriveHandlers({ db: s.db, config, fetchImpl: s.google.fetchImpl, now: () => now, siteUrl: 'http://localhost:3001' });
  const res = await h.connect(new Request('http://localhost:3001/tutor/drive/connect', { method: 'POST', headers: { origin: 'http://localhost:3001', cookie: s.ownerCookie } }));
  assert.equal(res.status, 303);
  assert.ok(!res.headers.getSetCookie()[0].includes('Secure'));
});

test('a cross-site connect is refused', async () => {
  const s = setup();
  assert.equal((await s.h.connect(connectReq({ cookie: s.ownerCookie, origin: 'https://evil.example' }))).status, 403);
  const get = await s.h.connect(new Request(`${SITE}/tutor/drive/connect`, { headers: { cookie: s.ownerCookie } }));
  assert.equal(get.status, 405);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM drive_flows').get().n, 0);
});

test('a connect without the Drive settings says so', async () => {
  const s = setup({ withConfig: false });
  const res = await s.h.connect(connectReq({ cookie: s.ownerCookie }));
  assert.equal(res.status, 303);
  assert.equal(locationOf(res), `${SITE}/tutor/drive?error=unavailable`);
});

test('a full callback connects and builds the folders', async () => {
  const s = setup();
  const res = await connectAndReturn(s);
  assert.equal(res.status, 303);
  assert.equal(locationOf(res), `${SITE}/tutor/drive?connected=1`);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM drive_folders').get().n, 8);
  assert.equal(readConnection(s.db, config).googleEmail, 'owner@example.com');
  assert.ok(clearsFlow(res));
});

test('a cancelled consent says so', async () => {
  const s = setup();
  const res = await connectAndReturn(s, 'error=access_denied');
  assert.equal(locationOf(res), `${SITE}/tutor/drive?error=cancelled`);
  assert.ok(clearsFlow(res));
});

test('a callback for anyone but the owner is refused', async () => {
  const s = setup();
  const res = await s.h.callback(new Request(`${SITE}/tutor/drive/callback?state=x&code=c1`, { headers: { cookie: s.tutorCookie } }));
  assert.equal(res.status, 403);
  assert.ok(clearsFlow(res));
});

test('a callback without its flow is expired', async () => {
  const s = setup();
  const res = await s.h.callback(new Request(`${SITE}/tutor/drive/callback?state=${'s'.repeat(43)}&code=c1`, { headers: { cookie: s.ownerCookie } }));
  assert.equal(locationOf(res), `${SITE}/tutor/drive?error=expired`);
  assert.ok(clearsFlow(res));
  assert.equal(readConnection(s.db, config), null);
});

test('a callback that Google answers badly says google', async () => {
  const s = setup();
  const res = await connectAndReturn(s, 'error=server_error');
  assert.equal(locationOf(res), `${SITE}/tutor/drive?error=google`);
});

test('a grant without the Drive scope says scope and saves nothing', async () => {
  const s = setup({ grant: { access_token: 'at', refresh_token: 'rt', scope: 'openid' } });
  const res = await connectAndReturn(s);
  assert.equal(locationOf(res), `${SITE}/tutor/drive?error=scope`);
  assert.equal(readConnection(s.db, config), null);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM drive_folders').get().n, 0);
});

test('a folder failure after a saved connection says so', async () => {
  const s = setup({ folderStatus: 500 });
  const res = await connectAndReturn(s);
  assert.equal(locationOf(res), `${SITE}/tutor/drive?error=folders`);
  assert.ok(readConnection(s.db, config));
  assert.ok(clearsFlow(res));
});

test('every Drive error has copy', () => {
  assert.deepEqual(Object.keys(DRIVE_ERRORS).sort(), ['account', 'cancelled', 'expired', 'folders', 'google', 'scope', 'unavailable']);
  for (const v of Object.values(DRIVE_ERRORS)) assert.ok(v.trim().length > 0);
});

test('the shared HTTP helpers never cache and redirect with 303', () => {
  const r = respond(204, { 'X-A': '1' }, ['a=1', 'b=2']);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.headers.getSetCookie(), ['a=1', 'b=2']);
  const to = seeOther(new URL(SITE), '/tutor/drive?x=1', ['c=3']);
  assert.equal(to.status, 303);
  assert.equal(to.headers.get('location'), `${SITE}/tutor/drive?x=1`);
  assert.equal(postGuard(new Request(SITE, { method: 'POST', headers: { origin: SITE } }), SITE), null);
  assert.equal(postGuard(new Request(SITE, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }), SITE).status, 403);
  assert.equal(postGuard(new Request(SITE, { method: 'POST' }), SITE), null);
});

// Source checks: nothing here loads Next.js.
const app = rel => readFileSync(new URL(`../../../frontend/app/${rel}`, import.meta.url), 'utf8');

test('the Drive routes only delegate, and connect takes only POST', () => {
  for (const rel of ['tutor/drive/connect/route.ts', 'tutor/drive/callback/route.ts']) {
    const src = app(rel);
    assert.match(src, /driveHandlers\(\)\.\w+\(req\)/, rel);
    assert.ok(src.trimEnd().split('\n').length <= 6, rel);
  }
  const connect = app('tutor/drive/connect/route.ts');
  assert.match(connect, /export const POST/);
  assert.doesNotMatch(connect, /export (const|async function) (GET|PUT|PATCH|DELETE)/);
  assert.match(app('tutor/drive/callback/route.ts'), /export const GET/);
});

test('the Drive page shows only known error codes', () => {
  assert.match(app('tutor/drive/page.tsx'), /Object\.hasOwn\(DRIVE_ERRORS/);
});

// Ruling R13 (plan 6): the owner's link to the Drive page lives on the calendar settings page.
test('the owner gets a link to the Drive page from the calendar settings', { todo: 'Task 12' }, () => {
  assert.match(app('tutor/calendar/page.tsx'), /href="\/tutor\/drive"/);
});
