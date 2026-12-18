// tests/characterization/progress-note-privacy.test.mjs
//
// The tutor writes the progress note for the parents: the field is labelled
// "הערה שרק ההורים יכולים לקרוא". The parent's session gets it; the child's
// own session gets it nowhere — not in the portal API, not in the homework
// reply, not inside any page it can open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, familySession } from './harness.mjs';
import { book } from './report-native-fixture.mjs';

const NOTE = 'PARENTS-ONLY-NOTE';

test('the parents-only progress note never reaches the child’s own session', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const booked = await book(baseUrl);
    const code = booked.portal.code;
    const db = new DatabaseSync(dbPath);
    db.prepare('UPDATE students_v2 SET progress_note = ? WHERE code = ?').run(NOTE, code);
    db.prepare(`INSERT INTO homework (student_id, task, assigned_at)
      SELECT id, 'תרגיל 1', '2026-01-01T00:00:00.000Z' FROM students_v2 WHERE code = ?`).run(code);
    const homeworkId = Number(db.prepare('SELECT id FROM homework ORDER BY id DESC LIMIT 1').get().id);
    db.close();

    const parent = await familySession(booked.portal.link);
    const share = await (await fetch(`${baseUrl}/api/student-link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: parent }, body: JSON.stringify({ code }),
    })).json();
    const child = await familySession(share.link);

    const parentPortal = await (await fetch(`${baseUrl}/api/portal/${code}?kind=parent`, { headers: { Cookie: parent } })).json();
    assert.equal(parentPortal.progress.note, NOTE, 'the parent still reads the note');

    for (const path of [`/api/portal/${code}`, `/api/portal/${code}?kind=student`,
      `/app/student?s=${code}`, `/app/student?s=${code}&v=hw`, `/app/student?s=${code}&v=progress`]) {
      const r = await fetch(baseUrl + path, { headers: { Cookie: child } });
      assert.equal(r.status, 200, path);
      assert.doesNotMatch(await r.text(), new RegExp(NOTE), `${path} leaked the note to the child`);
    }

    const submitted = await fetch(`${baseUrl}/api/portal/${code}/homework`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: child }, body: JSON.stringify({ id: homeworkId, submitted: true }),
    });
    assert.equal(submitted.status, 200, await submitted.clone().text());
    assert.doesNotMatch(await submitted.text(), new RegExp(NOTE), 'the homework reply leaked the note');
  } finally { await stop(); }
});
