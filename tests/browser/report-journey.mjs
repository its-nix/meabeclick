// Synthetic-only browser journey for the integrated lesson report: one confirmation files
// the report and records delivery intent behind the owner gate; a failed or interrupted
// delivery shows on the dashboard and retries without filing again. Desktop 1280x800 and
// phone 390x844. Build first (npm run build).
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, countFilings, pageErrors, isFiling, openReport, openTutor, submitButton } from './report-browser-session.mjs';
import { verifyCoverage } from './report-coverage-journey.mjs';
import { nativeLesson } from '../characterization/report-native-fixture.mjs';

const evidence = process.env.EVIDENCE_DIR ?? join(tmpdir(), 'meabeclick-report-journey');
await mkdir(evidence, { recursive: true });
const VIEWPORTS = [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
];
async function noOverflow(page, label) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${label} overflows`);
}

const materialBoxes = page => page.locator('fieldset.delivery .material-option input[type="checkbox"]');

/** The tutor's one pass through the form: assess the planned skill, mark the off-plan objective
 *  not taught, select both student materials, confirm the verified deck. Nothing else is touched. */
async function fillReport(page, lesson, partial=true) {
  await page.getByRole('group', { name: `הבנה בשיעור: ${lesson.skill.title}` }).getByRole('button', { name: 'הובן' }).click();
  if(partial)await page.locator('.coverage-topic').nth(1).locator('select').selectOption('false');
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
    const reviewHomework = page.getByRole('link', { name: 'בדיקת דף העבודה הנוכחי' });
    assert.match(await reviewHomework.getAttribute('href'), /^https:\/\/docs\.google\.com\/document\/d\/[^/]+\/edit$/);
    const taughtTopics = await page.locator('.coverage-topic select').all();
    for (const topic of taughtTopics) await topic.selectOption('false');
    for (const box of await materialBoxes(page).all()) assert.ok(await box.isDisabled(), 'no practice can be selected without taught objectives');
    assert.equal(await reviewHomework.count(), 0);
    for (const topic of taughtTopics) await topic.selectOption('true');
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
    assert.equal(await page.getByRole('button', { name: /מסירה עכשיו|ניסיון חוזר למסירה|^לנסות שוב$/ }).count(), 0, 'no release control while the gate is shut');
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

async function failedThenInterruptedDelivery(viewportName, viewport) {
  const lesson = await nativeLesson({ env: { NATIVE_STUDENT_DELIVERY_ENABLED: 'true' } });
  const { context, page } = await openTutor(lesson, viewport);
  const { db, bookingId } = lesson;
  const deliveryRow = () => db.prepare('SELECT status, attempts, last_error FROM lesson_deliveries WHERE booking_id=?').get(bookingId);
  try {
    await openReport(page, lesson);
    assert.match(await page.locator('.delivery').innerText(), /שליחת הדיווח מאשרת את התרגול הקיים/, 'the open gate says what a confirmation releases');
    await fillReport(page, lesson, false);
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
    assert.ok(await retry.isDisabled(), 'unsaved coverage changes require filing before retry');
    await coverage.selectOption('true');
    assert.ok(await retry.isEnabled(), 'restoring the saved coverage permits retry');
    await Promise.all([
      page.waitForResponse(r => isFiling(r.request()) && r.ok()),
      retry.click(),
    ]);
    await page.getByText('המסירה לתלמיד/ה נכשלה').waitFor();
    await retry.waitFor({ state: 'visible' });
    assert.equal(await note.inputValue(), 'טיוטה שטרם נשמרה');
    assert.equal(await coverage.inputValue(), 'true');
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
      // page.goto above is a full load, so NEXT_REPORT serves this page from Next.
      page.getByRole('button', { name: process.env.NEXT_REPORT ? 'לנסות שוב' : 'ניסיון חוזר למסירה', exact: true }).click(),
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
    await verifyCoverage(viewport);
    await ownerGateClosed(name, viewport);
    await failedThenInterruptedDelivery(name, viewport);
  }
  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
  console.log(JSON.stringify({ syntheticOnly: true, viewports: VIEWPORTS.map(([name]) => name), ok: true }));
} finally {
  await browser.close();
}
