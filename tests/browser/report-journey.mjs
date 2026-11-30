// Synthetic-only browser journey for the integrated lesson report: one confirmation files
// the report and records delivery intent behind the owner gate; a failed or interrupted
// delivery shows on the dashboard and retries without filing again. Desktop 1280x800 and
// phone 390x844. Build first (npm run build).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { nativeLesson } from '../characterization/report-native-fixture.mjs';

const evidence = process.env.EVIDENCE_DIR ?? join(tmpdir(), 'meabeclick-report-journey');
await mkdir(evidence, { recursive: true });
const VIEWPORTS = [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : chromium.executablePath()),
  headless: true,
});
const pageErrors = [];

async function openTutor(lesson, viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  await context.route('https://fonts.googleapis.com/**', route => route.abort());
  const [name, ...value] = lesson.cookie.split('=');
  await context.addCookies([{ name, value: value.join('='), url: lesson.baseUrl, httpOnly: true, sameSite: 'Lax' }]);
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  return { context, page };
}

const isFiling = request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/reports';

/** Counts the report POSTs the page sends, so "one confirmation" is checked on the wire. */
function countFilings(page) {
  const seen = { n: 0 };
  page.on('request', request => { if (isFiling(request)) seen.n++; });
  return seen;
}

async function openReport(page, lesson) {
  await page.goto(`${lesson.baseUrl}/app/report/${lesson.bookingId}`);
  await page.getByRole('heading', { level: 1 }).waitFor();
}

async function noOverflow(page, label) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${label} overflows`);
}

const submitButton = page => page.getByRole('button', { name: 'שליחת הדיווח' });
const materialBoxes = page => page.locator('fieldset.delivery input[type="checkbox"]');

/** The tutor's one pass through the form: assess the planned skill, mark the off-plan objective
 *  not taught, select both student materials, confirm the verified deck. Nothing else is touched. */
async function fillReport(page, lesson) {
  await page.getByRole('group', { name: `הבנה בשיעור: ${lesson.skill.title}` }).getByRole('button', { name: 'הבין/ה' }).click();
  await page.locator('.coverage-topic').nth(1).locator('select').selectOption('false');
  for (const box of await materialBoxes(page).all()) await box.check();
  await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
}

async function ownerGateClosed(viewportName, viewport) {
  const lesson = await nativeLesson();
  const { context, page } = await openTutor(lesson, viewport);
  const { db, bookingId, skill } = lesson;
  try {
    await openReport(page, lesson);
    assert.equal(await page.getByLabel('לימדתי מהגרסה הזו של המצגת').isChecked(), false, 'attestation starts unticked');
    assert.equal(await materialBoxes(page).count(), 2);
    for (const box of await materialBoxes(page).all()) assert.equal(await box.isChecked(), false, 'no material is preselected');
    assert.equal(await page.getByRole('checkbox', { name: `נלמד בשיעור: ${skill.title}` }).isChecked(), true,
      'the planned objective’s skill is prepopulated');
    assert.equal(await submitButton(page).isDisabled(), true, 'nothing saves before the confirmation');
    assert.match(await page.locator('fieldset.delivery').innerText(), /ממתינה להפעלה על ידי הבעלים/, 'the owner gate is said on the page');
    const tap = await submitButton(page).boundingBox();
    assert.ok(tap.height >= 44, `submit is a ${tap.height}px tap target`);

    await fillReport(page, lesson);
    assert.equal(await submitButton(page).isEnabled(), true, 'the confirmation unlocks the one save');
    const filings = countFilings(page);
    await submitButton(page).click();
    await page.waitForURL(/\/app\/plan\//);
    assert.equal(filings.n, 1, 'one confirmation sends one filing');

    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_report_notes').get().n, 1);
    const intent = db.prepare('SELECT status, materials FROM lesson_deliveries WHERE booking_id=?').get(bookingId);
    assert.equal(intent.status, 'disabled', 'closed gate records intent and never releases');
    assert.equal(JSON.parse(intent.materials).length, 2);
    assert.equal(db.prepare('SELECT count(*) AS n FROM native_games').get().n, 0);
    assert.equal(db.prepare('SELECT status FROM plan_events WHERE type=\'status\' AND node_id=?').get(skill.id).status, 'with_help');

    await openReport(page, lesson);
    assert.match(await page.locator('.delivery').innerText(), /הבחירה נרשמה\. המסירה ממתינה להפעלה על ידי הבעלים\./);
    assert.equal(await page.getByRole('button', { name: /מסירה עכשיו|ניסיון חוזר למסירה/ }).count(), 0, 'no release control while the gate is shut');
    for (const box of await materialBoxes(page).all()) assert.equal(await box.isChecked(), true, 'the saved choice is shown back');
    await noOverflow(page, `${viewportName} report after save`);
    await page.screenshot({ path: join(evidence, `closed-${viewportName}-report.png`), fullPage: true });

    await page.goto(`${lesson.baseUrl}/app/dashboard`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.equal(await page.getByText('מסירת תרגול שטרם הושלמה').count(), 0, 'a shut gate with a recorded choice is not an alert');
    await noOverflow(page, `${viewportName} dashboard`);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

async function rejectRemappedObjective(viewport) {
  const lesson = await nativeLesson();
  const { context, page } = await openTutor(lesson, viewport);
  const { db, bookingId, skill, planId } = lesson;
  try {
    await openReport(page, lesson);
    await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    const replacement = db.prepare("SELECT id FROM plan_nodes WHERE plan_id=? AND kind='skill' AND id<>? AND visibility<>'hidden' LIMIT 1").get(planId, skill.id);
    db.prepare('UPDATE plan_nodes SET title=? WHERE id=?').run(skill.title + ' (מעודכן)', skill.id);
    db.prepare('UPDATE plan_nodes SET title=? WHERE id=?').run(skill.title, replacement.id);
    const response = page.waitForResponse(res => isFiling(res.request()));
    await submitButton(page).click();
    assert.equal((await response).status(), 409);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports WHERE booking_id=?').get(bookingId).n, 0);

    await openReport(page, lesson);
    await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    await submitButton(page).click();
    await page.waitForURL(/\/app\/plan\//);
    const filed = db.prepare('SELECT teaching_coverage FROM lesson_report_notes JOIN lesson_reports ON lesson_reports.id=report_id WHERE booking_id=?').get(bookingId);
    assert.equal(JSON.parse(filed.teaching_coverage).coverage.objectiveSkills.planned, replacement.id);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

async function correctSavedDeck(viewport, correctionMode, legacy = false) {
  const lesson = await nativeLesson();
  const { context, page } = await openTutor(lesson, viewport);
  const { db, skill, jobId, planId } = lesson;
  try {
    const [nextSkill, independent] = db.prepare(`SELECT min(id) AS id, title FROM plan_nodes WHERE plan_id=? AND kind='skill'
      AND title<>? GROUP BY title HAVING count(*)=1 ORDER BY min(id) LIMIT 2`).all(planId, skill.title);
    await openReport(page, lesson);
    const independentBox = page.getByRole('checkbox', { name: `נלמד בשיעור: ${independent.title}`, exact: true });
    if (!await independentBox.count()) {
      await page.getByRole('button', {name:/חפשו יכולת אחרת/}).click();
      await page.getByPlaceholder('חיפוש יכולת…').fill(independent.title);
    }
    await independentBox.check();
    await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    await submitButton(page).click();
    await page.waitForURL(/\/app\/plan\//);

    if (legacy) db.exec("UPDATE lesson_report_notes SET teaching_coverage=json_remove(teaching_coverage,'$.coverage.objectiveSkills')");
    const renamedTitle = skill.title + ' (מעודכן)';
    db.prepare('UPDATE plan_nodes SET title=? WHERE id=?').run(renamedTitle, skill.id);
    const row = db.prepare('SELECT snapshot, bundle FROM native_lesson_jobs WHERE id=?').get(jobId);
    const snapshot = JSON.parse(row.snapshot);
    const receipt = JSON.parse(row.bundle);
    snapshot.authored.bundle.objectives[0].title = nextSkill.title;
    const version = createHash('sha256').update(JSON.stringify(snapshot.authored.bundle)).digest('hex');
    snapshot.authored.version = version;
    receipt.provenance.bundleVersion = version;
    db.prepare('UPDATE native_lesson_jobs SET snapshot=?,bundle=? WHERE id=?')
      .run(JSON.stringify(snapshot), JSON.stringify(receipt), jobId);

    await openReport(page, lesson);
    const source = page.getByLabel('חומר השיעור');
    assert.equal(await source.inputValue(), 'saved');
    const mapped = page.locator('.coverage-topic').first().locator('.mapped-skill');
    await source.selectOption('current');
    assert.ok((await mapped.innerText()).includes(nextSkill.title));
    if (correctionMode === 'saved') {
      await source.selectOption('saved');
      if (!legacy) assert.ok((await mapped.innerText()).includes(renamedTitle));
    }
    const taught = page.locator('.coverage-topic').first().locator('select');
    const covered = page.getByRole('checkbox', { name: `נלמד בשיעור: ${renamedTitle}` });
    await taught.selectOption('false');
    await source.selectOption('manual');
    await source.selectOption(correctionMode);
    assert.equal(await taught.inputValue(), 'false', 'returning to the selected deck preserves the correction');
    if (correctionMode === 'current') await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    assert.equal(await covered.isChecked(), false);
    if (legacy) {
      const submit = page.getByRole('button', { name: 'תיקון הדיווח' });
      assert.ok(await submit.isDisabled());
      await independentBox.check();
      await page.getByLabel('בדקתי את בחירת היכולות לתיקון').check();
    }
    const [response] = await Promise.all([
      page.waitForResponse(r => isFiling(r.request())),
      page.getByRole('button', { name: 'תיקון הדיווח' }).click(),
    ]);
    assert.ok(response.ok(), await response.text());
    assert.deepEqual(response.request().postDataJSON().coveredSkillIds, [independent.id]);
    assert.equal(response.request().postDataJSON().coverage.topics[0].covered, false);
    const filed = await response.json();
    const skills = filed.tree.flatMap(t => t.branches.flatMap(b => b.skills));
    assert.equal(skills.find(s => s.id === skill.id).coveredAt, null);
    assert.equal(skills.find(s => s.id === nextSkill.id).coveredAt, null);
    assert.ok(skills.find(s => s.id === independent.id).coveredAt);
    assert.equal(response.request().postDataJSON().coverage.selection, correctionMode);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

async function correctDeletedSkill(viewport) {
  const lesson = await nativeLesson();
  const { context, page } = await openTutor(lesson, viewport);
  const { db, skill } = lesson;
  try {
    db.prepare("UPDATE plan_nodes SET title=title || ' (מקור)' WHERE id=?").run(skill.id);
    const row = db.prepare(`INSERT INTO plan_nodes(plan_id,parent_id,key,kind,title,position,visibility)
      SELECT plan_id,parent_id,'temporary-report-skill','skill',?,position,'active' FROM plan_nodes WHERE id=?`).run(skill.title,skill.id);
    await openReport(page, lesson);
    await page.locator('.coverage-topic').first().locator('select').selectOption('false');
    await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    await submitButton(page).click();
    await page.waitForURL(/\/app\/plan\//);
    db.prepare('DELETE FROM plan_nodes WHERE id=?').run(row.lastInsertRowid);
    await openReport(page, lesson);
    await page.getByText('היכולת כבר אינה ברשימת היכולות').waitFor();
    await page.locator('.coverage-topic').first().locator('select').selectOption('true');
    const [response] = await Promise.all([
      page.waitForResponse(r => isFiling(r.request())),
      page.getByRole('button', {name:'תיקון הדיווח'}).click(),
    ]);
    assert.ok(response.ok(), await response.text());
    const body = response.request().postDataJSON();
    assert.equal(body.coverage.topics[0].covered, true);
    assert.deepEqual(body.coveredSkillIds, []);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

async function manualCoverage(viewport, roundTrip = false) {
  const lesson = await nativeLesson();
  const { context, page } = await openTutor(lesson, viewport);
  try {
    await openReport(page, lesson);
    const skill = page.getByRole('checkbox', { name: `נלמד בשיעור: ${lesson.skill.title}` });
    assert.ok(await skill.isChecked());
    const source = page.getByLabel('חומר השיעור');
    const taught = page.locator('.coverage-topic').first().locator('select');
    if (roundTrip) await taught.selectOption('false');
    await source.selectOption('manual');
    assert.equal(await skill.isChecked(), false);
    if (roundTrip) {
      await source.selectOption('current');
      assert.equal(await taught.inputValue(), 'false');
      assert.equal(await skill.isChecked(), false);
      await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    }
    const [response] = await Promise.all([
      page.waitForResponse(r => isFiling(r.request())),
      submitButton(page).click(),
    ]);
    assert.ok(response.ok(), await response.text());
    if (roundTrip) assert.equal(response.request().postDataJSON().coverage.topics[0].covered, false);
    assert.deepEqual(response.request().postDataJSON().coveredSkillIds, []);
    assert.equal(lesson.db.prepare("SELECT COUNT(*) AS n FROM plan_events WHERE type='covered'").get().n, 0);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

async function failedThenInterruptedDelivery(viewportName, viewport) {
  const lesson = await nativeLesson({ env: { NATIVE_STUDENT_DELIVERY_ENABLED: 'true' } });
  const { context, page } = await openTutor(lesson, viewport);
  const { db, bookingId } = lesson;
  const deliveryRow = () => db.prepare('SELECT status, attempts, last_error FROM lesson_deliveries WHERE booking_id=?').get(bookingId);
  try {
    await openReport(page, lesson);
    assert.match(await page.locator('.delivery').innerText(), /שליחת הדיווח מאשרת את החומרים המסומנים/, 'the open gate says what a confirmation releases');
    await fillReport(page, lesson);
    await materialBoxes(page).last().uncheck();
    const filings = countFilings(page);
    await submitButton(page).click();
    await page.getByText('המסירה לתלמיד/ה נכשלה').waitFor();
    assert.equal(filings.n, 1, 'a failed delivery never causes a second filing');
    assert.match(page.url(), /\/app\/report\//, 'a failed delivery keeps the saved report on screen');
    assert.equal(deliveryRow().status, 'failed');
    assert.match(deliveryRow().last_error, /workspace_unavailable/);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 1, 'the report is saved');

    await page.goto(`${lesson.baseUrl}/app/dashboard`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    const link = page.getByRole('link', { name: 'בדיקת המסירה' });
    assert.equal(await page.getByText('מסירת תרגול שטרם הושלמה').count(), 1, 'the failed delivery is an alert on the dashboard');
    assert.equal(await link.getAttribute('href'), `/app/report/${bookingId}`);
    await noOverflow(page, `${viewportName} dashboard alert`);
    await page.screenshot({ path: join(evidence, `failed-${viewportName}-dashboard.png`), fullPage: true });
    await link.click();
    await page.waitForURL(new RegExp(`/app/report/${bookingId}$`));

    const retry = page.getByRole('button', { name: 'ניסיון חוזר למסירה' });
    const material = materialBoxes(page).first();
    await material.uncheck();
    assert.ok(await retry.isDisabled(), 'retry cannot release a material the tutor just unchecked');
    await material.check();
    const note = page.locator('.note-field textarea');
    await note.fill('טיוטה שטרם נשמרה');
    const coverage = page.locator('.coverage-topic').first().locator('select');
    await coverage.selectOption('false');
    assert.ok(await retry.isEnabled(), 'restoring the saved selection permits retry');
    await Promise.all([
      page.waitForResponse(r => isFiling(r.request()) && r.ok()),
      retry.click(),
    ]);
    await page.getByText('המסירה לתלמיד/ה נכשלה').waitFor();
    await retry.waitFor({ state: 'visible' });
    assert.equal(await note.inputValue(), 'טיוטה שטרם נשמרה');
    assert.equal(await coverage.inputValue(), 'false');
    assert.equal(deliveryRow().attempts, 2, 'the retry runs the delivery again');
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 1, 'a retry never re-files');
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_report_notes').get().n, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM native_games').get().n, 0, 'a failed retry releases nothing');

    // A run cut short by a restart leaves the intent 'pending' with nothing in flight.
    db.prepare("UPDATE lesson_deliveries SET status='pending', last_error=NULL WHERE booking_id=?").run(bookingId);
    await page.reload();
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.match(await page.locator('.delivery').innerText(), /המסירה בתהליך/, 'an interrupted run says it is still pending');
    const resume = page.getByRole('button', { name: 'מסירה עכשיו' });
    assert.equal(await resume.count(), 1, 'an interrupted run can be run again');
    await page.goto(`${lesson.baseUrl}/app/dashboard`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.equal(await page.getByText('מסירת תרגול שטרם הושלמה').count(), 1, 'an interrupted run is an alert too');
    await page.goto(`${lesson.baseUrl}/app/report/${bookingId}`);
    await page.getByRole('button', { name: 'מסירה עכשיו' }).click();
    await page.getByText('המסירה לתלמיד/ה נכשלה').waitFor();
    assert.equal(deliveryRow().attempts, 3);
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_reports').get().n, 1, 'resuming never re-files');
    assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_report_notes').get().n, 1);
    const second = await context.newPage();
    await openReport(second, lesson);
    assert.equal(await materialBoxes(page).last().isChecked(), false);
    await materialBoxes(second).last().check();
    await Promise.all([
      second.waitForResponse(r => isFiling(r.request()) && r.ok()),
      second.getByRole('button', { name: 'תיקון הדיווח' }).click(),
    ]);
    const attempts = deliveryRow().attempts;
    const [stale] = await Promise.all([
      page.waitForResponse(r => isFiling(r.request())),
      retry.click(),
    ]);
    assert.equal(stale.status(), 409, 'the old tab cannot retry a different selection');
    assert.equal(deliveryRow().attempts, attempts);
    await second.close();
    await noOverflow(page, `${viewportName} resumed delivery`);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

try {
  for (const [name, viewport] of VIEWPORTS) {
    await rejectRemappedObjective(viewport);
    await correctSavedDeck(viewport, 'saved');
    await correctSavedDeck(viewport, 'current');
    await correctSavedDeck(viewport, 'saved', true);
    await correctDeletedSkill(viewport);
    await manualCoverage(viewport);
    await manualCoverage(viewport, true);
    await ownerGateClosed(name, viewport);
    await failedThenInterruptedDelivery(name, viewport);
  }
  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
  console.log(JSON.stringify({ syntheticOnly: true, viewports: VIEWPORTS.map(([name]) => name), ok: true }));
} finally {
  await browser.close();
}
