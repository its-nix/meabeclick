import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import {
  googleConfig, safeNext, startGoogleFlow, claimGoogleFlow, exchangeGoogleCode, verifyGoogleIdToken,
} from '../../../frontend/lib/server/auth/google.ts';
import { NOW } from './helpers.mjs';

const now = new Date(NOW);
const config = { clientId: 'cid', clientSecret: 'secret', redirectUri: 'https://site.example/signin/google/callback' };
const { publicKey, privateKey } = await generateKeyPair('RS256');
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256' }] });

const sign = (claims = {}, { aud = 'cid', iss = 'https://accounts.google.com' } = {}) =>
  new SignJWT({ email: 'parent@gmail.com', email_verified: true, nonce: 'n1', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setIssuer(iss).setAudience(aud).setSubject('123').setIssuedAt().setExpirationTime('5m')
    .sign(privateKey);

const stateOf = url => new URL(url).searchParams.get('state');

test('a flow is claimed once, by the browser that started it', () => {
  const db = openDatabase(':memory:');
  const { url, browserSecret } = startGoogleFlow(db, config, 'family', undefined, now);
  const state = stateOf(url);
  assert.equal(claimGoogleFlow(db, state, 'A'.repeat(43), now), null);
  const flow = claimGoogleFlow(db, state, browserSecret, now);
  assert.equal(flow.intent, 'family');
  assert.equal(flow.nextPath, '/student');
  assert.equal(flow.nonce.length, 43);
  assert.equal(flow.verifier.length, 43);
  assert.equal(claimGoogleFlow(db, state, browserSecret, now), null);
});

test('a flow expires after 10 minutes', () => {
  const db = openDatabase(':memory:');
  const { url, browserSecret } = startGoogleFlow(db, config, 'tutor', '/tutor/x', now);
  assert.equal(claimGoogleFlow(db, stateOf(url), browserSecret, new Date(now.getTime() + 10 * 60_000 + 1)), null);
});

test('the Google URL carries PKCE and the nonce', () => {
  const db = openDatabase(':memory:');
  const { url, browserSecret } = startGoogleFlow(db, config, 'family', '/student', now);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const p = u.searchParams;
  assert.equal(p.get('client_id'), 'cid');
  assert.equal(p.get('redirect_uri'), config.redirectUri);
  assert.equal(p.get('response_type'), 'code');
  assert.equal(p.get('scope'), 'openid email profile');
  assert.equal(p.get('prompt'), 'select_account');
  assert.equal(p.get('code_challenge_method'), 'S256');
  const flow = claimGoogleFlow(db, p.get('state'), browserSecret, now);
  assert.equal(p.get('nonce'), flow.nonce);
  assert.equal(p.get('code_challenge'), createHash('sha256').update(flow.verifier).digest('base64url'));
  const stored = db.prepare('SELECT state_hash, browser_hash FROM google_flows').get();
  assert.notEqual(stored.state_hash, p.get('state'));
  assert.notEqual(stored.browser_hash, browserSecret);
});

test('a valid token gives the profile', async () => {
  assert.deepEqual(await verifyGoogleIdToken(await sign(), { clientId: 'cid', nonce: 'n1', keys }),
    { subject: '123', email: 'parent@gmail.com', emailProven: true });
  const short = await sign({}, { iss: 'accounts.google.com' });
  assert.equal((await verifyGoogleIdToken(short, { clientId: 'cid', nonce: 'n1', keys })).email, 'parent@gmail.com');
});

test('a token with the wrong nonce, audience or unverified email is refused', async () => {
  const opts = { clientId: 'cid', nonce: 'n1', keys };
  await assert.rejects(verifyGoogleIdToken(await sign({ nonce: 'other' }), opts), /google/);
  await assert.rejects(verifyGoogleIdToken(await sign({}, { aud: 'someone-else' }), opts), /google/);
  await assert.rejects(verifyGoogleIdToken(await sign({ email_verified: false }), opts), /google/);
  await assert.rejects(verifyGoogleIdToken(await sign({ azp: 'someone-else' }), opts), /google/);
  await assert.rejects(verifyGoogleIdToken(await sign({}, { iss: 'https://evil.example' }), opts), /google/);
  await assert.rejects(verifyGoogleIdToken('not.a.token', opts), /google/);
});

test('only a Gmail address or a Workspace account proves its email', async () => {
  const opts = { clientId: 'cid', nonce: 'n1', keys };
  assert.equal((await verifyGoogleIdToken(await sign({ email: 'parent@yahoo.example' }), opts)).emailProven, false);
  assert.equal((await verifyGoogleIdToken(await sign({ email: 'parent@yahoo.example', hd: 'school.example' }), opts)).emailProven, true);
  assert.equal((await verifyGoogleIdToken(await sign({ email: 'Parent@GoogleMail.com' }), opts)).emailProven, true);
});

test('the next path stays on the site and on the intent\'s pages', () => {
  const cases = [
    ['//evil.example', 'family', '/student'],
    ['https://evil.example', 'family', '/student'],
    ['/student?x=1', 'family', '/student?x=1'],
    ['/tutor', 'family', '/student'],
    ['/tutor/x', 'tutor', '/tutor/x'],
    ['/student/../tutor', 'family', '/student'],
    ['/\\evil.example', 'family', '/student'],
    ['/studentx', 'family', '/student'],
    [undefined, 'tutor', '/tutor'],
  ];
  for (const [raw, intent, want] of cases) assert.equal(safeNext(raw, intent), want, String(raw));
});

test('Google is off without a client and SITE_URL', () => {
  assert.equal(googleConfig({}), null);
  assert.equal(googleConfig({ GOOGLE_WEB_CLIENT_ID: 'id', GOOGLE_WEB_CLIENT_SECRET: 's' }), null);
  assert.equal(googleConfig({ GOOGLE_WEB_CLIENT_ID: 'id', GOOGLE_WEB_CLIENT_SECRET: 's', SITE_URL: 'https://site.example/' }).redirectUri,
    'https://site.example/signin/google/callback');
  assert.equal(googleConfig({
    GOOGLE_LOGIN_CLIENT_ID: 'login', GOOGLE_LOGIN_CLIENT_SECRET: 'ls', GOOGLE_WEB_CLIENT_ID: 'id', GOOGLE_WEB_CLIENT_SECRET: 's', SITE_URL: 'https://site.example',
  }).clientId, 'login');
});

test('the code exchange returns the ID token and refuses anything else', async () => {
  let body;
  const ok = async (url, init) => { body = init.body; return new Response(JSON.stringify({ id_token: 'tok' }), { status: 200 }); };
  assert.equal(await exchangeGoogleCode(config, 'code1', 'ver1', ok), 'tok');
  const sent = new URLSearchParams(body.toString());
  assert.equal(sent.get('code_verifier'), 'ver1');
  assert.equal(sent.get('grant_type'), 'authorization_code');
  assert.equal(sent.get('redirect_uri'), config.redirectUri);
  await assert.rejects(exchangeGoogleCode(config, 'c', 'v', async () => new Response('{}', { status: 400 })), /google/);
  await assert.rejects(exchangeGoogleCode(config, 'c', 'v', async () => new Response('{}', { status: 200 })), /google/);
  await assert.rejects(exchangeGoogleCode(config, 'c', 'v', async () => { throw new Error('network'); }), /google/);
});
