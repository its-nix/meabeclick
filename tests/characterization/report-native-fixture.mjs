// Synthetic report fixtures: a booked student with a plan, a past lesson, and a
// native lesson whose draft sits in review behind a verifiable current deck
// (fake Google). Shared by report-api.test.mjs and tests/browser/report-journey.mjs.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, login } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

// The fixture shares this SQLite file with the running app.
export function openReportDatabase(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout=5000');
  return db;
}

export const book = (baseUrl, over = {}) => fetch(`${baseUrl}/api/book`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'יובל כהן', subject: 'מתמטיקה', level: 'כיתה יא',
    phone: '0501234567', email: 'orit@example.com', durationMin: 90,
    ...bookableSlot({ minutes: 90 }),
    ...over,
  }),
}).then(r => r.json());

export const post = (url, body, cookie) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body),
});

/** Books a lesson IN THE PAST (so it is reportable), creates a plan, and
 *  returns the ids the tests need. The booking API refuses a past slot, so
 *  the row is aged with a direct UPDATE through the test's own DB path. */
export async function pastLesson(baseUrl, dbPath) {
  const booked = await book(baseUrl);
  const cookie = await login(baseUrl);
  const created = await (await post(`${baseUrl}/api/plans`, {
    code: booked.portal.code, subject: 'מתמטיקה', templateId: 'math-5u', goal: 'בגרות',
  }, cookie)).json();

  const db = openReportDatabase(dbPath);
  db.prepare(`UPDATE bookings_v2 SET start = '2026-01-05T10:00:00.000Z', "end" = '2026-01-05T11:30:00.000Z'`).run();
  const bookingId = Number(db.prepare(`SELECT id FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get().id);
  db.close();

  const skill = created.tree[0].branches[0].skills[0];
  return { booked, cookie, bookingId, skill, planId: created.plan.id };
}

/** A past lesson with a native draft in review and a verifiable current deck (fake Google). */
/** `env` overrides the owner gate only when a test asks for it: the gate stays shut by default, whatever the shell has. */
export async function nativeLesson({ objectives, title = 'חזקות: חוקי חזקות', games, env = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'report-delivery-'));
  const workspacePath = join(dir, 'workspace.json');
  const slidesPath = join(dir, 'slides.json');
  const workspace = { version: 1, ownerEmail: 'owner@example.test', projectFolderId: 'project12345',
    learningFolderId: 'learning12345', spreadsheetId: 'spreadsheet12345', templatesFolderId: 'templates12345',
    libraryFolderId: 'library12345', studentsFolderId: 'students12345', reviewFolderId: 'review12345',
    studentProfileTemplateId: 'profile12345', lessonBriefTemplateId: 'brief12345' };
  const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  await writeFile(workspacePath, JSON.stringify(workspace));
  const server = await startServer({ fakeGoogle: true, env: {
    LEARNING_GOOGLE_CLIENT_ID: 'synthetic-learning-client', LEARNING_GOOGLE_CLIENT_SECRET: 'synthetic-learning-secret',
    LEARNING_GOOGLE_WORKSPACE_FILE: workspacePath, LEARNING_GOOGLE_TOKEN_KEY: 'ab'.repeat(32),
    FAKE_REPORT_SLIDES_FILE: slidesPath, NATIVE_STUDENT_DELIVERY_ENABLED: 'false', ...env,
  } });
  const { baseUrl, dbPath } = server;
  const lesson = await pastLesson(baseUrl, dbPath);
  const connect = await fetch(baseUrl + '/api/frontend/library/connection?action=connect', {
    method: 'POST', redirect: 'manual', headers: { Cookie: lesson.cookie, Origin: baseUrl },
  });
  if (!connect.ok) throw new Error(`Drive test fixture could not start consent (${connect.status})`);
  const state = new URL((await connect.json()).destination).searchParams.get('state');
  const browser = connect.headers.getSetCookie()[0].split(';')[0];
  await fetch(baseUrl + '/auth/google/callback?' + new URLSearchParams({
    state, code: 'learning.synthetic-code', picked_file_ids: workspace.learningFolderId,
  }), { redirect: 'manual', headers: { Cookie: lesson.cookie + '; ' + browser } });

  const db = openReportDatabase(dbPath);
  const booking = db.prepare('SELECT * FROM bookings_v2 WHERE id=?').get(lesson.bookingId);
  const selectedObjectives = objectives ?? [{id:'planned',title:lesson.skill.title},{id:'extra',title:'נושא מחוץ לתכנית'}];
  const bundle = {title,objectives:selectedObjectives,homework:[{objectiveId:selectedObjectives[0].id}],
    games:games??[{id:'g1',rounds:selectedObjectives.map(objective=>({objectiveId:objective.id}))}]};
  const version = sha(bundle);
  const receipt = { version: 1, state: 'draft', sourceHash: '9'.repeat(64),
    reviewFolderId: 'report-synthetic-folder', homeworkContentHash:sha([]), slides: { id: 'report-synthetic-slides' },
    homework: { id: 'report-synthetic-homework' }, notesLocation: 'slides', provenance: { bundleVersion: version } };
  const snapshot = { bookingId: lesson.bookingId, studentId: booking.student_id, enrollmentId: booking.enrollment_id,
    start: booking.start, authored: { version, bundle } };
  db.prepare(`UPDATE native_lesson_jobs SET state='review', snapshot=?, bundle=? WHERE booking_id=?`)
    .run(JSON.stringify(snapshot), JSON.stringify(receipt), lesson.bookingId);
  const jobId = db.prepare('SELECT id FROM native_lesson_jobs WHERE booking_id=?').get(lesson.bookingId).id;
  const binding = sha([jobId, lesson.bookingId, booking.student_id, booking.enrollment_id, booking.start, receipt]);
  await writeFile(slidesPath, JSON.stringify({ id: receipt.slides.id, name: 'מצגת בדיקה', modifiedTime: '2026-07-01T10:00:00Z',
    mimeType: 'application/vnd.google-apps.presentation', parents: [receipt.reviewFolderId],
    owners: [{ emailAddress: workspace.ownerEmail }], permissions: [{ type: 'user' }], trashed: false, version: '5',
    appProperties: { meaCentralScope: sha(['meabeclick-central-v1', workspace.ownerEmail, workspace.learningFolderId]) } }));
  return { ...server, ...lesson, db, jobId, receipt, binding, slidesPath, token: sha([binding, '5']), homeworkToken: sha([receipt.homework.id,'1',sha([])]),
    async cleanup() { db.close(); await server.stop(); await rm(dir, { recursive: true, force: true }); } };
}
