import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import {
  connectionStatus, driveConfig, markConnection, readConnection, saveConnection, seal, unseal,
} from '../../../frontend/lib/server/drive/connection.ts';
import { NOW } from './helpers.mjs';

const now = new Date(NOW);
const KEY_HEX = 'a'.repeat(64);
const ENV = {
  LEARNING_GOOGLE_CLIENT_ID: 'learning-id', LEARNING_GOOGLE_CLIENT_SECRET: 'learning-secret',
  LEARNING_GOOGLE_TOKEN_KEY: KEY_HEX, SITE_URL: 'https://site.example/',
};

function setup() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('owner@example.com', 'Owner', 'owner', ?)").run(NOW);
  const tutorId = Number(db.prepare('SELECT id FROM tutors').get().id);
  return { db, tutorId, config: driveConfig(ENV) };
}

test('a sealed token opens only with its key and client', () => {
  const k = randomBytes(32), other = randomBytes(32);
  const sealed = seal('rt', k, 'a');
  assert.equal(unseal(sealed, k, 'a'), 'rt');
  assert.throws(() => unseal(sealed, other, 'a'));
  assert.throws(() => unseal(sealed, k, 'b'));
  const parts = sealed.split('.');
  const data = parts[3];
  parts[3] = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);
  assert.throws(() => unseal(parts.join('.'), k, 'a'));
  assert.notEqual(seal('rt', k, 'a'), sealed);
  assert.match(sealed, /^v1\.[^.]+\.[^.]+\.[^.]+$/);
});

test('the connection is stored sealed and read back', () => {
  const { db, tutorId, config } = setup();
  saveConnection(db, config, { googleEmail: 'owner@example.com', refreshToken: 'rt-secret', tutorId }, now);
  const raw = db.prepare('SELECT sealed_token FROM drive_connection').get().sealed_token;
  assert.ok(!raw.includes('rt-secret'));
  const c = readConnection(db, config);
  assert.equal(c.refreshToken, 'rt-secret');
  assert.equal(c.googleEmail, 'owner@example.com');
  assert.equal(c.status, 'ok');
  assert.equal(c.connectedBy, tutorId);
});

test('a broken connection keeps its reason', () => {
  const { db, tutorId, config } = setup();
  saveConnection(db, config, { googleEmail: 'owner@example.com', refreshToken: 'rt', tutorId }, now);
  markConnection(db, 'broken', 'invalid_grant', now);
  const c = readConnection(db, config);
  assert.equal(c.status, 'broken');
  assert.equal(c.reason, 'invalid_grant');
});

test('Drive is unavailable without a client, a valid key and SITE_URL', () => {
  assert.equal(driveConfig({}), null);
  assert.equal(driveConfig({ ...ENV, LEARNING_GOOGLE_TOKEN_KEY: 'a'.repeat(63) }), null);
  assert.equal(driveConfig({ ...ENV, SITE_URL: undefined }), null);
  const c = driveConfig(ENV);
  assert.equal(c.redirectUri, 'https://site.example/tutor/drive/callback');
  assert.equal(c.clientId, 'learning-id');
  assert.equal(c.tokenKey.length, 32);
  const d = driveConfig({ ...ENV, DRIVE_GOOGLE_CLIENT_ID: 'drive-id', DRIVE_GOOGLE_CLIENT_SECRET: 'drive-secret' });
  assert.equal(d.clientId, 'drive-id');
  assert.equal(d.clientSecret, 'drive-secret');
});

test('the status names each state', () => {
  const { db, tutorId, config } = setup();
  assert.equal(connectionStatus(db, null).state, 'unavailable');
  assert.equal(connectionStatus(db, config).state, 'not-connected');
  saveConnection(db, config, { googleEmail: 'owner@example.com', refreshToken: 'rt', tutorId }, now);
  assert.deepEqual(connectionStatus(db, config), { state: 'ok', googleEmail: 'owner@example.com', rootReady: false });
  db.prepare("INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES ('root', 'f-root', 'MeaBeclick', ?)").run(NOW);
  assert.equal(connectionStatus(db, config).rootReady, true);
});

test('a token that no longer opens shows as broken', () => {
  const { db, tutorId, config } = setup();
  saveConnection(db, config, { googleEmail: 'owner@example.com', refreshToken: 'rt', tutorId }, now);
  const rotated = driveConfig({ ...ENV, LEARNING_GOOGLE_TOKEN_KEY: 'd'.repeat(64) });
  assert.equal(connectionStatus(db, rotated).state, 'broken');
  const otherClient = driveConfig({ ...ENV, DRIVE_GOOGLE_CLIENT_ID: 'new-id', DRIVE_GOOGLE_CLIENT_SECRET: 'new-secret' });
  assert.equal(connectionStatus(db, otherClient).state, 'broken');
  assert.equal(connectionStatus(db, config).state, 'ok');
});
