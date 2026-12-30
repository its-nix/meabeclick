// Flashcards: a filed report makes one set about the lesson's skills, checked by code and published without approval.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gameProblems } from '../../../../frontend/lib/practice/formats.ts';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { jobsByKey } from '../../../../frontend/lib/server/jobs/queue.ts';
import { runDueJobs } from '../../../../frontend/lib/server/jobs/runner.ts';
import { loadCards, loadGame } from '../../../../frontend/lib/server/library/store.ts';
import { reportCardsHandler } from '../../../../frontend/lib/server/practice/cards-job.ts';
import { practiceFor } from '../../../../frontend/lib/server/practice/list.ts';
import { openGameSkills } from '../../../../frontend/lib/server/practice/selection.ts';
import { fileReport } from '../../../../frontend/lib/server/reports/file.ts';
import { reviewList } from '../../../../frontend/lib/server/review/list.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { fixture } from '../tree-fixture.mjs';
import { addBooking, addStudent, count, HOUR, loopDb, now } from '../tutor/loop-fixture.mjs';
import { fakeModel } from './fakes.mjs';

function cardsAnswer(change = () => {}) {
  const out = { title: 'משוואות', difficulty: 2, cards: Array.from({ length: 8 }, (_, i) => ({ front: `כמה זה \\(${i}+1\\)?`, back: `\\(${i + 1}\\)` })) };
  change(out);
  return out;
}

async function setup({ answers = [cardsAnswer()], marks = [{ node: 'alg.mid.a', color: 'red' }, { node: 'alg.base.a', color: 'green' }], before = () => {} } = {}) {
  const master = fixture(), s = loopDb({ master });
  const studentId = addStudent(s.db, master, { tutorId: s.tutorId, firstName: 'Dana', lastName: 'Levi' });
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const bookingId = addBooking(s.db, { studentId, tutorId: s.tutorId, startMs: -HOUR });
  const { reportId } = fileReport({ db: s.db, master, now: () => now }, { tutor: s.tutor, bookingId, pdf: Buffer.from('%PDF-1.7\n'), note: 'Dana did well', marks });
  const model = fakeModel(answers);
  const handlers = { 'report.cards': reportCardsHandler({ master, drive: () => d.api, model }) };
  before(s.db);
  const run = () => runDueJobs({ db: s.db, now: () => now, log: () => {}, handlers });
  await run();
  return { ...s, studentId, d, model, reportId, run, load: { db: s.db, drive: d.api, master, now }, job: () => jobsByKey(s.db, `report:${reportId}:cards`)[0] };
}

test('a report publishes one set of cards about its skills, with no approval and no color change', async () => {
  const s = await setup();
  assert.equal(s.job().state, 'done');
  const v = s.db.prepare('SELECT * FROM library_versions').get();
  assert.deepEqual([v.approved_by_system, v.question_count], [1, 8]);
  assert.deepEqual(JSON.parse(v.tags), { topics: ['alg.mid', 'alg.base'], skills: ['alg.mid.a', 'alg.base.a'], grade: 8, levels: [], difficulty: 2, kind: 'cards' });
  const [entry, ...rest] = practiceFor(s.db, s.studentId);
  assert.deepEqual([entry.kind, entry.title, entry.cards, entry.best, rest.length], ['cards', 'משוואות', 8, null, 0]);
  assert.equal((await loadCards(s.load, v.id)).content.cards[2].back, '\\(3\\)');
  assert.equal(await loadGame(s.load, v.id), null);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM tree_events WHERE source != 'report'").get().n, 0);
  const { prompt } = s.model.calls[0];
  assert.ok(prompt.includes('כיתה ח׳') && prompt.indexOf('alg.mid.a') < prompt.indexOf('alg.base.a'));
  for (const word of ['Dana', 'Levi', 'did well']) assert.ok(!prompt.includes(word), word);
});

test('cards do not stop the next report from making a game for the same skill', async () => {
  const s = await setup();
  assert.equal(count(s.db, 'assignments'), 1);
  assert.deepEqual([...openGameSkills(s.db, s.studentId)], []);
});

test('a report with no marks makes no cards', async () => {
  const s = await setup({ marks: [] });
  assert.equal(s.job().state, 'done');
  assert.equal(s.model.calls.length, 0);
});

test('bad cards are retried with the reason, then dropped, and the tutor is told once', async () => {
  const twice = await setup({ answers: [cardsAnswer(a => { a.cards[1].front = a.cards[0].front; }), cardsAnswer()] });
  assert.ok(twice.model.calls[1].prompt.includes('card 2: the same front is used twice'));
  assert.equal(practiceFor(twice.db, twice.studentId).length, 1);

  const s = await setup({ answers: [cardsAnswer(a => { a.cards[0].back = 'Dana Levi'; })] });
  assert.equal(s.model.calls.length, 3);
  assert.equal(count(s.db, 'library_versions'), 0);
  const [notice] = reviewList(s.db, s.tutor, now).filter(i => i.kind === 'practice-dropped');
  assert.deepEqual([notice.what, notice.text], ['cards', 'הכרטיסיות בשביל \u2068Dana Levi\u2069 לא פורסמו, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותן.']);
});

test('a retry after a crash publishes the cards it already made', async () => {
  const crash = "CREATE TRIGGER crash BEFORE INSERT ON assignments BEGIN SELECT RAISE(ABORT, 'crash'); END;";
  const s = await setup({ answers: [cardsAnswer(), new Error('must not be asked again')], before: db => db.exec(crash) });
  assert.deepEqual([count(s.db, 'library_versions'), count(s.db, 'assignments')], [1, 0]);
  s.db.exec('DROP TRIGGER crash');
  s.db.exec("UPDATE jobs SET run_after = created_at WHERE kind = 'report.cards'");
  await s.run();
  assert.deepEqual([count(s.db, 'library_versions'), count(s.db, 'assignments'), s.model.calls.length], [1, 1, 1]);
});

test('the file check refuses cards a student could not use', () => {
  const master = fixture();
  const file = change => {
    const f = {
      format: 'meabeclick.game', formatVersion: 1, id: 'game-000001', version: 1, language: 'he', masterTreeVersion: 1,
      tags: { topics: ['alg.mid'], skills: ['alg.mid.a'], grade: 8, levels: [], difficulty: 2, kind: 'cards' },
      kind: 'cards', content: { title: 'משוואות', cards: cardsAnswer().cards.map((c, i) => ({ id: `c${i + 1}`, ...c })) },
    };
    change?.(f);
    return gameProblems(f, master);
  };
  assert.deepEqual(file(), []);
  assert.deepEqual(file(f => { f.content.cards.pop(); }), ['cards: expected 8 to 12 cards']);
  assert.deepEqual(file(f => { f.content.cards[3].back = ' '; }), ['card 4: back is empty']);
  assert.match(file(f => { f.content.cards[3].front = '$x$'; })[0], /card 4: front has a formula/);
  // The model sometimes writes an invisible character where a formula should be: the student would see a hole.
  for (const hole of ['במשוואה \u0000?', 'כמה זה \\( \\)?', '\u000crac{1}{2}']) assert.match(file(f => { f.content.cards[3].front = hole; })[0], /card 4: front has a formula/);
  assert.match(file(f => { f.content.cards[3].hint = 'x'; })[0], /unexpected key "hint"/);
  assert.deepEqual(file(f => { f.tags.kind = 'quiz'; }), ['tags.kind: must equal kind']);
  assert.ok(file(f => { delete f.content; }).length > 0);
});
