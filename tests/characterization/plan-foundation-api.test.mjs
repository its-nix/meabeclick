// attach_foundation through the real endpoint, against the shipped templates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startServer, login } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

const skillsOf = (tree) => tree.flatMap(t => t.branches).flatMap(b => b.skills);
const post = (baseUrl, planId, cookie, body) => fetch(`${baseUrl}/api/plans/${planId}/events`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: JSON.stringify(body),
});

async function grade9Plan(baseUrl, cookie) {
  const booked = await fetch(`${baseUrl}/api/book`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'נועה לוי', subject: 'מתמטיקה', level: 'כיתה ט',
      phone: '0501234567', email: 'found@example.com', durationMin: 90,
      ...bookableSlot({ day: 1, hour: 10, minutes: 90 }),
    }),
  }).then(r => r.json());
  const created = await fetch(`${baseUrl}/api/plans`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ code: booked.portal.code, subject: 'מתמטיקה', templateId: 'math-9', goal: 'חיזוק' }),
  });
  const raw = await created.text();
  assert.equal(created.status, 200, raw);
  const { plan, tree } = JSON.parse(raw);
  return { planId: plan.id, tree };
}

test('attach_foundation needs a tutor session', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const res = await fetch(`${baseUrl}/api/plans/1/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'attach_foundation', nodeId: 1, refs: ['math-7:alg.expr.like'] }),
    });
    assert.equal(res.status, 401);
  } finally { await stop(); }
});

test('a struggling grade-9 skill is offered a grade-7 foundation, which blocks it once attached', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const cookie = await login(baseUrl);
    const { planId, tree } = await grade9Plan(baseUrl, cookie);
    const target = skillsOf(tree).find(s => s.key === 'alg.expr.distrib');
    assert.equal(target.foundationSuggestions, undefined, 'unassessed: no suggestion');

    let res = await post(baseUrl, planId, cookie, { type: 'status', nodeId: target.id, status: 'needs_review' });
    assert.equal(res.status, 200);
    const struggling = skillsOf((await res.json()).tree).find(s => s.id === target.id);
    assert.deepEqual(struggling.foundationSuggestions.map(f => f.ref), ['math-7:alg.expr.like']);

    res = await post(baseUrl, planId, cookie, { type: 'attach_foundation', nodeId: target.id, refs: ['math-7:alg.expr.like'] });
    const raw = await res.text();
    assert.equal(res.status, 200, raw);
    const body = JSON.parse(raw);
    const after = skillsOf(body.tree);
    const foundation = after.find(s => s.key === 'math-7:alg.expr.like');
    assert.equal(foundation.status, 'not_checked');
    const blocked = after.find(s => s.id === target.id);
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.foundationSuggestions, undefined);
    assert.ok(body.tree.some(t => t.title === 'יסודות וחיזוק'));

    // Repeating it is harmless.
    res = await post(baseUrl, planId, cookie, { type: 'attach_foundation', nodeId: target.id, refs: ['math-7:alg.expr.like'] });
    assert.equal(res.status, 200);
    assert.equal(skillsOf((await res.json()).tree).filter(s => s.key === 'math-7:alg.expr.like').length, 1);
  } finally { await stop(); }
});

test('attach_foundation refuses bad input with a 400, never a 500', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const cookie = await login(baseUrl);
    const { planId, tree } = await grade9Plan(baseUrl, cookie);
    const target = skillsOf(tree)[0];
    for (const refs of [undefined, [], 'math-7:alg.expr.like', [5], ['math-7:nope'], ['math-9:alg.expr.factor']]) {
      const res = await post(baseUrl, planId, cookie, { type: 'attach_foundation', nodeId: target.id, refs });
      assert.equal(res.status, 400, JSON.stringify(refs));
    }
    const topic = tree[0];
    assert.equal((await post(baseUrl, planId, cookie, { type: 'attach_foundation', nodeId: topic.id, refs: ['math-7:alg.expr.like'] })).status, 400);
    assert.equal((await post(baseUrl, planId, cookie, { type: 'attach_foundation', nodeId: 99999, refs: ['math-7:alg.expr.like'] })).status, 404);
  } finally { await stop(); }
});

test('foundation attachments respect the subject and grade of the target skill', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'foundation-catalog-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await symlink(resolve('build'), join(cwd, 'build'));
  const catalog = join(cwd, 'templates/plans');
  await cp('templates/plans', catalog, { recursive: true });
  const earlier = JSON.parse(await readFile(join(catalog, 'math-7.json'), 'utf8'));
  await writeFile(join(catalog, 'science-7.json'), JSON.stringify({ ...earlier, id: 'science-7', subject: 'מדעים' }));
  const { baseUrl, stop } = await startServer({ cwd });
  try {
    const cookie = await login(baseUrl);
    const { planId, tree } = await grade9Plan(baseUrl, cookie);
    const attach = (nodeId, refs) => post(baseUrl, planId, cookie, { type: 'attach_foundation', nodeId, refs });
    const target = skillsOf(tree)[0];
    const math8 = JSON.parse(await readFile(join(catalog, 'math-8.json'), 'utf8'));
    const ref = 'math-8:' + math8.topics[0].branches[0].skills[0].key;
    assert.equal((await attach(target.id, [ref, 'science-7:alg.expr.like'])).status, 400);
    const result = await attach(target.id, [ref]);
    assert.equal(result.status, 200);
    const copied = skillsOf((await result.json()).tree).find(s => s.key === ref);
    const senior = JSON.parse(await readFile(join(catalog, 'math-4u.json'), 'utf8'));
    const later = senior.id + ':' + senior.topics[0].branches[0].skills[0].key;
    assert.equal((await attach(copied.id, [later])).status, 400);
    assert.equal((await attach(copied.id, ['science-7:alg.expr.like'])).status, 400);
    const earlierRef = 'math-7:alg.expr.like';
    const otherAttachment = await attach(target.id, [earlierRef]);
    assert.equal(otherAttachment.status, 200);
    const grade7Node = skillsOf((await otherAttachment.json()).tree).find(s => s.key === earlierRef);
    assert.equal((await attach(grade7Node.id, [ref])).status, 400);
    assert.equal((await attach(copied.id, [earlierRef])).status, 200);
  } finally { await stop(); }
});
