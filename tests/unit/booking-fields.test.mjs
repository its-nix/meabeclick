import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBookingFields, BOOKING_FIELD_LIMITS } from '../../src/lib/server/booking-fields.ts';

const valid = () => ({ name: '  דנה כהן ', subject: 'מתמטיקה', phone: '050-123-4567', level: 'כיתה י', request: 'פונקציות' });

test('trims the text fields and accepts a normal booking', () => {
  const body = valid();
  assert.equal(checkBookingFields(body), null);
  assert.equal(body.name, 'דנה כהן');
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
});

test('over-long values are refused', () => {
  for (const [key, max] of Object.entries(BOOKING_FIELD_LIMITS)) {
    assert.equal(checkBookingFields({ ...valid(), [key]: 'א'.repeat(max) }), null, `${key} at the limit`);
    assert.equal(checkBookingFields({ ...valid(), [key]: 'א'.repeat(max + 1) }), 'too-long', `${key} past the limit`);
  }
});

test('the phone must be an Israeli number, as the form already requires', () => {
  for (const ok of ['0501234567', '+972 50 123 4567', '03-1234567']) assert.equal(checkBookingFields({ ...valid(), phone: ok }), null, ok);
  for (const bad of ['12', 'call me', '0'.repeat(40)]) assert.equal(checkBookingFields({ ...valid(), phone: bad }), 'phone', bad);
});

test('missing fields are left for the completeness check', () => {
  assert.equal(checkBookingFields({ name: 'דנה' }), null);
});
