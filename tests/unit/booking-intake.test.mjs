import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../../src/lib/server/migrations/index.ts';

process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'booking-intake-')), 'results.db');

const E = await import('../../src/lib/server/entities.ts');
const I = await import('../../src/lib/server/booking-intake.ts');

const account = E.createAccount({ name: 'משפחת לוי', credential: 'fam-intake' });

function makeStudent(code, name = 'תלמיד/ה') {
  return E.createStudent({ code, name, accountId: account.id, credential: `cred-${code}` });
}

function makeBooking(studentId, start = '2026-12-10T14:00:00.000Z', end = '2026-12-10T15:30:00.000Z') {
  const id = E.reserveBooking({ studentId, start, end, durationMin: 90 });
  assert.ok(id != null, 'expected booking id');
  return { id };
}

test('migration 055 creates learner_intake and booking_intake_snapshots with constraints', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mig055-'));
  const db = new DatabaseSync(join(dir, 'test.db'));
  try {
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db);
    migrate(db); // idempotent

    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map(r => r.name);
    assert.ok(tables.includes('learner_intake'), 'learner_intake table missing');
    assert.ok(tables.includes('booking_intake_snapshots'), 'booking_intake_snapshots table missing');

    // Foreign key enforced on learner_intake.student_id
    assert.throws(() => db.prepare(`
      INSERT INTO learner_intake (student_id, updated_at) VALUES (99999, '2026-12-01T00:00:00.000Z')
    `).run(), /FOREIGN KEY|constraint/i);

    // CHECK constraint on bagrut_units (must be NULL or 3/4/5)
    db.exec(`
      INSERT INTO accounts (id, name, credential, created_at) VALUES (1, 'מ', 'x', '2026-12-01T00:00:00Z');
      INSERT INTO students_v2 (id, code, name, account_id, credential, created_at) VALUES (1, 's1', 'דנה', 1, 'x', '2026-12-01T00:00:00Z');
    `);
    assert.throws(() => db.prepare(`
      INSERT INTO learner_intake (student_id, bagrut_units, updated_at) VALUES (1, 2, '2026-12-01T00:00:00.000Z')
    `).run(), /CHECK|constraint/i);
    assert.throws(() => db.prepare(`
      INSERT INTO learner_intake (student_id, bagrut_units, updated_at) VALUES (1, 6, '2026-12-01T00:00:00.000Z')
    `).run(), /CHECK|constraint/i);
  } finally {
    db.close();
  }
});

test('parseIntakeForm accepts empty input and keeps unknown fields omitted', () => {
  const res = I.parseIntakeForm({}, { today: '2026-11-29' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, {});

  const blank = I.parseIntakeForm({
    intake_grade: '   ',
    intake_bagrut_units: '',
    intake_school_topics: '  \n ',
    intake_difficulties: '',
    intake_goals: '',
    intake_upcoming_exam_date: '',
    intake_upcoming_exam_note: '',
    intake_material_links: '   \n  ',
  }, { today: '2026-11-29' });
  assert.equal(blank.ok, true);
  assert.deepEqual(blank.value, {});
});

test('parseIntakeForm rejects non-object inputs', () => {
  for (const bad of [null, undefined, 'hello', 42, ['a']]) {
    const res = I.parseIntakeForm(bad);
    assert.equal(res.ok, false);
    assert.ok(res.errors._form);
  }
});

test('parseIntakeForm parses FormData and intake_* named inputs', () => {
  const fd = new FormData();
  fd.set('intake_grade', 'כיתה יא');
  fd.set('intake_bagrut_units', '5');
  fd.set('intake_school_topics', '  חדו"א וגזירה  ');
  fd.set('intake_difficulties', 'בעיות קיצון');
  fd.set('intake_goals', 'ציון 90+ בבגרות');
  fd.set('intake_upcoming_exam_date', '2026-12-20');
  fd.set('intake_upcoming_exam_note', 'מבחן מחצית');
  fd.set('intake_material_links', 'https://drive.google.com/file/d/abc123/view\nhttps://docs.google.com/document/d/xyz789/edit');

  const res = I.parseIntakeForm(fd, { today: '2026-11-29' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, {
    grade: 'כיתה יא',
    bagrutUnits: 5,
    schoolTopics: 'חדו"א וגזירה',
    difficulties: 'בעיות קיצון',
    goals: 'ציון 90+ בבגרות',
    upcomingExamDate: '2026-12-20',
    upcomingExamNote: 'מבחן מחצית',
    materialLinks: [
      'https://drive.google.com/file/d/abc123/view',
      'https://docs.google.com/document/d/xyz789/edit',
    ],
  });
});

test('parseIntakeForm validates Bagrut units strictly for grades 10-12 and {3, 4, 5}', () => {
  for (const grade of ['כיתה י', 'כיתה יא', 'כיתה יב', 'כיתה י״א', 'כיתה י"ב']) {
    for (const units of [3, 4, 5]) {
      const res = I.parseIntakeForm({ grade, bagrutUnits: units });
      assert.equal(res.ok, true, `${grade} ${units} should be valid`);
      assert.equal(res.value.bagrutUnits, units);
    }
  }

  // Allowed via options.grade when grade is not in the form payload
  const viaOpt = I.parseIntakeForm({ intake_bagrut_units: '4' }, { grade: 'כיתה י' });
  assert.equal(viaOpt.ok, true);
  assert.equal(viaOpt.value.bagrutUnits, 4);

  // Rejected when grade is below 10 or missing
  for (const grade of ['כיתה א–ב', 'כיתה ז', 'כיתה ח', 'כיתה ט', 'אחר', undefined]) {
    const res = I.parseIntakeForm(grade ? { grade, bagrutUnits: 4 } : { bagrutUnits: 4 });
    assert.equal(res.ok, false, `bagrutUnits with grade=${grade} must fail`);
    assert.ok(res.errors.bagrutUnits);
  }

  // Rejected invalid unit values even for grade 11
  for (const bad of [2, 6, 3.5, '4.5', 'abc', 0, -3]) {
    const res = I.parseIntakeForm({ grade: 'כיתה יא', bagrutUnits: bad });
    assert.equal(res.ok, false, `bagrutUnits=${String(bad)} must fail`);
    assert.ok(res.errors.bagrutUnits);
  }
});

test('parseIntakeForm enforces 1000-character limit on text fields', () => {
  const ok1000 = 'א'.repeat(1000);
  const bad1001 = 'א'.repeat(1001);

  const good = I.parseIntakeForm({
    schoolTopics: ok1000,
    difficulties: ok1000,
    goals: ok1000,
    upcomingExamNote: ok1000,
  });
  assert.equal(good.ok, true);

  for (const field of ['schoolTopics', 'difficulties', 'goals', 'upcomingExamNote']) {
    const bad = I.parseIntakeForm({ [field]: bad1001 });
    assert.equal(bad.ok, false, `${field} over 1000 chars must fail`);
    assert.ok(bad.errors[field]);
  }
});

test('parseIntakeForm validates upcomingExamDate format, calendar validity, and not in the past', () => {
  // Today is allowed
  const todayOk = I.parseIntakeForm({ upcomingExamDate: '2026-11-29' }, { today: '2026-11-29' });
  assert.equal(todayOk.ok, true);
  assert.equal(todayOk.value.upcomingExamDate, '2026-11-29');

  // Future is allowed
  const futureOk = I.parseIntakeForm({ upcomingExamDate: '2027-06-15' }, { today: '2026-11-29' });
  assert.equal(futureOk.ok, true);

  // Past is rejected
  const past = I.parseIntakeForm({ upcomingExamDate: '2026-11-28' }, { today: '2026-11-29' });
  assert.equal(past.ok, false);
  assert.ok(past.errors.upcomingExamDate);

  // Invalid formats and impossible calendar dates are rejected
  for (const bad of ['29/11/2026', '2026-12-1', '2026-02-30', '2026-13-01', 'tomorrow']) {
    const res = I.parseIntakeForm({ upcomingExamDate: bad }, { today: '2026-11-29' });
    assert.equal(res.ok, false, `${bad} must fail`);
    assert.ok(res.errors.upcomingExamDate);
  }
});

test('parseIntakeForm validates Google Drive/Docs materialLinks and max 5 limit', () => {
  const five = [
    'https://drive.google.com/file/d/1/view',
    'https://docs.google.com/document/d/2/edit',
    'https://drive.google.com/drive/folders/3',
    'https://docs.google.com/spreadsheets/d/4/edit',
    'https://docs.google.com/presentation/d/5/edit',
  ];
  const ok5 = I.parseIntakeForm({ materialLinks: five });
  assert.equal(ok5.ok, true);
  assert.deepEqual(ok5.value.materialLinks, five);

  const tooMany = I.parseIntakeForm({
    materialLinks: [...five, 'https://drive.google.com/file/d/6/view'],
  });
  assert.equal(tooMany.ok, false);
  assert.ok(tooMany.errors.materialLinks);

  const badUrls = [
    'http://drive.google.com/file/d/1/view',
    'https://example.com/file',
    'https://drive.google.com.evil.com/file/d/1',
    'https://user:pass@drive.google.com/file/d/1',
    'https://drive.google.com:8443/file/d/1',
    'javascript:alert(1)',
    'not-a-url',
  ];
  for (const url of badUrls) {
    const res = I.parseIntakeForm({ materialLinks: [url] });
    assert.equal(res.ok, false, `${url} must be rejected`);
    assert.ok(res.errors.materialLinks);
  }
});

test('mergeIntake preserves existing values for omitted/empty fields and never invents defaults', () => {
  const fromScratch = I.mergeIntake(null, { studentId: 7, grade: 'כיתה ח', schoolTopics: 'משוואות' });
  assert.deepEqual(fromScratch, {
    studentId: 7,
    grade: 'כיתה ח',
    bagrutUnits: null,
    schoolTopics: 'משוואות',
    difficulties: null,
    goals: null,
    upcomingExamDate: null,
    upcomingExamNote: null,
    materialLinks: [],
    updatedAt: null,
  });

  const existing = {
    studentId: 7,
    grade: 'כיתה יא',
    bagrutUnits: 5,
    schoolTopics: 'פונקציות',
    difficulties: 'אינטגרלים',
    goals: 'בגרות 90+',
    upcomingExamDate: '2027-01-15',
    upcomingExamNote: 'מבחן מסכם',
    materialLinks: ['https://drive.google.com/file/d/a/view'],
    updatedAt: '2026-11-20T10:00:00.000Z',
  };

  // Omitted / empty fields keep existing values; provided fields update
  const merged = I.mergeIntake(existing, {
    grade: '',
    schoolTopics: '   ',
    difficulties: 'טריגונומטריה',
    goals: null,
    materialLinks: [],
  });

  assert.equal(merged.grade, 'כיתה יא');
  assert.equal(merged.bagrutUnits, 5);
  assert.equal(merged.schoolTopics, 'פונקציות');
  assert.equal(merged.difficulties, 'טריגונומטריה');
  assert.equal(merged.goals, 'בגרות 90+');
  assert.equal(merged.upcomingExamDate, '2027-01-15');
  assert.equal(merged.upcomingExamNote, 'מבחן מסכם');
  assert.deepEqual(merged.materialLinks, ['https://drive.google.com/file/d/a/view']);
  assert.notEqual(merged.materialLinks, existing.materialLinks, 'must not alias input array');

  // Downgrading grade below 10 clears inapplicable bagrutUnits
  const downgraded = I.mergeIntake(existing, { grade: 'כיתה ט' });
  assert.equal(downgraded.grade, 'כיתה ט');
  assert.equal(downgraded.bagrutUnits, null);

  // Updating bagrutUnits alone when existing grade is 10-12 works
  const changedUnits = I.mergeIntake(existing, { bagrutUnits: 4 });
  assert.equal(changedUnits.bagrutUnits, 4);
});

test('saveLearnerIntake and getLearnerIntake round-trip and merge across bookings', () => {
  const s = makeStudent('intake-rt', 'נועה');
  assert.equal(I.getLearnerIntake(s.id), null, 'unknown student starts with null intake');

  const first = I.saveLearnerIntake(s.id, {
    grade: 'כיתה י',
    bagrutUnits: 4,
    schoolTopics: 'גאומטריה אנליטית',
    materialLinks: ['https://drive.google.com/file/d/first/view'],
  });
  assert.equal(first.studentId, s.id);
  assert.ok(first.updatedAt);

  const loaded1 = I.getLearnerIntake(s.id);
  assert.deepEqual(loaded1, first);
  assert.equal(loaded1.difficulties, null);
  assert.equal(loaded1.goals, null);

  // Returning booking supplies only missing/changed fields
  const second = I.saveLearnerIntake(s.id, {
    difficulties: 'בעיות תנועה',
    goals: 'לעלות ל-5 יחידות',
    upcomingExamDate: '2027-02-01',
    upcomingExamNote: 'מבחן קבלה',
  });
  assert.equal(second.grade, 'כיתה י');
  assert.equal(second.bagrutUnits, 4);
  assert.equal(second.schoolTopics, 'גאומטריה אנליטית');
  assert.equal(second.difficulties, 'בעיות תנועה');
  assert.equal(second.goals, 'לעלות ל-5 יחידות');
  assert.equal(second.upcomingExamDate, '2027-02-01');
  assert.equal(second.upcomingExamNote, 'מבחן קבלה');
  assert.deepEqual(second.materialLinks, ['https://drive.google.com/file/d/first/view']);
  assert.deepEqual(I.getLearnerIntake(s.id), second);
});

test('snapshotIntakeForBooking freezes per-booking history and ignores later edits', () => {
  const s = makeStudent('intake-snap', 'אורי');
  const b0 = makeBooking(s.id, '2026-12-01T14:00:00.000Z', '2026-12-01T15:30:00.000Z');
  const b1 = makeBooking(s.id, '2026-12-08T14:00:00.000Z', '2026-12-08T15:30:00.000Z');
  const b2 = makeBooking(s.id, '2026-12-15T14:00:00.000Z', '2026-12-15T15:30:00.000Z');

  // Booking 0 before any intake exists -> truthful all-null snapshot
  const snap0 = I.snapshotIntakeForBooking(b0.id, s.id);
  assert.equal(snap0.bookingId, b0.id);
  assert.equal(snap0.studentId, s.id);
  assert.equal(snap0.intake.grade, null);
  assert.equal(snap0.intake.schoolTopics, null);
  assert.deepEqual(snap0.intake.materialLinks, []);

  // Booking 1 after initial intake
  I.saveLearnerIntake(s.id, { grade: 'כיתה יב', bagrutUnits: 5, schoolTopics: 'ווקטורים' });
  const snap1 = I.snapshotIntakeForBooking(b1.id, s.id);
  assert.equal(snap1.intake.schoolTopics, 'ווקטורים');
  assert.equal(snap1.intake.goals, null);

  // Booking 2 after updating intake
  I.saveLearnerIntake(s.id, { schoolTopics: 'מספרים מרוכבים', goals: 'מועד קיץ' });
  const snap2 = I.snapshotIntakeForBooking(b2.id, s.id);
  assert.equal(snap2.intake.schoolTopics, 'מספרים מרוכבים');
  assert.equal(snap2.intake.goals, 'מועד קיץ');

  // Earlier snapshots are unchanged, and re-snapshotting b1 does not overwrite it
  const snap1Again = I.snapshotIntakeForBooking(b1.id, s.id);
  assert.deepEqual(snap1Again, snap1);
  assert.equal(I.getBookingIntakeSnapshot(b1.id).intake.schoolTopics, 'ווקטורים');
  assert.equal(I.getBookingIntakeSnapshot(b0.id).intake.grade, null);
});

test('missingIntakeFields lists only missing applicable fields', () => {
  // Completely unknown
  assert.deepEqual(I.missingIntakeFields(null), ['grade', 'schoolTopics', 'difficulties', 'goals']);
  // Unknown intake, grade 11 chosen on form -> bagrutUnits is applicable and missing
  assert.deepEqual(I.missingIntakeFields(null, 'כיתה יא'), ['bagrutUnits', 'schoolTopics', 'difficulties', 'goals']);
  // Grade 8 -> bagrutUnits is NOT applicable
  assert.deepEqual(
    I.missingIntakeFields({
      studentId: 1, grade: 'כיתה ח', bagrutUnits: null,
      schoolTopics: 'אחוזים', difficulties: null, goals: 'לשפר ציון',
      upcomingExamDate: null, upcomingExamNote: null, materialLinks: [], updatedAt: null,
    }),
    ['difficulties'],
  );
  // Grade 10 with all core fields except bagrutUnits
  assert.deepEqual(
    I.missingIntakeFields({
      studentId: 1, grade: 'כיתה י', bagrutUnits: null,
      schoolTopics: 'פונקציה ריבועית', difficulties: 'גרפים', goals: 'ציון 85',
      upcomingExamDate: null, upcomingExamNote: null, materialLinks: [], updatedAt: null,
    }),
    ['bagrutUnits'],
  );
  // Complete grade 12 intake (optional exam/links empty -> nothing missing)
  assert.deepEqual(
    I.missingIntakeFields({
      studentId: 1, grade: 'כיתה יב', bagrutUnits: 5,
      schoolTopics: 'מרוכבים', difficulties: 'הוכחות', goals: 'בגרות',
      upcomingExamDate: null, upcomingExamNote: null, materialLinks: [], updatedAt: null,
    }),
    [],
  );
});

test('parseIntakeForm supports URLSearchParams, repeated FormData links, and deduplication', () => {
  const params = new URLSearchParams();
  params.set('intake_grade', 'כיתה י');
  params.set('intake_bagrut_units', '3');
  params.set('intake_goals', 'לשפר ביטחון');
  const fromParams = I.parseIntakeForm(params);
  assert.equal(fromParams.ok, true);
  assert.deepEqual(fromParams.value, {
    grade: 'כיתה י',
    bagrutUnits: 3,
    goals: 'לשפר ביטחון',
  });

  const fd = new FormData();
  fd.append('intake_material_links', 'https://drive.google.com/file/d/dup/view');
  fd.append('intake_material_links', 'https://drive.google.com/file/d/dup/view');
  fd.append('intake_material_links', 'https://docs.google.com/document/d/doc1/edit');
  const fromFd = I.parseIntakeForm(fd);
  assert.equal(fromFd.ok, true);
  assert.deepEqual(fromFd.value.materialLinks, [
    'https://drive.google.com/file/d/dup/view',
    'https://docs.google.com/document/d/doc1/edit',
  ]);
});

test('BookingIntake.svelte emits RTL fieldset and named inputs understood by parseIntakeForm', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/lib/components/BookingIntake.svelte', 'utf8');
  assert.match(src, /<fieldset[^>]*dir="rtl"/);
  for (const name of [
    'intake_grade',
    'intake_bagrut_units',
    'intake_school_topics',
    'intake_difficulties',
    'intake_goals',
    'intake_upcoming_exam_date',
    'intake_upcoming_exam_note',
    'intake_material_links',
  ]) {
    assert.ok(src.includes(`name="${name}"`), `missing named input ${name}`);
  }
  assert.match(src, /עדכון פרטים/, 'missing returning-family update toggle');
  assert.match(src, /<option value="">/, 'bagrut units must keep unknown empty option');
});


test('snapshotIntakeForBooking refuses a booking that belongs to another student', () => {
  const owner = makeStudent('intake-owner', 'נועה');
  const other = makeStudent('intake-other', 'גיל');
  I.saveLearnerIntake(other.id, { schoolTopics: 'לא שלה' });
  const b = makeBooking(owner.id, '2027-01-05T14:00:00.000Z', '2027-01-05T15:30:00.000Z');
  assert.throws(() => I.snapshotIntakeForBooking(b.id, other.id), /does not belong/);
  assert.equal(I.getBookingIntakeSnapshot(b.id), null, 'nothing is frozen on a mismatch');
});

test('a family can clear a past exam and saved links explicitly; an unchanged past date is not an error', () => {
  const s = makeStudent('intake-clear', 'טל');
  I.saveLearnerIntake(s.id, {
    upcomingExamDate: '2027-01-10', upcomingExamNote: 'מחצית',
    materialLinks: ['https://drive.google.com/file/d/x/view'], goals: 'להצליח',
  });
  const existing = I.getLearnerIntake(s.id);

  // Resubmitting the saved (now past) date unchanged is accepted and changes nothing.
  const unchanged = I.parseIntakeForm({ intake_upcoming_exam_date: '2027-01-10' }, { today: '2027-02-01', existing });
  assert.equal(unchanged.ok, true);
  assert.equal(unchanged.value.upcomingExamDate, undefined);

  // A newly entered past date is still rejected.
  const fresh = I.parseIntakeForm({ intake_upcoming_exam_date: '2027-01-11' }, { today: '2027-02-01', existing });
  assert.equal(fresh.ok, false);

  const parsed = I.parseIntakeForm({ intake_clear: ['exam', 'materialLinks', 'bogus'] }, { today: '2027-02-01', existing });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.clear, ['exam', 'materialLinks']);
  const saved = I.saveLearnerIntake(s.id, parsed.value, parsed.clear);
  assert.equal(saved.upcomingExamDate, null);
  assert.equal(saved.upcomingExamNote, null);
  assert.deepEqual(saved.materialLinks, []);
  assert.equal(saved.goals, 'להצליח', 'fields not cleared are kept');
});

test('both checked clear controls survive native form submission', () => {
  for (const form of [new FormData(), new URLSearchParams()]) {
    form.append('intake_clear', 'exam');
    form.append('intake_clear', 'materialLinks');
    assert.deepEqual(I.parseIntakeForm(form), { ok: true, value: {}, clear: ['exam', 'materialLinks'] });
  }
});

test('clearing the exam discards an invalid date and note without discarding other edits', () => {
  const form = new FormData();
  form.set('intake_clear', 'exam');
  form.set('intake_upcoming_exam_date', 'invalid');
  form.set('intake_upcoming_exam_note', 'x'.repeat(1001));
  form.set('intake_goals', 'תרגול');
  assert.deepEqual(I.parseIntakeForm(form), { ok: true, value: { goals: 'תרגול' }, clear: ['exam'] });
  form.delete('intake_clear');
  const parsed = I.parseIntakeForm(form);
  assert.equal(parsed.ok, false);
  assert.ok(parsed.errors.upcomingExamDate);
  assert.ok(parsed.errors.upcomingExamNote);
});

test('first intake persists Bagrut units validated against the booking grade', () => {
  const student = makeStudent('intake-booking-grade');
  const parsed = I.parseIntakeForm({ bagrutUnits: 4 }, { grade: 'כיתה יא' });
  assert.equal(parsed.ok, true);
  I.saveLearnerIntake(student.id, parsed.value);
  const stored = I.getLearnerIntake(student.id);
  assert.equal(stored.bagrutUnits, 4);
  assert.equal(stored.grade, 'כיתה יא');
});
