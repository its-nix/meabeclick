// Every quiz and practice game on one page, the practice games read from their
// JSON files in the fake Drive. The test edits a file there, as a tutor would.
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';
import { bookableSlot } from '../booking-slot.mjs';
import { seedRetired } from '../learning-archive-fixture.mjs';
import { visualDeckFixture } from '../visual-deck-fixture.mjs';
import { exportGamesFile, gamesFileText } from '../../src/lib/server/native-learning/games-file.ts';

const directory = mkdtempSync(join(tmpdir(), 'qa-games-drive-'));
const driveList = join(directory, 'files.json');
test.use({ learningConnection: true, serverEnv: { FAKE_DRIVE_FILES: driveList } });
test.describe.configure({ mode: 'serial' });
test.afterAll(() => rmSync(directory, { recursive: true, force: true }));

function mutate(qa, change) {
  const db = new DatabaseSync(qa.dbPath);
  try { db.exec('PRAGMA busy_timeout=5000'); return change(db); } finally { db.close(); }
}
async function connect(qa, page) {
  await page.context().route(/^https:\/\/accounts\.google\.com\//, async route => {
    const provider = new URL(route.request().url());
    const query = new URLSearchParams({ state: provider.searchParams.get('state'), picked_file_ids: 'learning12345', code: 'learning.synthetic-code' });
    const callback = (qa.browserUrl + '/auth/google/callback?' + query).replaceAll('&', '&amp;');
    await route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><meta http-equiv="refresh" content="0;url=${callback}">` });
  });
  await page.goto('/app/library/connection');
  await page.getByRole('button', { name: 'חיבור עם Google', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'מרחב ההוראה עבר בדיקה', exact: true })).toBeVisible();
  await expect.poll(async () => (await (await qa.request('/api/central-drive')).json()).phase, { timeout: 40_000 }).toBe('complete');
}
async function lessonWithGames(qa, { name, title, day, gameTitle }) {
  const response = await qa.request('/api/book', { method: 'POST', cookie: '', json: {
    name, subject: 'מתמטיקה', level: 'כיתה יא · 3 יחידות', phone: '0505551212', email: `games-${day}@example.test`, durationMin: 90,
    ...bookableSlot({ day, hour: 10, minutes: 90 }) } });
  expect(response.status, await response.clone().text()).toBe(200);
  const student = qa.row('SELECT id FROM students_v2 WHERE code=?', (await response.json()).portal.code);
  const { id: bookingId } = qa.row('SELECT id FROM bookings_v2 WHERE student_id=?', student.id);
  const bundle = { ...visualDeckFixture(), title };
  bundle.games[0].title = gameTitle;
  mutate(qa, db => {
    const { snapshot } = db.prepare('SELECT snapshot FROM native_lesson_jobs WHERE booking_id=?').get(bookingId);
    db.prepare("UPDATE native_lesson_jobs SET state='review',snapshot=? WHERE booking_id=?").run(JSON.stringify({ ...JSON.parse(snapshot), authored: { bundle, version: 'c'.repeat(64) } }), bookingId);
  });
  const text = gamesFileText(exportGamesFile(bundle, `booking-${bookingId}`));
  return { bookingId, file: { id: `gamesFile${bookingId}abcdef`, name: `משחקים — שיעור ${bookingId}.json`, role: 'game', sha256: createHash('sha256').update(text).digest('hex'), headRevisionId: 'r1', text } };
}

test('workspace: every game is on one page, read from Drive, and an edit there is played only after approval', async ({ qa }) => {
  const page = await qa.page('tutor');
  await connect(qa, page);
  mutate(qa, db => { if (!db.prepare('SELECT 1 FROM learning_archive').get()) seedRetired(db); });
  const algebra = await lessonWithGames(qa, { name: 'נועה לדוגמה', title: 'משוואות ריבועיות', day: 1, gameTitle: 'פעולה הפוכה' });
  const normal = await lessonWithGames(qa, { name: 'איתי לדוגמה', title: 'התפלגות נורמלית', day: 2, gameTitle: 'שטח מתחת לעקומה' });
  const save = () => writeFileSync(driveList, JSON.stringify([algebra.file, normal.file]));
  save();

  await page.goto('/app/library');
  await page.getByRole('link', { name: 'משחקים ופעילויות', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'כל המשחקים' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'התיקייה ב־Drive' })).toHaveAttribute('href', /^https:\/\/drive\.google\.com\/drive\/folders\//);
  const before = page.getByRole('region', { name: 'לפני השיעור' }), after = page.getByRole('region', { name: 'תרגול אחרי השיעור' });
  await expect(before.getByRole('heading', { name: 'מאגר השאלות הכללי' })).toBeVisible();
  await expect(before.getByRole('link', { name: /^צפייה בשאלות/ })).toHaveCount(2);
  const card = after.locator('[data-game-status]').filter({ hasText: 'נועה לדוגמה' });
  await expect(card).toHaveAttribute('data-game-status', 'waiting');
  await expect(card).toContainText('מחכה לאישור השיעור');
  await expect(card).toContainText('פעולה הפוכה');
  await expect(card.getByRole('link', { name: /קובץ המשחק ב־Drive/ })).toHaveAttribute('href', `https://drive.google.com/file/d/${algebra.file.id}/view`);
  await qa.evidence(page, 'all-games');

  await page.getByRole('button', { name: 'התפלגות נורמלית' }).click();
  await expect(card).toHaveCount(0);
  await expect(after.locator('[data-game-status]')).toHaveCount(1);
  await expect(before.getByRole('heading', { name: 'מאגר השאלות הכללי' })).toBeVisible();
  await page.getByRole('button', { name: 'כל הנושאים' }).click();

  // The tutor edits one file in Drive and breaks the other.
  const edited = JSON.parse(algebra.file.text);
  edited.games[0].title = 'פעולה הפוכה, מתוקן ב־Drive';
  edited.games[0].rounds[0].title = 'סיבוב מתוקן ב־Drive';
  Object.assign(algebra.file, { text: JSON.stringify(edited), headRevisionId: 'r2' });
  Object.assign(normal.file, { text: '{"version":1,', headRevisionId: 'r2' });
  save();
  await page.reload();
  await expect(card).toHaveAttribute('data-game-status', 'changed');
  await expect(card).toContainText('מתוקן ב־Drive');
  const broken = after.locator('[data-game-status]').filter({ hasText: 'איתי לדוגמה' });
  await expect(broken).toHaveAttribute('data-game-status', 'broken');
  await expect(broken).toContainText('JSON');
  await expect(broken.getByRole('button')).toHaveCount(0);
  await qa.evidence(page, 'all-games-changed');

  // The preview plays the edited file, graded by the server from that same version.
  const href = await card.getByRole('link', { name: /^פתיחת המשחק פעולה הפוכה/ }).getAttribute('href');
  const player = await page.context().newPage();
  expect((await player.goto(href)).status()).toBe(200);
  await expect(player.getByText('סיבוב מתוקן ב־Drive').filter({ visible: true }).first()).toBeVisible();
  const round = edited.games[0].rounds[0];
  const graded = await player.evaluate(async ({ id, taskId, version }) => (await fetch(`/api/native-activities/${id}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, taskId, action: 'attempt', input: [-0.5, 0.5], eventId: 'games-page' }),
  })).status, { id: new URL(href, qa.browserUrl).pathname.split('/').at(-1), taskId: round.id, version: createHash('sha256').update(algebra.file.text).digest('hex') });
  expect(graded).toBe(200);
  await player.close();
  for (const role of ['student', 'parent', 'anonymous']) expect((await qa.request(href, { cookie: qa.cookies[role] })).status).not.toBe(200);

  // The file changes again before the click: nothing is approved, and the page shows the newer version.
  edited.games[0].title = 'פעולה הפוכה, גרסה שלישית';
  Object.assign(algebra.file, { text: JSON.stringify(edited), headRevisionId: 'r3' });
  save();
  await card.getByRole('button', { name: 'אישור השינוי' }).click();
  await expect(card.getByRole('alert')).toContainText('השתנה שוב');
  await expect(card).toContainText('גרסה שלישית');
  expect(qa.row('SELECT count(*) n FROM game_file_versions WHERE approval IS NOT NULL').n).toBe(0);
  await card.getByRole('button', { name: 'אישור השינוי' }).click();
  await expect(card).toHaveAttribute('data-game-status', 'waiting');
  await expect(card.getByRole('button')).toHaveCount(0);
  expect(qa.row('SELECT sha256 FROM game_file_versions WHERE approval IS NOT NULL').sha256).toBe(createHash('sha256').update(algebra.file.text).digest('hex'));
  expect(qa.row('SELECT count(*) n FROM native_games').n, 'approving a file releases nothing without the lesson').toBe(0);

  const wrongOrigin = await qa.request(`/api/game-versions/${algebra.bookingId}`, { method: 'POST', json: { fileId: algebra.file.id, sha256: 'a'.repeat(64) } });
  expect(wrongOrigin.status).toBe(403);
  expect((await qa.request(`/api/game-versions/${algebra.bookingId}`, { method: 'POST', cookie: qa.cookies.student, json: {}, origin: true })).status).toBe(401);
});
