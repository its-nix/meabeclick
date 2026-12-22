import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBookingForm } from '../../../../frontend/lib/server/booking/request.ts';
import { bookingTopics } from '../../../../frontend/lib/tree/topics.ts';
import { fixture } from '../tree-fixture.mjs';

const master = fixture();
const START = '2026-12-21T10:00:00.000Z';

function form(over = {}, files = []) {
  const f = new FormData();
  const fields = {
    firstName: ' Dana ', lastName: 'Cohen', grade: '8', topic: 'alg.mid', note: '', minutes: '90', start: START,
    mode: 'online', email: 'Parent@Example.com', phone: '050-123-4567', ...over,
  };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) f.set(k, v);
  for (const file of files) f.append('file', file);
  return f;
}

test('a complete form parses', () => {
  const r = parseBookingForm(form({ studentEmail: 'kid@example.com' }), master);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.value, {
    firstName: 'Dana', lastName: 'Cohen', grade: 8, levels: [], topicKey: 'alg.mid', topicOther: null, note: '',
    minutes: 90, start: START, end: '2026-12-21T11:30:00.000Z', mode: 'online', email: 'parent@example.com',
    phone: '0501234567', studentEmail: 'kid@example.com', forStudent: null, tutorId: null,
  });
  assert.deepEqual(r.files, []);
});

test('each missing required field is named', () => {
  const r = parseBookingForm(new FormData(), master);
  assert.equal(r.ok, false);
  for (const k of ['firstName', 'lastName', 'grade', 'topicKey', 'minutes', 'start', 'mode', 'email', 'phone']) {
    assert.equal(r.errors[k], 'required', k);
  }
  const bad = parseBookingForm(form({ email: 'nope', phone: '12', minutes: '60', mode: 'car', start: 'soon', grade: '13' }), master);
  assert.deepEqual(
    { email: bad.errors.email, phone: bad.errors.phone, minutes: bad.errors.minutes, mode: bad.errors.mode, start: bad.errors.start, grade: bad.errors.grade },
    { email: 'email', phone: 'phone', minutes: 'minutes', mode: 'mode', start: 'start', grade: 'grade' },
  );
  assert.equal(parseBookingForm(form({ firstName: 'x'.repeat(61) }), master).errors.firstName, 'too-long');
  assert.equal(parseBookingForm(form({ note: 'x'.repeat(1001) }), master).errors.note, 'too-long');
});

test('grade 11 needs a level and "not sure" means all levels', () => {
  assert.equal(parseBookingForm(form({ grade: '11', topic: 'hs.four' }), master).errors.levels, 'levels');
  const sure = parseBookingForm(form({ grade: '11', level: '5', topic: 'hs.four' }), master);
  assert.deepEqual(sure.value.levels, [5]);
  const unsure = parseBookingForm(form({ grade: '11', level: 'unsure', topic: 'hs.four' }), master);
  assert.deepEqual(unsure.value.levels, [3, 4, 5]);
  assert.deepEqual(parseBookingForm(form({ level: '5' }), master).value.levels, [], 'below grade 10 there is no level');
});

test('a topic outside the grade is refused', () => {
  assert.equal(parseBookingForm(form({ topic: 'alg.top' }), master).errors.topicKey, 'topic');
  assert.equal(parseBookingForm(form({ topic: 'no.such' }), master).errors.topicKey, 'topic');
  const other = parseBookingForm(form({ topic: 'other', topicOther: '  שברים  ' }), master);
  assert.equal(other.value.topicKey, null);
  assert.equal(other.value.topicOther, 'שברים');
  assert.equal(parseBookingForm(form({ topic: 'other' }), master).errors.topicOther, 'required');
});

test('the student choice is new, a student id, or nothing', () => {
  assert.equal(parseBookingForm(form({ forStudent: 'new' }), master).value.forStudent, 'new');
  assert.equal(parseBookingForm(form({ forStudent: '7' }), master).value.forStudent, 7);
  assert.equal(parseBookingForm(form({ forStudent: 'x' }), master).errors.forStudent, 'student');
});

test('up to 20 files are taken, whatever their size; more is refused', () => {
  const small = () => new File([new Uint8Array(10)], 'a.pdf');
  assert.equal(parseBookingForm(form({}, Array.from({ length: 20 }, small)), master).files.length, 20);
  assert.equal(parseBookingForm(form({}, Array.from({ length: 21 }, small)), master).errors.files, 'too-long');
  const big = parseBookingForm(form({}, [new File([new Uint8Array(30 * 1024 * 1024)], 'big.pdf')]), master);
  assert.equal(big.ok, true, 'a file over the size limit is skipped when booking, not refused here');
  const ok = parseBookingForm(form({}, [small(), new File([], '')]), master);
  assert.equal(ok.files.length, 1, 'an empty file input is ignored');
});

test('bookingTopics lists only topics in scope, by strand', () => {
  const eight = bookingTopics(master, { grade: 8, levels: [] });
  assert.deepEqual(eight.map(s => [s.strand, s.topics.map(t => t.key)]), [
    ['numbers', ['num.band']], ['algebra', ['alg.mid', 'alg.base']], ['geometry', ['geo.only']], ['data', ['dat.only']],
  ]);
  assert.equal(eight[1].title, 'אלגברה');
  assert.equal(eight[1].topics[0].emoji, '🪜');
  const eleven = bookingTopics(master, { grade: 11, levels: [4] });
  assert.deepEqual(eleven.find(s => s.strand === 'functions').topics.map(t => t.key), ['hs.four']);
});

test('bookingTopics puts the grade\'s own topics first, then earlier grades, newest first', () => {
  const eight = bookingTopics(master, { grade: 8, levels: [] });
  assert.deepEqual(eight.find(s => s.strand === 'algebra').topics.map(t => t.key), ['alg.mid', 'alg.base']);
  const nine = bookingTopics(master, { grade: 9, levels: [] });
  assert.deepEqual(nine.find(s => s.strand === 'algebra').topics.map(t => t.key), ['alg.top', 'alg.mid', 'alg.base']);
});
