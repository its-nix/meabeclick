import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'webhook-')), 'results.db');
const E = await import('../../src/lib/server/entities.ts');
const P = await import('../../src/lib/server/payments.ts');
const W = await import('../../src/lib/server/payments/webhook.ts');
const V = await import('../../src/lib/server/payments/provider.ts');

const acct = E.createAccount({ name: 'משפחה', credential: 'c' });
const kid = E.createStudent({ code: 'kid', name: 'ילד', accountId: acct.id, credential: 'k' });
const charge = (amountAgorot = 12000) => P.addPayment({ accountId: acct.id, studentId: kid.id, date: '2026-11-01', kind: 'single', amountAgorot, status: 'owed' });

/** Fake adapter: the body is JSON, and a header `x-sig: good` stands for a valid signature. */
const fake = {
  verifyWebhook(rawBody, headers) {
    if (headers.get('x-sig') !== 'good') return null;
    const b = JSON.parse(rawBody);
    if (b.type === 'refund') return { kind: 'ignored' };
    return { kind: 'settled', chargeId: b.chargeId, processorReference: b.ref, amountAgorot: b.amount };
  },
};
const signed = new Headers({ 'x-sig': 'good' });
const body = (chargeId, ref, amount = 12000) => JSON.stringify({ chargeId, ref, amount });

test('no provider configured: 404 and the charge is untouched', () => {
  const id = charge();
  assert.deepEqual(W.handlePaymentWebhook(body(id, 'tx-1'), signed, null), { status: 404 });
  assert.equal(P.paymentById(id).status, 'owed');
});

test('getPaymentProvider is disabled: no adapter exists', () => {
  assert.equal(V.getPaymentProvider(), null);
});

test('an authentic non-settlement event is acknowledged and never pays', () => {
  const id = charge();
  assert.deepEqual(W.handlePaymentWebhook(JSON.stringify({ type: 'refund', chargeId: id, ref: 'r', amount: 12000 }), signed, fake), { status: 200 });
  assert.equal(P.paymentById(id).status, 'owed');
});

test('a charge the tutor already confirmed by hand rejects a later processor reference (409)', async () => {
  const { confirmPayment } = await import('../../src/lib/server/payments/confirmation.ts');
  const id = charge();
  confirmPayment({ chargeId: id, source: 'manual', amountAgorot: 12000 });
  assert.deepEqual(W.handlePaymentWebhook(body(id, 'tx-late'), signed, fake), { status: 409 });
  assert.equal(P.paymentById(id).paid_source, 'manual');
});

test('a verified event for an unknown charge is 422 for reconciliation', () => {
  const broken = { verifyWebhook: () => ({ kind: 'settled', chargeId: 1e9, processorReference: 'x', amountAgorot: 1 }) };
  const orig = console.error; console.error = () => {};
  try {
    // An unknown charge maps to 422; a thrown non-confirmPayment error maps to 500.
    assert.deepEqual(W.handlePaymentWebhook('{}', signed, broken), { status: 422 });
  } finally { console.error = orig; }
});

test('bad signature: 401 and the charge is not paid', () => {
  const id = charge();
  assert.deepEqual(W.handlePaymentWebhook(body(id, 'tx-2'), new Headers({ 'x-sig': 'bad' }), fake), { status: 401 });
  assert.equal(P.paymentById(id).status, 'owed');
});

test('a verifier that throws on garbage is a 401, not a 500', () => {
  assert.deepEqual(W.handlePaymentWebhook('not json', signed, fake), { status: 401 });
});

test('valid event pays the charge with processor provenance; replay is 200 with no second change', () => {
  const id = charge();
  assert.deepEqual(W.handlePaymentWebhook(body(id, 'tx-3'), signed, fake), { status: 200 });
  const row = P.paymentById(id);
  assert.equal(row.status, 'paid'); assert.equal(row.paid_source, 'processor'); assert.equal(row.paid_reference, 'tx-3');
  assert.deepEqual(W.handlePaymentWebhook(body(id, 'tx-3'), signed, fake), { status: 200 });
  assert.equal(P.paymentById(id).paid_reference, 'tx-3');
});

test('amount mismatch is a 409 and the charge stays owed', () => {
  const id = charge();
  assert.deepEqual(W.handlePaymentWebhook(body(id, 'tx-4', 100), signed, fake), { status: 409 });
  assert.equal(P.paymentById(id).status, 'owed');
});

test('unknown charge is 404-class (422), void charge and reference conflicts are 409', () => {
  assert.deepEqual(W.handlePaymentWebhook(body(987654, 'tx-5'), signed, fake), { status: 422 });
  const v = charge(); P.setPaymentStatus([v], 'void');
  assert.deepEqual(W.handlePaymentWebhook(body(v, 'tx-6'), signed, fake), { status: 409 });
  const a = charge(); const b = charge();
  assert.equal(W.handlePaymentWebhook(body(a, 'tx-7'), signed, fake).status, 200);
  assert.deepEqual(W.handlePaymentWebhook(body(b, 'tx-7'), signed, fake), { status: 409 });
  assert.equal(P.paymentById(b).status, 'owed');
  assert.deepEqual(W.handlePaymentWebhook(body(a, 'tx-8'), signed, fake), { status: 409 });
});

test('malformed verified events (non-integer ids/amounts, empty reference) are 400 and change nothing', () => {
  const id = charge();
  const bad = { verifyWebhook: () => ({ kind: 'settled', chargeId: id, processorReference: '', amountAgorot: 12000 }) };
  assert.deepEqual(W.handlePaymentWebhook('{}', signed, bad), { status: 400 });
  const frac = { verifyWebhook: () => ({ kind: 'settled', chargeId: id, processorReference: 'tx-9', amountAgorot: 120.5 }) };
  assert.deepEqual(W.handlePaymentWebhook('{}', signed, frac), { status: 400 });
  assert.equal(P.paymentById(id).status, 'owed');
});
