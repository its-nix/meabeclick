// A committed, enrolled booking feeds the student learning memory through the
// real /api/book route: validated intake facts become student-visible family
// items, the family's free text stays tutor-private.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

test('an enrolled booking writes intake memory: structured facts student-visible, free text tutor-private', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'נועה זיכרון', subject: 'מתמטיקה', request: 'פונקציות',
        phone: '0501234567', email: 'memory-family@example.com', level: 'כיתה יא', durationMin: 45,
        ...bookableSlot({ day: 1, hour: 10, minutes: 45 }),
        intake: { grade: 'כיתה יא', bagrutUnits: 5, difficulties: 'לחץ במבחנים', goals: 'להגיע ל-90' },
      }),
    });
    assert.equal(r.status, 200, await r.clone().text());
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const rows = db.prepare(`SELECT m.source_ref, m.section, m.tier, m.text FROM student_memory_items m
      JOIN students_v2 s ON s.id = m.student_id WHERE s.name = ? ORDER BY m.source_ref`).all('נועה זיכרון');
    db.close();
    const by = Object.fromEntries(rows.map(x => [x.source_ref, x]));
    assert.ok(rows.every(x => x.tier === 'family'), JSON.stringify(rows));
    assert.equal(by['intake:grade']?.section, 'student-visible');assert.equal(by['intake:grade'].text, 'כיתה: כיתה יא');
    assert.equal(by['intake:bagrut-units']?.section, 'student-visible');
    assert.equal(by['intake:difficulties']?.section, 'tutor-private');
    assert.equal(by['intake:goals']?.section, 'tutor-private');
  } finally { await stop(); }
});
