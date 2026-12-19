import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isIsraeliPhone, waNumber } from '../../../frontend/lib/shared/contact.ts';

test('booking accepts the ways a family writes or autofills an Israeli number', () => {
  for (const phone of ['0541234567', '054-123 4567', '054.123.4567', '(054) 1234567', '+972541234567', '+972 54-123-4567', '+972-054-1234567', '086812345']) {
    assert.equal(isIsraeliPhone(phone), true, phone);
  }
  for (const phone of ['', '541234567', '054123', '+1 212 555 0100', '054-abc-4567']) {
    assert.equal(isIsraeliPhone(phone), false, phone);
  }
});

test('wa.me gets international digits', () => {
  for (const phone of ['0541234567', '054-123 4567', '+972 54-123-4567', '+972-054-1234567', '972541234567']) {
    assert.equal(waNumber(phone), '972541234567', phone);
  }
});
