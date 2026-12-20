// Pure helpers the import uses to read the old database: skill keys, corrected statuses, grades, levels, names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { masterKeyFor, TEMPLATE_PREFIX } from '../../../../frontend/lib/tree/legacy-keys.ts';
import { currentOldStatuses, colorForOldStatus, parseOldGrade, levelsFor, splitName } from '../../../../frontend/lib/server/import/legacy.ts';

const master = JSON.parse(readFileSync('templates/tree/master-tree.json', 'utf8'));
const masterSkills = new Set(master.topics.flatMap((t) => t.skills.map((s) => s.key)));

test('the key prefixes match the merged master tree', () => {
  const sampled = [];
  for (const file of readdirSync('templates/plans').filter((f) => f.endsWith('.json'))) {
    const t = JSON.parse(readFileSync(`templates/plans/${file}`, 'utf8'));
    const keys = t.topics.flatMap((top) => top.branches.flatMap((b) => b.skills.map((s) => s.key)));
    for (let i = 0; i < keys.length; i += 15) sampled.push([t.id, keys[i]]);
  }
  assert.ok(sampled.length >= 20, `sampled ${sampled.length}`);
  for (const [id, key] of sampled) {
    const k = masterKeyFor(id, key);
    assert.ok(masterSkills.has(k), `${id}:${key} → ${k}`);
  }
  assert.equal(Object.keys(TEMPLATE_PREFIX).length, 9);
});

test('foundation references use their own template', () => {
  assert.equal(masterKeyFor('math-9', 'math-7:num.signed.concept'), 'g7.num.signed.concept');
  assert.equal(masterKeyFor('math-5u', 'func.basics.linquad'), 'hs.func.basics.linquad');
});

test('foundation containers and unknown templates give null', () => {
  assert.equal(masterKeyFor('math-9', 'foundations:math-7'), null);
  assert.equal(masterKeyFor('math-99', 'alg.expr.distrib'), null);
  assert.equal(masterKeyFor('math-9', 'math-99:alg.expr.distrib'), null);
});

const ev = (id, status, corrects = null, node = 7) => ({ id, nodeId: node, status, corrects, at: `2026-01-0${id}T10:00:00.000Z` });

test('a corrected status seeds the corrected value, at the corrected event\'s place', () => {
  const events = [ev(1, 'started'), ev(2, 'independent'), ev(3, 'needs_review', 1)];
  assert.equal(currentOldStatuses(events).get(7).status, 'independent');
  assert.equal(currentOldStatuses(events).get(7).eventId, 2);
  const more = [...events, ev(4, 'with_help', 2)];
  const cur = currentOldStatuses(more).get(7);
  assert.deepEqual(cur, { status: 'with_help', at: '2026-01-04T10:00:00.000Z', eventId: 4 });
});

test('a correction of a correction resolves to the newest', () => {
  const cur = currentOldStatuses([ev(1, 'started'), ev(2, 'guided', 1), ev(3, 'independent', 2)]).get(7);
  assert.equal(cur.status, 'independent');
  assert.equal(cur.eventId, 3);
});

test('a correction of a missing event stands at its own place', () => {
  const cur = currentOldStatuses([ev(1, 'started'), ev(2, 'guided', 99)]).get(7);
  assert.deepEqual([cur.status, cur.eventId], ['guided', 2]);
});

test('a correction cycle does not hang', () => {
  const r = currentOldStatuses([ev(1, 'started', 2), ev(2, 'guided', 1)]);
  assert.ok(r instanceof Map);
});

test('not checked leaves the node out', () => {
  const r = currentOldStatuses([ev(1, 'independent', null, 8), ev(2, 'not_checked', null, 8), ev(3, 'started', null, 9)]);
  assert.equal(r.has(8), false);
  assert.equal(r.get(9).status, 'started');
});

test('events are read by id, whatever their order', () => {
  assert.equal(currentOldStatuses([ev(2, 'independent'), ev(1, 'started')]).get(7).status, 'independent');
});

test('old statuses map to the spec\'s colors', () => {
  assert.deepEqual(
    ['independent', 'with_help', 'guided', 'started', 'needs_review', 'not_checked'].map(colorForOldStatus),
    ['green', 'yellow', 'yellow', 'yellow', 'red', null],
  );
});

test('grades parse from labels, letters, digits and templates', () => {
  const cases = [
    ['כיתה ז', [], 7], ['כיתה ג-ד', [], 4], ['יא', [], 11], ['10', [], 10], [null, ['math-8'], 8], [null, ['math-4u'], null], ['גן', [], null],
    ['כיתה א–ב', [], 2], ['ה–ו', [], 6], ['  כיתה יב  ', [], 12], ['13', [], null], ['', ['math-1-2'], 2], [null, ['math-4u', 'math-9'], 9],
    ['גן', ['math-7'], 7],
  ];
  for (const [label, templates, want] of cases) assert.equal(parseOldGrade(label, templates), want, `${label} ${templates}`);
});

test('levels come from units, then the enrollment text, else all three', () => {
  assert.deepEqual(levelsFor(11, 4, null), { levels: [4], guessed: false });
  assert.deepEqual(levelsFor(11, null, '5 יח"ל'), { levels: [5], guessed: false });
  assert.deepEqual(levelsFor(12, null, null), { levels: [3, 4, 5], guessed: true });
  assert.deepEqual(levelsFor(8, 4, null), { levels: [], guessed: false });
  assert.deepEqual(levelsFor(10, 7, 'מתמטיקה'), { levels: [3, 4, 5], guessed: true });
});

test('names split into first and last', () => {
  assert.deepEqual(splitName('Dana  Testname'), { firstName: 'Dana', lastName: 'Testname' });
  assert.deepEqual(splitName('Dana Ben Test'), { firstName: 'Dana', lastName: 'Ben Test' });
  assert.equal(splitName('Dana'), null);
  assert.equal(splitName('   '), null);
  assert.equal(splitName(`Dana ${'x'.repeat(61)}`), null);
});
