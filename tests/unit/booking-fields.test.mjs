import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBookingFields, BOOKING_FIELD_LIMITS } from '../../src/lib/server/booking-fields.ts';

const valid = () => ({ name: '  דנה כהן ', subject: 'מתמטיקה', phone: '050-123-4567', level: 'כיתה י', request: 'פונקציות' });

test('trims the text fields and accepts a normal booking', () => {
  const body = { ...valid(), subject: ' מתמטיקה ', phone: ' 0501234567 ', level: ' כיתה י ' };
  assert.equal(checkBookingFields(body), null);
  assert.deepEqual([body.name, body.subject, body.phone, body.level], ['דנה כהן', 'מתמטיקה', '0501234567', 'כיתה י']);
});

test('a field sent as an object or array is incomplete, never "[object Object]"', () => {
  for (const key of ['name', 'subject', 'phone', 'level']) {
    for (const bad of [{ a: 1 }, ['x'], 5, true]) {
      assert.equal(checkBookingFields({ ...valid(), [key]: bad }), 'incomplete', `${key}=${JSON.stringify(bad)}`);
    }
  }
});

test('a note sent as an object is dropped rather than stringified; a number keeps its text', () => {
  const body = { ...valid(), request: { a: 1 }, topic: ['x'] };
  assert.equal(checkBookingFields(body), null);
  assert.equal('request' in body, false);
  assert.equal('topic' in body, false);
  const numeric = { ...valid(), request: 5 };
  assert.equal(checkBookingFields(numeric), null);
  assert.equal(numeric.request, '5');
  const flag = { ...valid(), topic: false };
  assert.equal(checkBookingFields(flag), null);
  assert.equal(flag.topic, 'false', 'a boolean note keeps its text');
});

test('over-long values are refused', () => {
  for (const [key, max] of Object.entries(BOOKING_FIELD_LIMITS)) {
    const fill = key === 'phone' ? n => '050 123 4567'.padEnd(n, '-') : n => 'א'.repeat(n);
    assert.equal(checkBookingFields({ ...valid(), [key]: fill(max) }), null, `${key} at the limit`);
    assert.equal(checkBookingFields({ ...valid(), [key]: fill(max + 1) }), 'too-long', `${key} past the limit`);
  }
});

test('a valid number padded inside with spaces to any length is still refused', () => {
  assert.equal(checkBookingFields({ ...valid(), phone: '0501234567' + ' '.repeat(100_000) + '1' }), 'too-long');
});

test('the phone must be an Israeli number, as the form already requires', () => {
  for (const ok of ['0501234567', '+972 50 123 4567', '03-1234567']) assert.equal(checkBookingFields({ ...valid(), phone: ok }), null, ok);
  for (const bad of ['12', 'call me', '0'.repeat(20)]) assert.equal(checkBookingFields({ ...valid(), phone: bad }), 'phone', bad);
});

test('missing fields are left for the completeness check', () => {
  assert.equal(checkBookingFields({ name: 'דנה' }), null);
  assert.equal(checkBookingFields({ ...valid(), subject: null }), null, 'a null subject falls back to the default subject');
});
