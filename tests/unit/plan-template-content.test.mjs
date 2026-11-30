import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadTemplates, templateById, templateFitsLevel, templatesForSubject, validateTemplate } from '../../src/lib/server/plans/templates.ts';

/**
 * The grade options offered by the booking form's level `<select>`, parsed
 * out of the real route source — not a second hand-typed copy of the list,
 * which would guard nothing against the two drifting apart.
 */
function bookingGradeOptions() {
  const path = fileURLToPath(new URL('../../src/routes/booking/+page.svelte', import.meta.url));
  const source = readFileSync(path, 'utf8');
  const selectMatch = source.match(/<select\s[^>]*id="inp-level"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(selectMatch, 'could not find the #inp-level <select> in booking/+page.svelte');
  const options = [...selectMatch[1].matchAll(/<option([^>]*)>([^<]*)<\/option>/g)]
    .filter(m => !/value=""/.test(m[1])) // drop the "בחרו רמה..." placeholder
    .map(m => m[2].trim())
    .filter(Boolean);
  return options;
}

const skillsOf = (t) => t.topics.flatMap(topic => topic.branches.flatMap(b => b.skills));
const keysOf = (t) => new Set(skillsOf(t).map(s => s.key));

test('every shipped math template loads and validates', () => {
  const ids = loadTemplates().map(t => t.id).sort();
  // High school (3u, 4u, 5u); middle school (ז–ט); elementary (א–ב, ג–ד, ה–ו).
  assert.deepEqual(ids, ['math-1-2', 'math-3-4', 'math-3u', 'math-4u', 'math-5-6', 'math-5u', 'math-7', 'math-8', 'math-9']);
  for (const id of ids) assert.deepEqual(validateTemplate(templateById(id)), [], id);
});

test('each bagrut template names its subject, track and questionnaires', () => {
  const five = templateById('math-5u');
  assert.equal(five.subject, 'מתמטיקה');
  assert.deepEqual(five.questionnaires, ['35571', '35572']);
  const four = templateById('math-4u');
  assert.equal(four.subject, 'מתמטיקה');
  assert.deepEqual(four.questionnaires, ['35471', '35472']);
  const three = templateById('math-3u');
  assert.equal(three.subject, 'מתמטיקה');
  assert.deepEqual(three.questionnaires, ['35172', '35173', '35371', '35372']);
  assert.equal(three.reviewed, null);
});

test('the five-unit tree carries the topics the task asks for', () => {
  const topics = templateById('math-5u').topics.map(t => t.key);
  for (const key of ['func', 'calc', 'geo', 'prob']) {
    assert.ok(topics.includes(key), `missing topic ${key}: ${topics.join(', ')}`);
  }
});

test('second derivative, concavity and inflection are five-unit only', () => {
  // The Ministry curriculum puts F22 outside the 4-unit programme. A tree that
  // shows it to a 4-unit student would have the tutor teaching off-syllabus.
  assert.ok(keysOf(templateById('math-5u')).has('calc.second.inflection'));
  assert.ok(!keysOf(templateById('math-4u')).has('calc.second.inflection'));
});

test('trigonometric calculus and the cosine law are five-unit only', () => {
  const four = keysOf(templateById('math-4u'));
  const five = keysOf(templateById('math-5u'));
  assert.ok(five.has('calc.trig.investigate') && !four.has('calc.trig.investigate'));
  assert.ok(five.has('trig.general.cosine') && !four.has('trig.general.cosine'));
});

test('the function-investigation branch holds the whole standard sequence', () => {
  for (const id of ['math-4u', 'math-5u']) {
    const keys = keysOf(templateById(id));
    for (const k of ['calc.investigate.polynomial', 'calc.extrema.polynomial', 'calc.rules.quotient']) {
      assert.ok(keys.has(k), `${id} is missing ${k}`);
    }
  }
});

test('every prerequisite resolves inside its own template', () => {
  for (const t of loadTemplates()) {
    const keys = keysOf(t);
    for (const skill of skillsOf(t)) {
      for (const req of skill.requires ?? []) {
        assert.ok(keys.has(req), `${t.id}: ${skill.key} requires ${req}, which is absent from this track`);
      }
    }
  }
});

test('the four-unit tree is smaller than the five-unit one, and neither is trivial', () => {
  const four = skillsOf(templateById('math-4u')).length;
  const five = skillsOf(templateById('math-5u')).length;
  assert.ok(four >= 40, `4u has only ${four} skills`);
  assert.ok(five > four, `5u (${five}) must cover more than 4u (${four})`);
});

test('math-3u contains no calculus skills, has requires edges and no cycles', () => {
  const three = templateById('math-3u');
  assert.deepEqual(validateTemplate(three), []);
  const allKeys = [
    ...three.topics.map(t => t.key),
    ...three.topics.flatMap(t => t.branches.map(b => b.key)),
    ...skillsOf(three).map(s => s.key),
  ];
  for (const key of allKeys) {
    assert.ok(!key.startsWith('calc.') && key !== 'calc' && key !== 'integral' && !key.startsWith('integral.'),
      `math-3u must not contain calculus key ${key}`);
  }
  // Titles and glosses too: a skill keyed "models.*" but titled "נגזרת" would
  // still put calculus in front of a 3-unit student (the programme has none).
  const calculus = /calculus|derivative|integral|differentiat|נגזרת|נגזרות|אינטגרל|גזירה|חשבון דיפרנציאלי/i;
  for (const skill of skillsOf(three)) {
    for (const text of [skill.key, skill.title, skill.gloss ?? '']) {
      assert.ok(!calculus.test(text), `math-3u skill ${skill.key} denotes calculus: ${text}`);
    }
  }
  const skills = skillsOf(three);
  assert.ok(skills.length >= 25, `math-3u has only ${skills.length} skills`);
  const edgeCount = skills.reduce((sum, s) => sum + (s.requires?.length ?? 0), 0);
  assert.ok(edgeCount > 0, 'math-3u must declare intra-template requires edges');
  assert.ok(skills.every(s => s.gloss), 'every math-3u skill carries an English gloss');
});

test('math-3u carries the required 3-unit curriculum skills', () => {
  // Ministry 3-unit programme (3-points-tashpaz.pdf, geometry-merhav-12.pdf):
  // grade 10 routes, tiling and general graph/table reading; the normal
  // distribution, right-triangle trigonometry, the straight line and solids
  // (sphere and the non-right pyramid included) in grades 11-12.
  const three = templateById('math-3u');
  const keys = keysOf(three);
  for (const key of [
    'geo.plane.routes', 'geo.plane.tiling', 'stats.descriptive.graphs',
    'stats.normal.curve', 'stats.normal.zscore',
    'trig.right.ratios', 'trig.right.elevation',
    'analytic.line.equation', 'analytic.line.points',
    'geo.solid3d.prisms', 'geo.solid3d.curved', 'geo.solid3d.sphere',
  ]) assert.ok(keys.has(key), `math-3u is missing required skill ${key}`);
  const text = (key) => { const s = skillsOf(three).find(x => x.key === key); return `${s.title} ${s.gloss}`; };
  assert.match(text('geo.plane.routes'), /מהירות/);
  assert.match(text('geo.plane.tiling'), /ריצופים/);
  assert.match(text('stats.descriptive.graphs'), /גרפים/);
  assert.match(text('geo.solid3d.sphere'), /כדור/);
  assert.match(text('geo.solid3d.curved'), /מקצועותיה הצדדיים מאונך לבסיס/);
  // Basic ratio must not be gated behind percentage change.
  assert.ok(!skillsOf(three).find(s => s.key === 'models.data.ratio').requires.includes('models.data.percent'));
});

test('elementary grade-appropriate placement and gating', () => {
  const k12 = keysOf(templateById('math-1-2'));
  const k34 = keysOf(templateById('math-3-4'));
  // Vertical arithmetic is folded into the to-100 skill; divisibility moved up to grade 3.
  assert.ok(!k12.has('num.addsub12.vertical') && !k12.has('num.muldiv12.divrules'));
  assert.ok(k34.has('num.ops34.divrules') && k34.has('frac.intro34.wholetimes'));
  // Grade 1-2 measurement: length, perimeter, volume comparison, time — not weight/area.
  for (const key of ['geo.measure12.length', 'geo.measure12.perimeter', 'geo.measure12.volume', 'geo.measure12.time']) {
    assert.ok(k12.has(key), `math-1-2 is missing ${key}`);
  }
  const title = (id, key) => skillsOf(templateById(id)).find(s => s.key === key).title;
  assert.match(title('math-1-2', 'num.addsub12.to100'), /100.*במאונך/);
  assert.match(title('math-1-2', 'geo.measure12.time'), /רבעי שעות/);
  assert.match(title('math-3-4', 'num.ops34.divrules'), /התחלקות.*סוגריים/);
  assert.match(title('math-3-4', 'frac.intro34.addsub'), /מעורבים.*מכנים שווים או קרובים/);
  assert.match(title('math-3-4', 'frac.intro34.wholetimes'), /חיבור חוזר/);
  const bars = skillsOf(templateById('math-3-4')).find(s => s.key === 'data.charts34.bars');
  assert.deepEqual(bars.requires ?? [], []);
  const to20 = skillsOf(templateById('math-1-2')).find(s => s.key === 'num.addsub12.to20');
  assert.ok(to20.title.includes('השלמה לעשרת הקרובה'));
});

test('elementary math-1-2 and math-3-4 templates are compact, valid and unreviewed', () => {
  for (const [id, grade] of [['math-1-2', 'כיתה א–ב'], ['math-3-4', 'כיתה ג–ד']]) {
    const t = templateById(id);
    assert.ok(t, `${id} exists`);
    assert.deepEqual(validateTemplate(t), [], id);
    assert.equal(t.reviewed, null, id);
    assert.deepEqual(t.grades, [grade], id);
    const skills = skillsOf(t);
    assert.ok(skills.length >= 12 && skills.length <= 20, `${id} has ${skills.length} skills`);
    assert.ok(skills.every(s => s.gloss), `${id}: every skill carries an English gloss`);
    assert.ok(skills.some(s => (s.requires?.length ?? 0) > 0), `${id}: has requires edges`);
  }
});

test('every grade a shipped template declares is a real booking-form option', () => {
  // The booking form's grade <select> and each template's `grades` list are
  // maintained independently. If a grade is renamed on one side and not the
  // other, matching silently breaks for every student of that grade — this
  // test is the only thing standing between that rename and a green suite.
  const bookingGrades = bookingGradeOptions();
  for (const t of loadTemplates()) {
    for (const grade of t.grades ?? []) {
      assert.ok(
        bookingGrades.includes(grade),
        `template ${t.id}: grade "${grade}" is not one of the booking form's grade options (${bookingGrades.join(', ')})`,
      );
    }
  }
});

test('every booking grade option except אחר maps to at least one math template', () => {
  const mathTemplates = templatesForSubject('מתמטיקה');
  const bookingGrades = bookingGradeOptions().filter(g => g !== 'אחר');
  assert.ok(bookingGrades.length > 0);
  for (const grade of bookingGrades) {
    const matches = mathTemplates.filter(t => templateFitsLevel(t, grade));
    assert.ok(matches.length >= 1, `booking grade "${grade}" matches no math template`);
  }
  assert.deepEqual(
    mathTemplates.filter(t => templateFitsLevel(t, 'כיתה א–ב')).map(t => t.id),
    ['math-1-2'],
  );
  assert.deepEqual(
    mathTemplates.filter(t => templateFitsLevel(t, 'כיתה ג–ד')).map(t => t.id),
    ['math-3-4'],
  );
  assert.deepEqual(
    mathTemplates.filter(t => templateFitsLevel(t, 'כיתה י')).map(t => t.id).sort(),
    ['math-3u', 'math-4u', 'math-5u'],
  );
});

test('all three bagrut math templates declare that they are high-school-only', () => {
  // Bagrut tracks (3/4/5 units) only mean anything in high school — a grade
  // below that can never fit any of them.
  const highSchool = ['כיתה י', 'כיתה יא', 'כיתה יב'];
  for (const id of ['math-3u', 'math-4u', 'math-5u']) {
    assert.deepEqual(templateById(id).grades, highSchool, id);
  }
});
