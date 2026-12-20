// The "Prepare in ChatGPT" card: scope labels, the prompt filled from the booking and the tree, upcoming lessons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeLabel, levelsLabel, scopeLabel } from '../../../../frontend/lib/tree/scope-label.ts';
import { PROMPT_PLACEHOLDERS, PROMPT_TEMPLATE } from '../../../../frontend/lib/server/prep/prompt-template.ts';
import { fillTemplate, lessonTopic, prepPrompt } from '../../../../frontend/lib/server/prep/prompt.ts';
import { upcomingLessons } from '../../../../frontend/lib/server/prep/lessons.ts';
import { recordTreeEvents } from '../../../../frontend/lib/server/tree-store.ts';
import { STRANDS } from '../../../../frontend/lib/tree/master.ts';
import { fixture } from '../tree-fixture.mjs';
import { NOW } from '../helpers.mjs';
import { addBooking, addStudent, DAY, HOUR, loopDb, now } from './loop-fixture.mjs';

const mark = (db, master, studentId, marks) =>
  recordTreeEvents(db, studentId, master, marks.map(([nodeKey, color]) => ({ nodeKey, color, source: 'report', actorTutorId: null, ref: null, at: NOW })));

const values = Object.fromEntries(PROMPT_PLACEHOLDERS.map(k => [k, k]));

/** The lines of one section of the prompt: after its heading, up to the next line that is not a list item. */
const section = (prompt, heading) => {
  const lines = prompt.split('\n');
  const from = lines.indexOf(heading) + 1;
  const out = [];
  for (let i = from; i < lines.length && lines[i].startsWith('- '); i++) out.push(lines[i]);
  return out;
};

test('scope labels read as the tutor says them', () => {
  assert.equal(gradeLabel(1), 'א׳');
  assert.equal(gradeLabel(8), 'ח׳');
  assert.equal(gradeLabel(10), 'י׳');
  assert.equal(gradeLabel(11), 'י״א');
  assert.equal(gradeLabel(12), 'י״ב');
  assert.equal(levelsLabel([]), '');
  assert.equal(levelsLabel([5]), '5 יח״ל');
  assert.equal(levelsLabel([5, 4]), '4 או 5 יח״ל');
  assert.equal(levelsLabel([3, 4, 5]), 'רמה עוד לא ידועה');
  assert.equal(scopeLabel({ grade: 8, levels: [] }), 'כיתה ח׳');
  assert.equal(scopeLabel({ grade: 11, levels: [5] }), 'כיתה י״א, 5 יח״ל');
  assert.equal(scopeLabel({ grade: 10, levels: [] }), 'כיתה י׳');
});

test('the template uses every placeholder and no other', () => {
  for (const name of PROMPT_PLACEHOLDERS) assert.ok(PROMPT_TEMPLATE.includes(`{{${name}}}`), name);
  const used = [...PROMPT_TEMPLATE.matchAll(/\{\{([^}]*)\}\}/g)].map(m => m[1]);
  for (const name of used) assert.ok(PROMPT_PLACEHOLDERS.includes(name), name);
});

test('the prompt carries the tree and the booking', () => {
  const { db, master, studentId, tutorId } = loopDb();
  mark(db, master, studentId, [['alg.mid.a', 'red'], ['alg.base.a', 'yellow']]);
  const id = addBooking(db, { studentId, tutorId, startMs: DAY, note: '  היא מתכוננת למבחן  ' });
  const p = prepPrompt(db, master, id);
  assert.deepEqual(section(p, 'קשה כרגע:'), ['- 🪜 alg.mid: alg.mid.a']);
  assert.deepEqual(section(p, 'נלמד ועוד לא נבדק:'), ['- 🧱 alg.base: alg.base.a']);
  assert.deepEqual(section(p, 'כדאי לבדוק, כי נושאים קשים נשענים עליהם:'), ['- 🧱 alg.base']);
  assert.ok(p.includes('90 דקות'));
  assert.ok(p.includes('תלמיד/ה: Test Student, כיתה ח׳'));
  assert.ok(p.includes('נושא השיעור: alg.mid\n'));
  assert.ok(p.includes('מה המשפחה כתבה: היא מתכוננת למבחן\n'));
  assert.ok(p.includes('מהשיעור הקודם: זה השיעור הראשון באתר'));
  assert.doesNotMatch(p, /\{\{/);
});

test('empty parts of the prompt say so', () => {
  const { db, master, studentId, tutorId } = loopDb();
  const id = addBooking(db, { studentId, tutorId, startMs: DAY, topicKey: null, topicOther: null, note: '   ' });
  const p = prepPrompt(db, master, id);
  assert.deepEqual(section(p, 'קשה כרגע:'), ['- אין']);
  assert.deepEqual(section(p, 'נלמד ועוד לא נבדק:'), ['- אין']);
  assert.deepEqual(section(p, 'כדאי לבדוק, כי נושאים קשים נשענים עליהם:'), ['- אין']);
  assert.ok(p.includes('נושא השיעור: לא צוין\n'));
  assert.ok(p.includes('מה המשפחה כתבה: לא כתבו\n'));
});

test('the last report before this lesson gives its note', () => {
  const { db, master, studentId, tutorId } = loopDb();
  const report = (bookingId, note, at) => db.prepare(`INSERT INTO lesson_reports (booking_id, student_id, tutor_id, note, pdf_size, pdf_sha256, created_at)
    VALUES (?, ?, ?, ?, 1, 'x', ?)`).run(bookingId, studentId, tutorId, note, at);
  const old = addBooking(db, { studentId, tutorId, startMs: -10 * DAY });
  const last = addBooking(db, { studentId, tutorId, startMs: -3 * DAY });
  const next = addBooking(db, { studentId, tutorId, startMs: DAY });
  const later = addBooking(db, { studentId, tutorId, startMs: 5 * DAY });
  report(old, 'שברים', NOW);
  report(last, 'משוואות עם נעלם אחד', NOW);
  report(later, 'מהעתיד', NOW);
  assert.ok(prepPrompt(db, master, next).includes('מהשיעור הקודם: משוואות עם נעלם אחד\n'));
  db.prepare("UPDATE lesson_reports SET note = '' WHERE booking_id = ?").run(last);
  assert.ok(prepPrompt(db, master, next).includes('מהשיעור הקודם: אין הערה\n'));
});

test('family text is pasted as is, never expanded', () => {
  const { db, master, studentId, tutorId } = loopDb();
  mark(db, master, studentId, [['alg.mid.a', 'red']]);
  const id = addBooking(db, { studentId, tutorId, startMs: DAY, note: '{{red}} נא לא' });
  const p = prepPrompt(db, master, id);
  assert.equal(p.split('{{red}} נא לא').length, 2);
  assert.equal(p.split('- 🪜 alg.mid: alg.mid.a').length, 2);
});

test('an unknown placeholder is a mistake', () => {
  assert.throws(() => fillTemplate('{{nope}}', values), /unknown placeholder nope/);
  assert.equal(fillTemplate('{{minutes}} / {{topic}}', { ...values, minutes: '{{topic}}' }), '{{topic}} / topic');
});

test('a lesson topic is the title, the family words, or nothing', () => {
  const master = fixture();
  assert.equal(lessonTopic(master, { topicKey: 'alg.mid', topicOther: null }), 'alg.mid');
  assert.equal(lessonTopic(master, { topicKey: null, topicOther: 'בגרות' }), 'בגרות');
  assert.equal(lessonTopic(master, { topicKey: null, topicOther: null }), '');
});

test('long lists stop at 15', () => {
  const master = {
    ...fixture(),
    strands: STRANDS.map(s => ({ ...s })),
    topics: Array.from({ length: 17 }, (_, i) => {
      const key = `t${String(i + 1).padStart(2, '0')}`;
      return { key, title: key, strand: 'algebra', emoji: '🔢', needs: [], skills: [{ key: `${key}.a`, title: `${key}.a`, basic: true, placements: [{ grade: 8 }] }] };
    }),
  };
  const { db, studentId, tutorId } = loopDb({ master });
  mark(db, master, studentId, master.topics.map(t => [t.key, 'red']));
  const p = prepPrompt(db, master, addBooking(db, { studentId, tutorId, startMs: DAY, topicKey: null }));
  const red = section(p, 'קשה כרגע:');
  assert.equal(red.length, 16);
  assert.equal(red[0], '- 🔢 t01: t01.a');
  assert.equal(red[14], '- 🔢 t15: t15.a');
  assert.equal(red[15], '- ועוד 2');
});

test('upcoming lessons are the tutor\'s own, soonest first', async () => {
  const { db, master, studentId, tutorId, otherId } = loopDb();
  const otherStudent = addStudent(db, master, { tutorId: otherId, firstName: 'Other', lastName: 'Kid' });
  const later = addBooking(db, { studentId, tutorId, startMs: 2 * DAY });
  const soon = addBooking(db, { studentId, tutorId, startMs: DAY });
  addBooking(db, { studentId, tutorId, startMs: -DAY });
  addBooking(db, { studentId: otherStudent, tutorId: otherId, startMs: DAY });
  addBooking(db, { studentId, tutorId, startMs: 3 * DAY, status: 'cancelled' });
  const running = addBooking(db, { studentId, tutorId, startMs: -HOUR / 2 });

  db.prepare("INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES (?, 'd1', 'x', ?)").run(`students/s${studentId}/lessons/b${soon}/family-files`, NOW);
  db.prepare("INSERT INTO drive_folders (key, drive_id, name, created_at) VALUES ('inbox/booking-files', 'd2', 'y', ?)").run(NOW);
  const file = (folder, name, kind, trashed = null) => Number(db.prepare(`INSERT INTO drive_files (drive_id, folder_key, name, kind, mime_type, size, sha256, student_id, created_at, trashed_at)
    VALUES (?, ?, ?, ?, 'application/pdf', 10, 'h', ?, ?, ?)`).run(`g-${name}`, folder, name, kind, studentId, NOW, trashed).lastInsertRowid);
  const kept = file(`students/s${studentId}/lessons/b${soon}/family-files`, 'page.pdf', 'family-file');
  file(`students/s${studentId}/lessons/b${soon}/family-files`, 'old.pdf', 'family-file', NOW);
  file('inbox/booking-files', 'inbox.pdf', 'family-file');

  const cards = upcomingLessons(db, master, tutorId, now);
  assert.deepEqual(cards.map(c => c.bookingId), [running, soon, later]);
  const card = cards[1];
  assert.equal(card.projectName, 'Test Student');
  assert.equal(card.studentName, 'Test Student');
  assert.equal(card.studentId, studentId);
  assert.equal(card.minutes, 90);
  assert.equal(card.topic, 'alg.mid');
  assert.equal(card.start, new Date(now.getTime() + DAY).toISOString());
  assert.ok(card.prompt.startsWith('שיעור פרטי במתמטיקה של 90 דקות.'));
  assert.deepEqual(card.files, [{ id: kept, name: 'page.pdf', size: 10 }]);
  assert.deepEqual(cards[2].files, []);
});
