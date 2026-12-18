import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../../src/lib/server/migrations/index.ts';
import { MIGRATIONS } from '../../src/lib/server/migrations/list.ts';

test('089 starts every existing session at version 0 and marks no account as having proved its inbox', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, MIGRATIONS.filter(m => m.version <= 87));
    const account = db.prepare(`INSERT INTO accounts (name, credential, is_self, created_at, email) VALUES (?, 'x', 0, '2026-01-01T00:00:00.000Z', ?)`);
    // A consumed link or a linked Google identity may only mean the booker redeemed the
    // link handed to them, so neither is taken as the owner's proof.
    const redeemed = Number(account.run('פתחה קישור', 'a@example.test').lastInsertRowid);
    const google = Number(account.run('גוגל', 'b@example.test').lastInsertRowid);
    db.prepare(`INSERT INTO access_credentials (id, channel, scope_kind, scope_id, secret_hash, created_at, expires_at, consumed_at, issuer_type, audit_reason)
      VALUES ('c1', 'link', 'account', ?, 'h', '2026-01-01', '2026-01-02', '2026-01-01', 'system', 'consumed')`).run(redeemed);
    db.prepare(`INSERT INTO google_identities (subject, scope_kind, scope_id, email, created_at) VALUES ('g1', 'account', ?, 'b@example.test', '2026-01-01')`).run(google);

    migrate(db);

    const row = id => db.prepare('SELECT session_version AS v, email_verified_at AS verified FROM accounts WHERE id = ?').get(id);
    assert.deepEqual([row(redeemed).v, row(google).v], [0, 0]);
    assert.deepEqual([row(redeemed).verified, row(google).verified], [null, null]);
    assert.equal(db.prepare("SELECT proves_inbox AS p FROM access_credentials WHERE id = 'c1'").get().p, 0, 'a link issued before the migration is of unknown provenance, so it does not count');
    assert.equal(db.prepare('SELECT session_version AS v FROM teachers LIMIT 1').get()?.v ?? 0, 0);
  } finally { db.close(); }
});
