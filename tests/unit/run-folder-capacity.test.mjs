// Regression for independent-review finding F-31e7aabcfbeb841f: the 100-rule cap
// applies per level, so a booking with 100 matching level-4 rules and one
// matching level-2 rule compiles all 101 policies instead of throwing
// native_feedback_policy_limit before Codex runs.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileRunFolder } from '../../src/lib/server/native-learning/run-folder.ts';

const runContext = {
  templateId: 'math-3u', skillKeys: ['stats.normal.curve'], subject: 'math',
  artifactType: 'slides', artifactTypes: ['slides'], role: 'generator',
};
const rule = (id, level, scopeKey, guidance = 'Rule ' + id) =>
  ({ id, level, scopeKey, guidance, target: 'both', artifactType: 'any', revokedAt: null });

test('100 matching level-4 rules plus one matching level-2 rule compile all 101 policy IDs', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'run-folder-capacity-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mathRules = Array.from({ length: 100 }, (_, i) => rule(i + 1, 4, 'math'));
  const topicRule = rule(101, 2, 'math-3u:stats', 'Include a worked statistics example.');

  const compiled = await compileRunFolder(dir, { context: runContext, rules: [...mathRules, topicRule] });

  assert.equal(compiled.policyIds.length, 101);
  assert.deepEqual(compiled.policyIds, [...mathRules.map(r => r.id), topicRule.id]);
  const guidance = await readFile(join(dir, 'AGENTS.md'), 'utf8');
  assert.match(guidance, /Level 4[\s\S]*Rule 1\b[\s\S]*Rule 100\b/, 'every level-4 rule is in the level-4 section');
  assert.match(guidance, /Level 2[\s\S]*Include a worked statistics example\./, 'the level-2 section is present');
});
