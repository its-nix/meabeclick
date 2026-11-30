import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'plan-foundations-')), 'results.db');
const E = await import('../../src/lib/server/entities.ts');
const S = await import('../../src/lib/server/plans/store.ts');
const V = await import('../../src/lib/server/plans/view.ts');
const T = await import('../../src/lib/server/plans/templates.ts');
const { suggestStatus } = await import('../../src/lib/server/plans/suggest.ts');
const { handle } = await import('../../src/lib/server/db.ts');

const skill = (key, title, extra = {}) => ({ key, title, ...extra });
const template = (id, grade, skills) => ({
  id, version: 1, subject: 'מתמטיקה', track: id, reviewed: null, grades: [grade],
  topics: [{ key: 't', title: 'נושא', branches: [{ key: 'b', title: 'ענף', skills }] }],
});

/* Fixture catalog: a grade-11 template whose differentiation skill points at
   grade-9 factoring, which itself requires grade-9 expansion. */
const g9 = template('g9', 'כיתה ט', [
  skill('alg.expand', 'פתיחת סוגריים'),
  skill('alg.factor', 'פירוק לגורמים', { requires: ['alg.expand'] }),
  skill('geo.similar', 'דמיון משולשים'),
]);
const g11 = template('g11', 'כיתה יא', [
  skill('calc.diff', 'גזירה של פולינום', { foundationRequires: ['g9:alg.factor'] }),
  skill('calc.use', 'חקירת פונקציה', { requires: ['calc.diff'], foundationRequires: ['g9:geo.similar', 'g9:alg.factor'] }),
  skill('calc.other', 'יכולת אחרת'),
]);
const catalog = [g9, g11];

let seq = 0;
function freshPlan(tpl = g11) {
  seq += 1;
  const account = E.createAccount({ name: `משפחה ${seq}`, phone: null, credential: 'x' });
  const student = E.createStudent({ code: `fnd${seq}`, name: `תלמיד ${seq}`, accountId: account.id, credential: 'x' });
  E.upsertEnrollment({ studentId: student.id, subject: 'מתמטיקה', level: 'כיתה יא', teacherId: null });
  const enrollment = E.enrollmentsForStudent(student.id)[0];
  const planId = S.createPlan({ studentId: student.id, enrollmentId: enrollment.id, template: tpl, goal: 'בגרות' });
  return { planId, student };
}
const tree = (planId) => {
  const { nodes, prereqs, events } = S.planData(planId);
  return V.buildTree(nodes, prereqs, events, null, { planTemplateId: 'g11', templates: catalog });
};
const skillsOf = (t) => t.flatMap(topic => topic.branches.flatMap(b => b.skills));
const find = (planId, key) => skillsOf(tree(planId)).find(s => s.key === key);
const nodeId = (planId, key) => S.planData(planId).nodes.find(n => n.key === key).id;

// ── catalog validation ────────────────────────────────────────────────────

test('a catalog with resolving, acyclic references is valid', () => {
  assert.deepEqual(T.validateTemplateCatalog(catalog), []);
  for (const t of catalog) assert.deepEqual(T.validateTemplate(t), [], t.id);
});

test('catalog validation rejects an unknown template and an unknown skill', () => {
  const bad = template('g11', 'כיתה יא', [
    skill('a', 'א', { foundationRequires: ['nope:x'] }),
    skill('b', 'ב', { foundationRequires: ['g9:missing'] }),
  ]);
  const errors = T.validateTemplateCatalog([g9, bad]);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /no template nope/);
  assert.match(errors[1], /g9:missing, which is not a skill in g9/);
});

test('the loader uses the first valid file for a duplicate ID before resolving hints', async t => {
  const root = await mkdtemp(join(tmpdir(), 'duplicate-template-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'templates', 'plans');
  await mkdir(dir, { recursive: true });
  const second = template('g9', 'כיתה ט', [skill('second', 'Second file only')]);
  const target = template('target', 'כיתה יא', [skill('a', 'A', { foundationRequires: ['g9:second'] })]);
  for (const [index, item] of [g9, second, target, g11].entries()) {
    await writeFile(join(dir, index + '.json'), JSON.stringify(item));
  }
  const module = new URL('../../src/lib/server/plans/templates.ts', import.meta.url);
  const loaded = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { loadTemplates } from ${JSON.stringify(module.href)}; console.log(JSON.stringify(loadTemplates()));`,
  ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  assert.deepEqual(loaded.map(item => item.id), ['g9', 'target', 'g11']);
  assert.deepEqual(loaded[0], g9);
  assert.equal(loaded[1].topics[0].branches[0].skills[0].foundationRequires, undefined);
  assert.deepEqual(loaded[2], g11, 'hints to the retained template still work');
});

test('catalog validation rejects a cycle that crosses templates', () => {
  const a = template('a', 'כיתה ט', [skill('x', 'x', { foundationRequires: ['b:y'] })]);
  const b = template('b', 'כיתה י', [skill('y', 'y', { foundationRequires: ['a:x'] })]);
  const errors = T.validateTemplateCatalog([a, b]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /cycle across templates: a:x → b:y → a:x/);
});

test('a cycle through intra-template requires and a foundation edge is caught too', () => {
  const a = template('a', 'כיתה ט', [skill('x', 'x'), skill('z', 'z', { requires: ['x'] })]);
  const b = template('b', 'כיתה י', [skill('y', 'y', { foundationRequires: ['a:z'] })]);
  a.topics[0].branches[0].skills[0].foundationRequires = ['b:y'];   // x → y → z → x
  assert.match(T.validateTemplateCatalog([a, b]).join(';'), /cycle across templates/);
});

test('validateTemplate keeps requires strictly intra-template and checks foundation format', () => {
  const bad = template('t', 'כיתה ט', [skill('a', 'א', { requires: ['g9:alg.factor'] })]);
  assert.match(T.validateTemplate(bad).join(';'), /requires g9:alg.factor, which is not a skill in this template/);

  const malformed = template('t', 'כיתה ט', [
    skill('a', 'א', { foundationRequires: ['nocolon'] }),
    skill('b', 'ב', { foundationRequires: ['t:a'] }),
    skill('c', 'ג', { foundationRequires: 'g9:x' }),
  ]);
  const errors = T.validateTemplate(malformed).join(';');
  assert.match(errors, /must look like/);
  assert.match(errors, /same template/);
  assert.match(errors, /foundationRequires must be an array/);
});

test('every shipped template loads, and the shipped catalog validates', async () => {
  // loadTemplates() warns and drops bad references, so validating ITS output
  // can pass after refs were silently removed. Validate the raw files.
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../../templates/plans/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const raw = files.map(f => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
  assert.ok(raw.length >= 6);
  for (const [i, t] of raw.entries()) assert.deepEqual(T.validateTemplate(t), [], files[i]);
  assert.deepEqual(T.validateTemplateCatalog(raw), []);

  const refsIn = (templates) => templates.flatMap(t => t.topics.flatMap(tp => tp.branches.flatMap(b => b.skills
    .flatMap(s => (s.foundationRequires ?? []).map(r => `${t.id}/${s.key}→${r}`)))));
  const loaded = T.loadTemplates();
  assert.deepEqual(loaded.map(t => t.id), raw.map(t => t.id), 'no template was dropped');
  assert.deepEqual(refsIn(loaded), refsIn(raw), 'no foundation reference was silently dropped');
});

// ── attaching foundations ─────────────────────────────────────────────────

test('foundation suggestions use the subject and grade of the target skill', () => {
  const foreign = { ...template('science', 'כיתה ח', [skill('x', 'Science')]), subject: 'מדעים' };
  const earlier = template('g8', 'כיתה ח', [skill('x', 'Earlier math')]);
  const later = template('g10', 'כיתה י', [skill('x', 'Later math')]);
  const middle = template('g9', 'כיתה ט', [
    skill('alg.factor', 'Factoring', { foundationRequires: ['science:x', 'g8:x', 'g10:x', 'g8:x'] }),
  ]);
  const templates = [g11, middle, earlier, later, foreign];
  const { planId } = freshPlan();
  S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.factor'], 'teacher', { templates });
  S.addStatusEvent(planId, nodeId(planId, 'g9:alg.factor'), 'needs_review');
  const { nodes, prereqs, events } = S.planData(planId);
  const result = V.buildTree(nodes, prereqs, events, null, { planTemplateId: 'g11', templates });
  const target = skillsOf(result).find(s => s.key === 'g9:alg.factor');
  assert.deepEqual(target.foundationSuggestions.map(s => s.ref), ['g8:x']);
});

test('foundation container keys cannot become suggestions or prerequisite edges', () => {
  const earlier = template('foundations', 'כיתה ז', ['topic', 'branch', 'valid'].map(key => skill(key, key)));
  const refs = ['foundations:valid', 'foundations:topic', 'foundations:branch'];
  const later = template('later', 'כיתה ט', [skill('target', 'Target', { foundationRequires: refs })]);
  const templates = [later, earlier];
  const { planId } = freshPlan(later);
  const target = nodeId(planId, 'target');
  S.addStatusEvent(planId, target, 'needs_review');
  const before = S.planData(planId);
  for (const ref of refs.slice(1)) {
    assert.throws(() => S.attachFoundationSkills(planId, target, [refs[0], ref], 'teacher', { templates }), /reserved/);
    assert.deepEqual(S.planData(planId), before);
  }
  const view = V.buildTree(before.nodes, before.prereqs, before.events, null, { planTemplateId: 'later', templates });
  assert.deepEqual(skillsOf(view)[0].foundationSuggestions.map(s => s.ref), [refs[0]]);
  const [added] = S.attachFoundationSkills(planId, target, [refs[0]], 'teacher', { templates });
  assert.equal(S.nodeInPlan(planId, added.nodeId).kind, 'skill');
});

test('a struggling skill is offered its foundations; others are not', () => {
  const { planId } = freshPlan();
  assert.equal(find(planId, 'calc.diff').foundationSuggestions, undefined, 'unassessed → no suggestion');

  S.addStatusEvent(planId, nodeId(planId, 'calc.diff'), 'needs_review');
  S.addStatusEvent(planId, nodeId(planId, 'calc.other'), 'independent');
  const s = find(planId, 'calc.diff').foundationSuggestions;
  assert.deepEqual(s.map(x => x.ref), ['g9:alg.factor']);
  assert.deepEqual(s[0], { ref: 'g9:alg.factor', title: 'פירוק לגורמים', templateId: 'g9', grade: 'כיתה ט' });
  assert.equal(find(planId, 'calc.other').foundationSuggestions, undefined);

  for (const status of ['started', 'guided']) {
    S.addStatusEvent(planId, nodeId(planId, 'calc.diff'), status);
    assert.equal(find(planId, 'calc.diff').foundationSuggestions.length, 1, status);
  }
  S.addStatusEvent(planId, nodeId(planId, 'calc.diff'), 'with_help');
  assert.equal(find(planId, 'calc.diff').foundationSuggestions, undefined, 'satisfied → nothing to suggest');
});

test('attaching a grade-9 skill blocks the target until it is with_help or independent', () => {
  const { planId } = freshPlan();
  const target = nodeId(planId, 'calc.diff');
  S.addStatusEvent(planId, target, 'needs_review');

  const [a] = S.attachFoundationSkills(planId, target, ['g9:alg.factor'], 'teacher', { templates: catalog });
  assert.deepEqual({ ref: a.ref, created: a.created, linked: a.linked }, { ref: 'g9:alg.factor', created: true, linked: true });

  const t = tree(planId);
  const foundation = skillsOf(t).find(s => s.key === 'g9:alg.factor');
  assert.equal(foundation.status, 'not_checked', 'attaching must not invent mastery');
  assert.equal(foundation.coveredAt, null);
  assert.equal(find(planId, 'calc.diff').blocked, true);
  assert.deepEqual(find(planId, 'calc.diff').blockedBy, ['פירוק לגורמים']);
  assert.equal(find(planId, 'calc.diff').recommended, false, 'a blocked skill is not recommended');
  assert.equal(find(planId, 'calc.diff').foundationSuggestions, undefined, 'already attached');
  assert.equal(foundation.recommended, false, 'not_checked foundations are not auto-recommended');

  for (const status of ['needs_review', 'started', 'guided']) {
    S.addStatusEvent(planId, a.nodeId, status);
    assert.equal(find(planId, 'calc.diff').blocked, true, `foundation ${status} still blocks`);
  }
  S.addStatusEvent(planId, a.nodeId, 'with_help');
  assert.equal(find(planId, 'calc.diff').blocked, false);
  S.addStatusEvent(planId, a.nodeId, 'needs_review');
  assert.equal(find(planId, 'calc.diff').blocked, true, 'relapse blocks again');
  S.addStatusEvent(planId, a.nodeId, 'independent');
  assert.equal(find(planId, 'calc.diff').blocked, false);
});

test('foundations live under one topic «יסודות וחיזוק» with stable keys', () => {
  const { planId } = freshPlan();
  S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.factor'], 'teacher', { templates: catalog });
  S.attachFoundationSkills(planId, nodeId(planId, 'calc.use'), ['g9:geo.similar'], 'teacher', { templates: catalog });

  const t = tree(planId);
  const topics = t.filter(x => x.title === 'יסודות וחיזוק');
  assert.equal(topics.length, 1);
  assert.equal(t.at(-1).key, S.FOUNDATION_TOPIC_KEY, 'appended after the plan\'s own topics');
  assert.deepEqual(topics[0].branches.flatMap(b => b.skills).map(s => s.key), ['g9:alg.factor', 'g9:geo.similar']);
});

test('attaching twice reuses the node and writes nothing the second time', () => {
  const { planId } = freshPlan();
  const target = nodeId(planId, 'calc.diff');
  const [first] = S.attachFoundationSkills(planId, target, ['g9:alg.factor'], 'teacher', { templates: catalog });
  const before = S.planData(planId);

  const [again] = S.attachFoundationSkills(planId, target, ['g9:alg.factor', 'g9:alg.factor'], 'teacher', { templates: catalog });
  assert.equal(again.nodeId, first.nodeId);
  assert.deepEqual({ created: again.created, linked: again.linked }, { created: false, linked: false });

  const after = S.planData(planId);
  assert.deepEqual(after.nodes, before.nodes);
  assert.deepEqual(after.prereqs, before.prereqs);
  assert.deepEqual(after.events, before.events);
});

test('one foundation can serve two targets: same node, a second edge, a logged link', () => {
  const { planId } = freshPlan();
  const [a] = S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.factor'], 'teacher', { templates: catalog });
  const [b] = S.attachFoundationSkills(planId, nodeId(planId, 'calc.use'), ['g9:alg.factor'], 'teacher', { templates: catalog });
  assert.equal(b.nodeId, a.nodeId);
  assert.deepEqual({ created: b.created, linked: b.linked }, { created: false, linked: true });
  assert.equal(S.planData(planId).prereqs.filter(p => p.requires_id === a.nodeId).length, 2);
});

test('attaching changes no existing node id, key, edge or event, and appends one created event', () => {
  const { planId } = freshPlan();
  const target = nodeId(planId, 'calc.diff');
  S.addStatusEvent(planId, target, 'needs_review', { note: 'לא מצליח' });
  S.addCoveredEvent(planId, nodeId(planId, 'calc.other'));
  const before = S.planData(planId);

  S.attachFoundationSkills(planId, target, ['g9:alg.factor'], 'teacher', { templates: catalog });
  const after = S.planData(planId);

  for (const n of before.nodes) assert.deepEqual(after.nodes.find(x => x.id === n.id), n);
  for (const p of before.prereqs) assert.ok(after.prereqs.some(x => x.skill_id === p.skill_id && x.requires_id === p.requires_id));
  assert.deepEqual(after.events.slice(0, before.events.length), before.events, 'history is append-only');
  assert.equal(after.events.length, before.events.length + 1);
  const added = after.events.at(-1);
  assert.equal(added.type, 'created');
  assert.equal(added.status, null);
  assert.match(added.note, /g9:alg.factor ← גזירה של פולינום · teacher/);
  assert.equal(S.planData(planId).plan.template_version, before.plan.template_version);
});

test('a foundation skill keeps its own earlier-grade ordering once its prerequisite is attached', () => {
  const { planId } = freshPlan();
  const target = nodeId(planId, 'calc.diff');
  S.attachFoundationSkills(planId, target, ['g9:alg.factor'], 'teacher', { templates: catalog });
  assert.equal(find(planId, 'g9:alg.factor').blocked, false, 'its prerequisite is not in the plan yet');

  S.attachFoundationSkills(planId, target, ['g9:alg.expand'], 'teacher', { templates: catalog });
  assert.equal(find(planId, 'g9:alg.factor').blocked, true, 'expand now gates factor, as in grade 9');
  assert.deepEqual(find(planId, 'g9:alg.factor').blockedBy, ['פתיחת סוגריים']);
});

test('refuses unknown refs, the plan\'s own template, a non-skill target — and writes nothing', () => {
  const { planId } = freshPlan();
  const target = nodeId(planId, 'calc.diff');
  const before = S.planData(planId);

  assert.throws(() => S.attachFoundationSkills(planId, target, ['g9:alg.factor', 'g9:nope'], 'teacher', { templates: catalog }), /does not exist/);
  assert.throws(() => S.attachFoundationSkills(planId, target, ['bogus'], 'teacher', { templates: catalog }), /does not exist/);
  assert.throws(() => S.attachFoundationSkills(planId, target, ['g11:calc.other'], 'teacher', { templates: catalog }), /own template/);
  assert.throws(() => S.attachFoundationSkills(planId, nodeId(planId, 't'), ['g9:alg.factor'], 'teacher', { templates: catalog }), /not a skill/);
  assert.throws(() => S.attachFoundationSkills(planId, target, [], 'teacher', { templates: catalog }), /no foundation/);

  assert.deepEqual(S.planData(planId), before);
});

test('refuses an attachment that would make a prerequisite cycle', () => {
  const { planId } = freshPlan();
  const [f] = S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.factor'], 'teacher', { templates: catalog });
  // The foundation itself struggles; attaching the other grade's skill to it is fine…
  const extra = template('g8', 'כיתה ח', [skill('arith', 'חשבון')]);
  S.attachFoundationSkills(planId, f.nodeId, ['g8:arith'], 'teacher', { templates: [...catalog, extra] });
  // …but wiring a grade-9 skill back onto a target it already depends on is a cycle.
  assert.throws(
    () => S.attachFoundationSkills(planId, nodeId(planId, 'g8:arith'), ['g9:alg.factor'], 'teacher', { templates: [...catalog, extra] }),
    /cycle/,
  );
});

test('a copied earlier-grade ordering edge that would close a cycle rolls everything back', () => {
  const { planId } = freshPlan();
  const [a] = S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.expand'], 'teacher', { templates: catalog });
  const target = nodeId(planId, 'calc.use');
  // A legacy edge points back into the current-grade template.
  handle().prepare('INSERT INTO plan_prereqs (skill_id, requires_id) VALUES (?, ?)').run(a.nodeId, target);
  const before = S.planData(planId);
  // The copied factor → expand prerequisite would close the loop through target.
  assert.throws(
    () => S.attachFoundationSkills(planId, target, ['g9:alg.factor'], 'teacher', { templates: catalog }),
    /cycle/,
  );
  assert.deepEqual(S.planData(planId), before, 'no partial writes: node, edges and events all rolled back');
});

test('a cycle on a later ref in the same call rolls back the earlier refs too', () => {
  const { planId } = freshPlan();
  const [a] = S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.expand'], 'teacher', { templates: catalog });
  const target = nodeId(planId, 'calc.use');
  // A legacy edge points back into the current-grade template.
  handle().prepare('INSERT INTO plan_prereqs (skill_id, requires_id) VALUES (?, ?)').run(a.nodeId, target);
  const before = S.planData(planId);
  assert.throws(
    () => S.attachFoundationSkills(planId, target, ['g9:geo.similar', 'g9:alg.factor'], 'teacher', { templates: catalog }),
    /cycle/,
  );
  assert.deepEqual(S.planData(planId), before);
});

test('an existing foundation is still offered to a second target that does not require it', () => {
  const { planId } = freshPlan();
  S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.factor'], 'teacher', { templates: catalog });
  S.addStatusEvent(planId, nodeId(planId, 'calc.diff'), 'needs_review');
  S.addStatusEvent(planId, nodeId(planId, 'calc.use'), 'needs_review');

  assert.equal(find(planId, 'calc.diff').foundationSuggestions, undefined, 'calc.diff already requires it');
  assert.deepEqual(find(planId, 'calc.use').foundationSuggestions.map(x => x.ref), ['g9:geo.similar', 'g9:alg.factor']);

  const [b] = S.attachFoundationSkills(planId, nodeId(planId, 'calc.use'), ['g9:alg.factor'], 'teacher', { templates: catalog });
  assert.deepEqual({ created: b.created, linked: b.linked }, { created: false, linked: true });
  assert.deepEqual(find(planId, 'calc.use').foundationSuggestions.map(x => x.ref), ['g9:geo.similar']);
});

test('hidden foundation skills and containers stay out of attachment until restored', () => {
  const { planId } = freshPlan();
  const first = nodeId(planId, 'calc.diff'), second = nodeId(planId, 'calc.use');
  const ref = 'g9:alg.factor', other = 'g9:geo.similar';
  const attach = (id, refs) => S.attachFoundationSkills(planId, id, refs, 'teacher', { templates: catalog });
  const [foundation] = attach(first, [ref]);
  S.addStatusEvent(planId, second, 'needs_review');
  for (const key of [ref, S.FOUNDATION_BRANCH_KEY, S.FOUNDATION_TOPIC_KEY]) {
    const hidden = nodeId(planId, key);
    S.setVisibility(planId, hidden, 'hidden');
    const before = S.planData(planId);
    const offered = find(planId, 'calc.use').foundationSuggestions ?? [];
    assert.deepEqual(offered.map(s => s.ref), key === ref ? [other] : []);
    assert.equal(find(planId, 'calc.diff').blocked, false);
    assert.throws(() => attach(second, [other, ref]), /hidden/);
    assert.deepEqual(S.planData(planId), before);
    S.setVisibility(planId, hidden, 'active');
  }
  assert.deepEqual(find(planId, 'calc.use').foundationSuggestions.map(s => s.ref), [other, ref]);
  assert.equal(attach(second, [ref])[0].nodeId, foundation.nodeId);
});

test('covered, game evidence and suggestions never move a foundation to independent', () => {
  const { planId } = freshPlan();
  const [f] = S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.factor'], 'teacher', { templates: catalog });

  S.addCoveredEvent(planId, f.nodeId, { note: 'נלמד בשיעור' });
  assert.equal(find(planId, 'g9:alg.factor').status, 'not_checked');
  assert.ok(find(planId, 'g9:alg.factor').coveredAt);
  assert.equal(find(planId, 'calc.diff').blocked, true, 'taught is not understood');

  const statusEventsBefore = S.planData(planId).events.filter(e => e.type === 'status').length;
  // A perfect game history is a draft opinion; reading it writes nothing.
  const plays = [1, 2, 3].map(i => ({ at: `2026-10-0${i}`, score: 10, total: 10, hints: 0 }));
  assert.ok(suggestStatus({ plays, homework: [] }), 'the engine does have an opinion');
  assert.equal(S.planData(planId).events.filter(e => e.type === 'status').length, statusEventsBefore);
  assert.equal(find(planId, 'g9:alg.factor').status, 'not_checked');
  assert.equal(find(planId, 'calc.diff').blocked, true);
});

// ── syncing template additions ────────────────────────────────────────────

test('syncTemplateAdditions appends only new template skills and touches nothing else', () => {
  const { planId } = freshPlan();
  S.addStatusEvent(planId, nodeId(planId, 'calc.diff'), 'needs_review');
  S.attachFoundationSkills(planId, nodeId(planId, 'calc.diff'), ['g9:alg.factor'], 'teacher', { templates: catalog });
  const before = S.planData(planId);

  assert.deepEqual(S.syncTemplateAdditions(planId, { templates: catalog }), [], 'current plan: nothing to add');
  assert.deepEqual(S.planData(planId), before);

  const grown = structuredClone(g11);
  grown.version = 2;
  grown.topics[0].branches[0].skills.push(skill('calc.new', 'יכולת חדשה', { requires: ['calc.diff'] }));
  grown.topics.push({ key: 't2', title: 'נושא חדש', branches: [{ key: 'b2', title: 'ענף חדש', skills: [skill('calc.new2', 'עוד אחת')] }] });
  const grownCatalog = [g9, grown];

  const added = S.syncTemplateAdditions(planId, { templates: grownCatalog });
  assert.equal(added.length, 2);

  const after = S.planData(planId);
  for (const n of before.nodes) assert.deepEqual(after.nodes.find(x => x.id === n.id), n, 'no existing node changes');
  assert.deepEqual(after.prereqs.slice(0, before.prereqs.length), before.prereqs);
  assert.deepEqual(after.events.slice(0, before.events.length), before.events);
  assert.equal(after.plan.template_version, 2);

  const created = after.nodes.find(n => n.key === 'calc.new');
  assert.equal(created.parent_id, after.nodes.find(n => n.key === 'b').id, 'joins its existing branch');
  assert.ok(after.prereqs.some(p => p.skill_id === created.id && p.requires_id === nodeId(planId, 'calc.diff')));
  assert.equal(after.events.filter(e => e.type === 'created' && added.includes(e.node_id)).length, 2);
  assert.equal(
    V.buildTree(after.nodes, after.prereqs, after.events, null).flatMap(t => t.branches.flatMap(b => b.skills)).find(s => s.key === 'calc.new').status,
    'not_checked',
  );

  const again = S.syncTemplateAdditions(planId, { templates: grownCatalog });
  assert.deepEqual(again, [], 'idempotent');
  assert.equal(S.planData(planId).nodes.length, after.nodes.length);
});

test('syncTemplateAdditions refuses a plan whose template is gone', () => {
  const { planId } = freshPlan();
  assert.throws(() => S.syncTemplateAdditions(planId, { templates: [g9] }), /not available/);
});

test('the plan_events type constraint was not widened: no migration needed', () => {
  const row = handle().prepare(`SELECT sql FROM sqlite_master WHERE name = 'plan_events'`).get();
  assert.match(row.sql, /'created', 'status', 'visibility', 'move', 'goal', 'covered'/);
});

// ── shipped data and the UI label ─────────────────────────────────────────

test('the shipped foundation references are few, cross-grade, and only in math-8 and math-9', () => {
  const refs = [];
  for (const t of T.loadTemplates()) {
    for (const topic of t.topics) for (const b of topic.branches) for (const s of b.skills) {
      for (const r of s.foundationRequires ?? []) refs.push([t.id, r]);
    }
  }
  assert.ok(refs.length > 0 && refs.length <= 10, `${refs.length} references`);
  assert.deepEqual([...new Set(refs.map(([id]) => id))].sort(), ['math-8', 'math-9']);
  const rank = { 'math-5-6': 5, 'math-7': 7, 'math-8': 8, 'math-9': 9 };
  for (const [id, r] of refs) assert.ok(rank[r.split(':')[0]] < rank[id], `${id} → ${r} goes to an earlier grade`);
});

test('LearningPlanTree no longer calls a practising skill «טרם התחלנו»', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../src/lib/components/LearningPlanTree.svelte', import.meta.url), 'utf8');
  const fn = src.match(/function statusFor[\s\S]*?\n  }/)[0];
  assert.match(fn, /status === 'started'[^\n]*return 'בתהליך'/);
  assert.match(fn, /return 'טרם התחלנו'/, 'only unassessed skills fall through to not-started');
});
