import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../src/lib/server/plans/templates.ts';

const skills = t => t.topics.flatMap(t => t.branches.flatMap(b => b.skills));

test('F1: every supported grade has content-checked Ministry mapping, not only a source URL', () => {
  for (const t of T.loadTemplates()) {
    assert.ok(t.curriculum, `${t.id}: missing curriculum mapping`);
    assert.equal(t.curriculum.schoolYear, 'תשפ״ז');
    assert.equal(t.reviewed, null, 'source checks do not manufacture tutor approval');
    for (const grade of t.grades) {
      const rows = t.curriculum.placements.filter(p => p.grade === grade);
      assert.ok(rows.length, `${t.id}/${grade}`);
      for (const row of rows) {
        const source = t.curriculum.sources.find(s => s.id === row.sourceId);
        assert.ok(source, row.sourceId);
        assert.match(source.url, /^https:\/\/meyda.education.gov.il\//);
        assert.match(source.documentSha256, /^[a-f0-9]{64}$/);
        assert.ok(row.pages.length && row.pages.every(p => p >= 1 && p <= source.pageCount));
        assert.ok(row.evidence.length > 20);
      }
    }
    const mapped = new Set(t.curriculum.placements.flatMap(p => p.skillKeys));
    assert.deepEqual([...mapped].sort(), skills(t).map(s => s.key).sort(), `${t.id}: all current stable skills accounted for`);
  }
});

test('F1: annual grade selection separates four-unit normal distributions from year-12 vectors', () => {
  assert.equal(typeof T.curriculumForLevel, 'function');
  const g11 = T.curriculumForLevel({ level: 'כיתה יא', units: '4' });
  assert.deepEqual(g11.map(t => t.templateId), ['math-4u']);
  assert.ok(g11[0].skills.some(s => s.key === 'stats.normal.zscore'));
  assert.ok(!g11[0].skills.some(s => s.key === 'space.vectors.dot'));
  const g12 = T.curriculumForLevel({ level: 'כיתה יב', units: '4' });
  assert.ok(g12[0].skills.some(s => s.key === 'space.vectors.dot'));
  assert.ok(!g12[0].skills.some(s => s.key === 'stats.normal.zscore'));
  assert.deepEqual(T.curriculumForLevel({ level: 'כיתה יב', units: null }).map(t => t.templateId).sort(), ['math-3u','math-4u','math-5u']);
  assert.deepEqual(T.curriculumForLevel({ level: 'כיתה ח', units: '5' }).map(t => t.templateId), ['math-8']);
  assert.deepEqual(T.curriculumForLevel({ level: 'אחר', units: '4' }), []);
});

test('F1: curriculum validation rejects dangling skills, sources and PDF pages', () => {
  const t = structuredClone(T.templateById('math-4u'));
  t.curriculum.placements[0].skillKeys.push('invented.skill');
  t.curriculum.placements[1].sourceId = 'missing-source';
  t.curriculum.placements[2].pages = [999];
  const errors = T.validateTemplate(t).join(';');
  assert.match(errors, /invented.skill/);
  assert.match(errors, /missing-source/);
  assert.match(errors, /pages/);
});

test('F1: partial exam exclusions retain taught subskills instead of banning their whole stable skill', () => {
  assert.equal(typeof T.curriculumForLevel, 'function');
  const g10 = T.curriculumForLevel({ level: 'כיתה י', units: '4', questionnaire: '35471' })[0];
  const mean = g10.skills.find(s => s.key === 'stats.descriptive.measures');
  assert.equal(mean.examScope, 'restricted');
  assert.match(mean.restriction.note, /Deciles\/quartiles/);
  assert.equal(g10.skills.find(s => s.key === 'geo.lines.bisector').examScope, 'excluded');
  assert.equal(T.curriculumForLevel({ level: 'כיתה י', units: '4' })[0].skills.find(s => s.key === 'geo.lines.bisector').examScope, 'curriculum');
  assert.deepEqual(T.curriculumForLevel({ level: 'כיתה יא', units: '4', questionnaire: '35571' }), []);
});

test('F1: high-school and early-grade targets expose earlier foundations without manual attachment', () => {
  assert.equal(typeof T.selectPrerequisiteDiagnostics, 'function');
  for (const [templateId, skillKey, expected] of [
    ['math-3-4', 'num.ops34.addsub', 'math-1-2:num.addsub12.to100'],
    ['math-5-6', 'num.natural.ops', 'math-3-4:num.ops34.multidigit'],
    ['math-7', 'num.signed.addsub', 'math-5-6:frac.addsub.simple'],
    ['math-3u', 'stats.normal.curve', 'math-8:data.stats.center'],
    ['math-4u', 'func.basics.linquad', 'math-9:func.quad.graph'],
    ['math-5u', 'trig.right.ratios', 'math-8:geo.tri.pyth'],
  ]) {
    const rows = T.selectPrerequisiteDiagnostics({ templateId, skillKeys: [skillKey], statuses: {} });
    assert.ok(rows.some(r => r.ref === expected && r.kind === 'unassessed'), `${templateId}:${skillKey} -> ${expected}`);
    assert.ok(rows.every(r => r.source === 'curriculum-prerequisite'));
  }
});

test('F1: diagnostic evidence distinguishes confirmed gaps, unknowns and progress, without writes', () => {
  assert.equal(typeof T.selectPrerequisiteDiagnostics, 'function');
  const input = { templateId: 'math-4u', skillKeys: ['func.basics.linquad'], statuses: {
    'math-9:func.quad.graph': 'needs_review',
    'math-8:alg.func.linear': 'guided',
    'math-9:alg.eq.quadformula': 'independent',
  }};
  const before = structuredClone(input);
  const rows = T.selectPrerequisiteDiagnostics(input);
  assert.equal(rows[0].ref, 'math-9:func.quad.graph');
  assert.equal(rows[0].kind, 'confirmed-gap');
  assert.equal(rows.find(r => r.ref === 'math-8:alg.func.linear').kind, 'in-progress');
  assert.ok(rows.some(r => r.kind === 'unassessed' && r.status === 'not_checked'));
  assert.ok(!rows.some(r => r.ref === 'math-9:alg.eq.quadformula'));
  assert.deepEqual(input, before);
  assert.equal(new Set(rows.map(r => r.ref)).size, rows.length);
  assert.deepEqual(T.selectPrerequisiteDiagnostics({ ...input, skillKeys: ['fake'] }), []);
  assert.deepEqual(T.selectPrerequisiteDiagnostics({ ...input, templateId: 'fake' }), []);
});

test('F1: selection retains questionnaire/year provenance and never calls unlisted detail an exam guarantee', () => {
  const three = T.curriculumForLevel({ level: 'כיתה יב', units: '3', questionnaire: '35372' })[0];
  assert.deepEqual(three.questionnaires, ['35372']);
  const normal = three.skills.find(s => s.key === 'stats.normal.curve');
  assert.equal(normal.examScope, 'not-flagged');
  assert.equal(normal.citations[0].id, 'S7');
  assert.deepEqual(normal.citations[0].pages, [5]);
  assert.ok(!three.skills.some(s => s.key.startsWith('calc.')));
  const four = T.templateById('math-4u');
  assert.match(four.source, /10th-4-yachal-22.pdf/);
  assert.ok(four.curriculum.sources.some(s => s.id === 'S13' && s.url.endsWith('/curriculum-4units.pdf')));
  assert.ok(four.curriculum.sources.some(s => s.id === 'S15' && s.url.endsWith('/dif-4yachal-12.pdf')));
});

test('F1: shared prerequisites retain their shortest path for diagnostic priority', () => {
  const rows = T.selectPrerequisiteDiagnostics({ templateId: 'math-3-4', skillKeys: ['num.ops34.multidigit'] });
  assert.equal(rows.find(r => r.ref === 'math-3-4:num.place34.tenk').depth, 2);
});


test('F1 review: revision focus selects the requested exam rather than unrelated current-grade topics', () => {
  const row = T.curriculumForLevel({level:'כיתה יב',units:'5',questionnaire:'35571'})[0];
  assert.deepEqual(row.questionnaires, ['35571']);
  assert.ok(!row.skills.some(s=>s.key.startsWith('complex.')));
  assert.ok(row.skills.some(s=>s.key==='integral.basics.definite'));
});

test('F1 review: restrictions and their exact source citations survive selection', () => {
  for (const [units,questionnaire,page] of [['4','35471',2],['5','35571',3]]) {
    const row = T.curriculumForLevel({level:'כיתה יא',units,questionnaire})[0];
    const extrema = row.skills.find(s=>s.key==='calc.extrema.polynomial');
    assert.match(extrema.restriction.note, /economic/);
    assert.ok(extrema.citations.some(c=>c.id==='S6' && c.pages.includes(page) && /^[a-f0-9]{64}$/.test(c.documentSha256)));
    assert.ok(row.restrictions.every(r=>r.citation.id===r.sourceId));
    assert.equal(row.restrictionCoverage, 'partial');
  }
  const integral = T.curriculumForLevel({level:'כיתה יא',units:'5',questionnaire:'35571'})[0].skills.find(s=>s.key==='integral.basics.definite');
  assert.match(integral.restriction.note,/root/);
  assert.ok(integral.citations.some(c=>c.id==='S6' && c.pages.includes(3)));
});


test('F1 review: 35371 revisits grade 10 with its own exclusions and page evidence', () => {
  const original = T.curriculumForLevel({level:'כיתה י',units:'3'})[0].skills.map(s=>s.ref);
  const selected = T.curriculumForLevel({level:'כיתה יא',units:'3',questionnaire:'35371'})[0];
  assert.ok(selected.skills.some(s=>s.key==='models.linear.func'));
  assert.equal(selected.skills.find(s=>s.key==='geo.plane.tiling').examScope,'excluded');
  assert.ok(selected.skills.find(s=>s.key==='models.linear.func').citations.some(c=>c.id==='S7' && c.pages.includes(4)));
  assert.deepEqual(T.curriculumForLevel({level:'כיתה י',units:'3'})[0].skills.map(s=>s.ref),original);
});
