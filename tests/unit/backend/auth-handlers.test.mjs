import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { addTutor, createStudent } from '../../../frontend/lib/server/accounts.ts';
import { readSession } from '../../../frontend/lib/server/auth/sessions.ts';
import { createAuthHandlers, SIGN_IN_ERRORS } from '../../../frontend/lib/server/auth/handlers.ts';
import { fixture } from './tree-fixture.mjs';
import { NOW } from './helpers.mjs';

const SITE = 'https://site.example';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const googleKeys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' }] });

async function setup({ mailer = 'fake', withGoogle = true, linkAnswerMs = 0 } = {}) {
  const db = openDatabase(':memory:');
  const tutorId = addTutor(db, { email: 'tutor@gmail.com', name: 'Test Tutor', role: 'tutor' }, NOW);
  const student = (firstName, payerEmail, studentEmail = null) =>
    createStudent(db, { firstName, lastName: 'Levi', grade: 8, levels: [], tutorId, payerEmail, studentEmail }, fixture(), NOW);
  const ids = {
    dana: student('Dana', 'parent@example.com', 'kid@example.com'),
    noa: student('Noa', 'parent@example.com'),
    omer: student('Omer', 'other@example.com', 'family@gmail.com'),
    lia: student('Lia', 'parent@yahoo.example'),
  };
  const sent = [];
  let claims = {};
  const deps = {
    db,
    mailer: mailer === 'fake' ? { async send(m) { sent.push(m); } } : mailer,
    google: withGoogle ? { clientId: 'cid', clientSecret: 'x', redirectUri: `${SITE}/signin/google/callback` } : null,
    googleKeys,
    exchangeCode: async (_config, _code, verifier) => {
      const { nonce } = db.prepare('SELECT nonce FROM google_flows WHERE verifier = ?').get(verifier);
      return new SignJWT({ email_verified: true, nonce, ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k' })
        .setIssuer('https://accounts.google.com').setAudience('cid').setSubject('sub-1').setIssuedAt().setExpirationTime('5m')
        .sign(privateKey);
    },
    now: () => new Date(NOW),
    siteUrl: SITE,
    linkAnswerMs,
  };
  const h = createAuthHandlers(deps);
  const google = async (as, c) => {
    claims = c;
    const start = await h.startGoogle(new Request(`${SITE}/signin/google?as=${as}`));
    const flowCookie = start.headers.getSetCookie()[0].split(';')[0];
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const callback = new Request(`${SITE}/signin/google/callback?state=${state}&code=c1`, { headers: { cookie: flowCookie } });
    return { res: await h.googleCallback(callback), callback: extraCookie => h.googleCallback(new Request(callback.url, { headers: { cookie: extraCookie ? `${flowCookie}; ${extraCookie}` : flowCookie } })), start };
  };
  return { db, h, sent, ids, google };
}

const post = (path, form, { origin = SITE, cookie } = {}) => new Request(SITE + path, {
  method: 'POST',
  headers: { origin, ...(cookie ? { cookie } : {}), 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(form),
});
const location = res => {
  const u = new URL(res.headers.get('location'));
  assert.equal(u.origin, SITE);
  return u.pathname + u.search;
};
const cookies = res => res.headers.getSetCookie();
const sessionCookieOf = res => cookies(res).find(c => c.startsWith('mb_session=') && !c.startsWith('mb_session=;'));
const tokenOf = res => sessionCookieOf(res).split(';')[0].slice('mb_session='.length);
const linkToken = m => m.text.match(/t=([A-Za-z0-9_-]{43})/)[1];

test('requesting a link answers the same for known and unknown emails', async () => {
  const { h, sent } = await setup();
  const known = await h.requestEmailLink(post('/signin/email', { email: 'parent@example.com' }));
  const unknown = await h.requestEmailLink(post('/signin/email', { email: 'nobody@example.com' }));
  assert.equal(known.status, 303);
  assert.equal(location(known), '/signin?sent=1');
  assert.equal(location(unknown), '/signin?sent=1');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'parent@example.com');
  assert.ok(sent[0].text.includes(`${SITE}/signin/link?t=`));
  assert.equal(known.headers.get('cache-control'), 'no-store');
});

test('an invalid email is sent back with its error', async () => {
  const { h } = await setup();
  assert.equal(location(await h.requestEmailLink(post('/signin/email', { email: 'no-at' }))), '/signin?error=invalid-email');
});

test('a link request answers at the same moment for known and unknown emails', async () => {
  const slow = { send: () => new Promise(resolve => setTimeout(resolve, 300)) };
  const fast = { async send() {} };
  for (const mailer of [slow, fast]) {
    const { h } = await setup({ mailer, linkAnswerMs: 120 });
    for (const email of ['kid@example.com', 'nobody@example.com']) {
      const started = performance.now();
      const res = await h.requestEmailLink(post('/signin/email', { email }));
      const took = performance.now() - started;
      assert.equal(location(res), '/signin?sent=1', email);
      assert.ok(took >= 110 && took < 250, `${email} took ${Math.round(took)} ms`);
    }
  }
});

test('a mail failure is reported only if it comes before the answer', async () => {
  const early = { async send() { throw new Error('smtp down'); } };
  const { h } = await setup({ mailer: early, linkAnswerMs: 120 });
  const started = performance.now();
  assert.equal(location(await h.requestEmailLink(post('/signin/email', { email: 'kid@example.com' }))), '/signin?error=mail');
  assert.ok(performance.now() - started >= 110);
  const late = { send: () => new Promise((_, reject) => setTimeout(() => reject(new Error('smtp down')), 250)) };
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const { h: h2 } = await setup({ mailer: late, linkAnswerMs: 60 });
    assert.equal(location(await h2.requestEmailLink(post('/signin/email', { email: 'kid@example.com' }))), '/signin?sent=1');
    await new Promise(resolve => setTimeout(resolve, 300));
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1);
  assert.ok(!errors[0].includes('kid@example.com'), 'the log names no email');
});

test('a cross-site post is refused', async () => {
  const { h, sent } = await setup();
  const res = await h.requestEmailLink(post('/signin/email', { email: 'parent@example.com' }, { origin: 'https://evil.example' }));
  assert.equal(res.status, 403);
  assert.equal(sent.length, 0);
});

test('the fourth link request in an hour is refused', async () => {
  const { h, sent } = await setup();
  const ask = () => h.requestEmailLink(post('/signin/email', { email: 'kid@example.com' }));
  for (let i = 0; i < 3; i++) assert.equal(location(await ask()), '/signin?sent=1');
  assert.equal(location(await ask()), '/signin?error=too-many');
  assert.equal(sent.length, 3);
});

test('a mail outage is said honestly', async () => {
  const failing = { async send() { throw new Error('smtp down'); } };
  for (const mailer of [null, failing]) {
    const { h } = await setup({ mailer });
    assert.equal(location(await h.requestEmailLink(post('/signin/email', { email: 'kid@example.com' }))), '/signin?error=mail');
    assert.equal(location(await h.requestEmailLink(post('/signin/email', { email: 'nobody@example.com' }))), '/signin?sent=1');
  }
});

test('a link signs in for this browser session only', async () => {
  const { h, sent } = await setup();
  await h.requestEmailLink(post('/signin/email', { email: 'kid@example.com' }));
  const res = await h.confirmLink(post('/signin/link/confirm', { t: linkToken(sent[0]) }));
  const c = sessionCookieOf(res);
  assert.ok(c.startsWith('mb_session='));
  for (const part of ['HttpOnly', 'SameSite=Lax', 'Secure']) assert.ok(c.includes(part), part);
  assert.ok(!/Max-Age|Expires/i.test(c), c);
  assert.equal(location(res), '/student');
});

test('a GET to the link confirmation is refused', async () => {
  const { h } = await setup();
  assert.equal((await h.confirmLink(new Request(`${SITE}/signin/link/confirm?t=x`))).status, 405);
});

test('an emailed link works once', async () => {
  const { h, sent } = await setup();
  await h.requestEmailLink(post('/signin/email', { email: 'kid@example.com' }));
  const t = linkToken(sent[0]);
  await h.confirmLink(post('/signin/link/confirm', { t }));
  const again = await h.confirmLink(post('/signin/link/confirm', { t }));
  assert.equal(location(again), '/signin?error=expired');
  assert.equal(sessionCookieOf(again), undefined);
});

test('an email on two students goes to the picker', async () => {
  const { h, sent, ids } = await setup();
  await h.requestEmailLink(post('/signin/email', { email: 'parent@example.com' }));
  const res = await h.confirmLink(post('/signin/link/confirm', { t: linkToken(sent[0]) }));
  assert.equal(location(res), '/signin/pick');
  const cookie = `mb_session=${tokenOf(res)}`;
  assert.equal(location(await h.confirmPick(post('/signin/pick/confirm', { student: String(ids.noa) }, { cookie }))), '/student');
});

test('picking a student the email is not on is refused', async () => {
  const { h, sent, ids } = await setup();
  await h.requestEmailLink(post('/signin/email', { email: 'parent@example.com' }));
  const res = await h.confirmLink(post('/signin/link/confirm', { t: linkToken(sent[0]) }));
  const cookie = `mb_session=${tokenOf(res)}`;
  assert.equal((await h.confirmPick(post('/signin/pick/confirm', { student: String(ids.omer) }, { cookie }))).status, 403);
  assert.equal((await h.confirmPick(post('/signin/pick/confirm', { student: String(ids.noa) }))).status, 403);
});

test('Google sign-in starts with a flow cookie for this browser', async () => {
  const { google } = await setup();
  const { start } = await google('family', { email: 'family@gmail.com' });
  assert.equal(start.status, 303);
  assert.ok(start.headers.get('location').startsWith('https://accounts.google.com/'));
  const c = start.headers.getSetCookie()[0];
  for (const part of ['mb_google_flow=', 'HttpOnly', 'SameSite=Lax', 'Path=/signin/google', 'Max-Age=600', 'Secure']) assert.ok(c.includes(part), part);
});

test('Google sign-in is unavailable without a client', async () => {
  const { h } = await setup({ withGoogle: false });
  assert.equal(location(await h.startGoogle(new Request(`${SITE}/signin/google?as=family`))), '/signin?error=unavailable');
  assert.equal(location(await h.startGoogle(new Request(`${SITE}/signin/google?as=tutor`))), '/signin?as=tutor&error=unavailable');
});

test('Google family sign-in keeps the family signed in for 180 days', async () => {
  const { google } = await setup();
  const { res } = await google('family', { email: 'family@gmail.com' });
  assert.ok(sessionCookieOf(res).includes('Max-Age=15552000'));
  assert.equal(location(res), '/student');
  assert.ok(cookies(res).some(c => c.startsWith('mb_google_flow=;') && c.includes('Max-Age=0')));
});

test('Google sign-in for an email with no student is refused', async () => {
  const { google } = await setup();
  const { res } = await google('family', { email: 'stranger@gmail.com' });
  assert.equal(location(res), '/signin?error=no-account');
  assert.equal(sessionCookieOf(res), undefined);
});

test('a Google account that does not prove its email cannot sign in', async () => {
  const { google } = await setup();
  const { res } = await google('family', { email: 'parent@yahoo.example' });
  assert.equal(location(res), '/signin?error=email-proof');
  assert.equal(sessionCookieOf(res), undefined);
});

test('tutor sign-in needs an active allow-listed tutor', async () => {
  const { google, db } = await setup();
  const { res } = await google('tutor', { email: 'tutor@gmail.com' });
  assert.ok(sessionCookieOf(res).includes('Max-Age=604800'));
  assert.equal(location(res), '/tutor');
  assert.equal(readSession(db, tokenOf(res), new Date(NOW)).kind, 'tutor');
  assert.equal(location((await google('tutor', { email: 'stranger@gmail.com' })).res), '/signin?as=tutor&error=tutor');
});

test('the Google callback cannot be replayed', async () => {
  const { google } = await setup();
  const { callback } = await google('family', { email: 'family@gmail.com' });
  assert.equal(location(await callback()), '/signin?error=expired');
});

// A phone browser can load the callback twice (Brave reloads it when it switches between mobile and desktop mode).
// The first load signs in; the second must not turn that into an error page.
test('a replayed Google callback from a browser that is already signed in goes to its page', async () => {
  for (const [as, email, landing] of [['family', 'family@gmail.com', '/student'], ['tutor', 'tutor@gmail.com', '/tutor']]) {
    const { google } = await setup();
    const { res, callback } = await google(as, { email });
    const session = cookies(res).find(c => c.startsWith('mb_session=')).split(';')[0];
    const replay = await callback(session);
    assert.equal(location(replay), landing, as);
    assert.equal(cookies(replay).some(c => c.startsWith('mb_session=')), false, 'a replay starts no new session');
  }
});

test('a replayed Google callback with a session that has ended is still refused', async () => {
  const { google } = await setup();
  const { callback } = await google('family', { email: 'family@gmail.com' });
  assert.equal(location(await callback('mb_session=' + 'a'.repeat(43))), '/signin?error=expired');
});

test('a cancelled or failed Google sign-in says so', async () => {
  const { h, google } = await setup();
  assert.equal(location(await h.googleCallback(new Request(`${SITE}/signin/google/callback?error=access_denied`))), '/signin?error=cancelled');
  const { res } = await google('family', { email: 'family@gmail.com', email_verified: false });
  assert.equal(location(res), '/signin?error=google');
  assert.equal(location((await google('tutor', { email: 'tutor@gmail.com', email_verified: false })).res), '/signin?as=tutor&error=google');
  // A tutor who backs out of Google returns to the tutors' form.
  const start = await h.startGoogle(new Request(`${SITE}/signin/google?as=tutor`));
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const cookie = start.headers.getSetCookie()[0].split(';')[0];
  const back = await h.googleCallback(new Request(`${SITE}/signin/google/callback?error=access_denied&state=${state}`, { headers: { cookie } }));
  assert.equal(location(back), '/signin?as=tutor&error=cancelled');
});

test('signing out ends the session', async () => {
  const { h, db, google } = await setup();
  const { res } = await google('family', { email: 'family@gmail.com' });
  const token = tokenOf(res);
  const out = await h.signOut(post('/signout', {}, { cookie: `mb_session=${token}` }));
  assert.equal(location(out), '/signin');
  assert.equal(readSession(db, token, new Date(NOW)), null);
  assert.ok(cookies(out).some(c => c.startsWith('mb_session=;') && c.includes('Max-Age=0')));
});

test('every error code has Hebrew copy', () => {
  assert.deepEqual(Object.keys(SIGN_IN_ERRORS).sort(),
    ['cancelled', 'email-proof', 'expired', 'google', 'invalid-email', 'mail', 'no-account', 'too-many', 'tutor', 'unavailable']);
  for (const v of Object.values(SIGN_IN_ERRORS)) assert.ok(v.trim().length > 0);
});
