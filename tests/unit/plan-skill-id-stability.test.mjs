import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadTemplates } from '../../src/lib/server/plans/templates.ts';

/**
 * Snapshot of every shipped skill key (and its topic/branch parent path) across
 * the original six templates. Existing student plans copy template keys into
 * `plan_nodes` with `UNIQUE(plan_id, key)`, and lesson reports / game evidence
 * reference those keys. Renaming, removing, or re-parenting a shipped key would
 * silently break matching against existing plans — templates must evolve
 * append-only.
 */
const FIXTURE_PATH = fileURLToPath(new URL('./fixtures/plan-skill-keys.json', import.meta.url));
const baseline = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));

/**
 * Collects every skill key in `template` mapped to its `{ topic, branch }` path.
 */
function skillPathsOf(template) {
  const map = new Map();
  for (const topic of template.topics) {
    for (const branch of topic.branches) {
      for (const skill of branch.skills) {
        map.set(skill.key, { topic: topic.key, branch: branch.key });
      }
    }
  }
  return map;
}

/**
 * Returns every stability violation between `snapshot` and the loaded `templates`.
 * Empty array means every previously shipped template and skill key is intact
 * at its original topic/branch path (additions are allowed).
 */
function findStabilityViolations(snapshot, templates) {
  const byId = new Map(templates.map(t => [t.id, t]));
  const violations = [];

  for (const [templateId, expectedSkills] of Object.entries(snapshot)) {
    const template = byId.get(templateId);
    if (!template) {
      violations.push(`template ${templateId} is missing`);
      continue;
    }
    const actual = skillPathsOf(template);
    for (const [skillKey, expectedPath] of Object.entries(expectedSkills)) {
      const actualPath = actual.get(skillKey);
      if (!actualPath) {
        violations.push(`${templateId}: skill key "${skillKey}" was removed or renamed`);
        continue;
      }
      if (actualPath.topic !== expectedPath.topic || actualPath.branch !== expectedPath.branch) {
        violations.push(
          `${templateId}: skill key "${skillKey}" moved from ${expectedPath.topic}/${expectedPath.branch} to ${actualPath.topic}/${actualPath.branch}`,
        );
      }
    }
  }

  return violations;
}

test('baseline snapshot covers all six original templates (~212 keys)', () => {
  assert.deepEqual(
    Object.keys(baseline).sort(),
    ['math-4u', 'math-5-6', 'math-5u', 'math-7', 'math-8', 'math-9'],
  );
  const total = Object.values(baseline).reduce((sum, skills) => sum + Object.keys(skills).length, 0);
  assert.equal(total, 212);
});

test('every previously shipped skill key and topic/branch path remains intact in production templates', () => {
  const templates = loadTemplates();
  const violations = findStabilityViolations(baseline, templates);
  assert.deepEqual(violations, []);
});

test('stability check allows append-only additions and catches removals, renames, and re-parenting', () => {
  const sampleTemplate = () => ({
    id: 'demo',
    topics: [
      {
        key: 't1',
        title: 'T1',
        branches: [
          {
            key: 't1.b1',
            title: 'B1',
            skills: [
              { key: 't1.b1.s1', title: 'S1' },
              { key: 't1.b1.s2', title: 'S2' },
            ],
          },
          {
            key: 't1.b2',
            title: 'B2',
            skills: [{ key: 't1.b2.s3', title: 'S3' }],
          },
        ],
      },
    ],
  });
  const snap = {
    demo: {
      't1.b1.s1': { topic: 't1', branch: 't1.b1' },
      't1.b1.s2': { topic: 't1', branch: 't1.b1' },
      't1.b2.s3': { topic: 't1', branch: 't1.b2' },
    },
  };

  // Append-only skill and extra template pass cleanly.
  const extended = sampleTemplate();
  extended.topics[0].branches[0].skills.push({ key: 't1.b1.s4', title: 'S4' });
  const extra = { id: 'other', topics: [] };
  assert.deepEqual(findStabilityViolations(snap, [extended, extra]), []);

  // Removing a skill fails.
  const removed = sampleTemplate();
  removed.topics[0].branches[0].skills.pop();
  assert.match(findStabilityViolations(snap, [removed]).join('\n'), /t1\.b1\.s2.*removed or renamed/);

  // Renaming a skill fails.
  const renamed = sampleTemplate();
  renamed.topics[0].branches[0].skills[0].key = 't1.b1.s1_new';
  assert.match(findStabilityViolations(snap, [renamed]).join('\n'), /t1\.b1\.s1.*removed or renamed/);

  // Re-parenting a skill to a different branch fails.
  const reparented = sampleTemplate();
  const moved = reparented.topics[0].branches[0].skills.pop();
  reparented.topics[0].branches[1].skills.push(moved);
  assert.match(findStabilityViolations(snap, [reparented]).join('\n'), /t1\.b1\.s2.*moved/);

  // Missing template fails.
  assert.match(findStabilityViolations(snap, []).join('\n'), /demo.*missing/);
});
