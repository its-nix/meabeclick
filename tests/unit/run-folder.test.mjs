import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileRunFolder } from '../../src/lib/server/native-learning/run-folder.ts';

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'run-folder-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const context = { templateId: 'math-3u', skillKeys: ['stats.normal.curve'], subject: 'math', artifactType: 'slides', role: 'generator' };
const runContext = { ...context, artifactTypes: ['slides'] };
const rule = (id, level, scopeKey, extra) => ({ id, level, scopeKey, guidance: 'Rule ' + id, target: 'both', artifactType: 'any', revokedAt: null, ...extra });
const rules = [
  rule(1, 2, 'math-3u:stats.normal.curve'),
  rule(2, 2, 'math-3u:stats.normal'),
  rule(3, 2, 'math-3u:stats'),
  rule(4, 3, 'math-3u', { target: 'generator' }),
  rule(5, 4, 'math', { target: 'reviewer' }),
  rule(6, 5, null),
  rule(7, 4, 'math', { artifactType: 'slides' }),
  rule(8, 4, 'math', { artifactType: 'homework' }),
  rule(9, 4, 'math', { artifactType: 'game' }),
  rule(10, 5, null, { artifactType: 'chat' }),
  rule(11, 3, 'math-4u'),
  rule(12, 4, 'physics'),
  rule(13, 5, null, { revokedAt: '2026-12-01' }),
  rule(14, 2, 'math-3u:stats.norm'),
  rule(15, 2, 'math-4u:stats.normal'),
  rule(16, 5, null, { target: 'reviewer' }),
  rule(17, 5, null, { target: 'generator', artifactType: 'chat' }),
  rule(18, 5, null, { target: 'generator' }),
];

test('selects active guidance by level, role and artifact', async () => {
  const { selectRules } = await import('../../src/lib/server/learning-feedback/rules.ts');
  const ids = overrides => selectRules({ ...context, ...overrides }, rules).map(r => r.id);
  assert.deepEqual(ids({}), [6, 18, 7, 4, 1, 2, 3]);
  assert.deepEqual(ids({ role: 'reviewer' }), [6, 16, 5, 7, 1, 2, 3]);
  assert.deepEqual(ids({ artifactType: 'homework' }), [6, 18, 8, 4, 1, 2, 3]);
  assert.deepEqual(ids({ artifactType: 'game' }), [6, 18, 9, 4, 1, 2, 3]);
  assert.deepEqual(ids({ role: 'chat', artifactType: 'chat' }), [6, 10, 17, 18]);
  assert.deepEqual(ids({ subject: 'physics', templateId: null, skillKeys: [] }), [6, 18, 12]);
  assert.deepEqual(ids({ skillKeys: ['math-3u:stats.normal'] }), [6, 18, 7, 4, 2, 3]);
});

test('compiles all selected levels into AGENTS.md with a deterministic hash and applied ids', async t => {
  const firstDir = await scratch(t);
  const first = await compileRunFolder(firstDir, { rules, context: runContext });
  assert.deepEqual(first, await compileRunFolder(await scratch(t), { rules: [...rules].reverse(), context: runContext }));
  assert.deepEqual(first.files, ['AGENTS.md']);
  assert.deepEqual(await readdir(firstDir), first.files);
  assert.deepEqual(first.policyIds, [6, 18, 7, 4, 1, 2, 3]);
  const contents = await readFile(join(firstDir, 'AGENTS.md'), 'utf8');
  assert.match(contents, /Level 5[\s\S]*Rule 6[\s\S]*Level 4[\s\S]*\[slides\] Rule 7[\s\S]*Level 3[\s\S]*Rule 4[\s\S]*Level 2[\s\S]*Rule 1\b[\s\S]*Rule 2[\s\S]*Rule 3/);
  assert.doesNotMatch(contents, /Rule (5|8|9|10|11|12|13|14|15|16)\b/);
  assert.equal(first.hash, createHash('sha256').update(JSON.stringify([['AGENTS.md', contents]])).digest('hex'));
  const changed = async id => compileRunFolder(await scratch(t), {
    context: runContext, rules: rules.map(r => r.id === id ? { ...r, guidance: 'Changed guidance' } : r),
  });
  assert.equal((await changed(5)).hash, first.hash);
  assert.equal((await changed(8)).hash, first.hash);
  assert.notEqual((await changed(2)).hash, first.hash);
});

test('a booking compiles 100 matching math rules and one matching topic rule', async t => {
  const mathRules = Array.from({ length: 100 }, (_, i) => rule(i + 1, 4, 'math'));
  const topicRule = rule(101, 2, 'math-3u:stats', { guidance: 'Include a worked statistics example.' });
  const dir = await scratch(t);
  const mixed = await compileRunFolder(dir, { context: runContext, rules: [...mathRules, topicRule] });
  assert.deepEqual(mixed.policyIds, [...mathRules.map(rule => rule.id), topicRule.id]);
  const guidance = await readFile(join(dir, 'AGENTS.md'), 'utf8');
  assert.match(guidance, /Level 4[\s\S]*Rule 100\b/);
  assert.match(guidance, /Level 2[\s\S]*Include a worked statistics example\./);
});

test('enforces the per-level count and aggregate UTF-8 byte limits before writing', async t => {
  const hundred = Array.from({ length: 100 }, (_, i) => rule(i + 1, 4, 'math'));
  const atLimit = await compileRunFolder(await scratch(t), { context: runContext, rules: [...hundred, rule(101, 4, 'physics')] });
  assert.equal(atLimit.policyIds.length, 100);
  const dir = await scratch(t);
  for (const rules of [
    [...hundred, rule(101, 4, 'math')],
    [rule(1, 2, 'math-3u:stats', { guidance: 'א'.repeat(16001) })],
  ]) {
    await assert.rejects(compileRunFolder(dir, { context: runContext, rules }), /native_feedback_policy_limit/);
    assert.deepEqual(await readdir(dir), []);
  }
});
