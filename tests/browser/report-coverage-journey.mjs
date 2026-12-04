import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { nativeLesson } from '../characterization/report-native-fixture.mjs';
import { visualDeckFixture } from '../visual-deck-fixture.mjs';
import { fileReport, isFiling, openReport, openTutor, submitButton } from './report-browser-session.mjs';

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
    const response = await fileReport(page, page.getByRole('button', { name: 'תיקון הדיווח' }));
    assert.ok(response.ok, response.body);
    assert.deepEqual(response.request.coveredSkillIds, [independent.id]);
    assert.equal(response.request.coverage.topics[0].covered, false);
    const filed = JSON.parse(response.body);
    const skills = filed.tree.flatMap(t => t.branches.flatMap(b => b.skills));
    assert.equal(skills.find(s => s.id === skill.id).coveredAt, null);
    assert.equal(skills.find(s => s.id === nextSkill.id).coveredAt, null);
    assert.ok(skills.find(s => s.id === independent.id).coveredAt);
    assert.equal(response.request.coverage.selection, correctionMode);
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
    const response = await fileReport(page, page.getByRole('button', { name: 'תיקון הדיווח' }));
    assert.ok(response.ok, response.body);
    const body = response.request;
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
    const response = await fileReport(page, submitButton(page));
    assert.ok(response.ok, response.body);
    if (roundTrip) assert.equal(response.request.coverage.topics[0].covered, false);
    assert.deepEqual(response.request.coveredSkillIds, []);
    assert.equal(lesson.db.prepare("SELECT COUNT(*) AS n FROM plan_events WHERE type='covered'").get().n, 0);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

async function verifyPracticeApproval(viewport) {
  const lesson = await nativeLesson();
  const { context, page } = await openTutor(lesson, viewport);
  try {
    await openReport(page, lesson);
    for (const topic of await page.locator('.coverage-topic select').all()) await topic.selectOption('false');
    await page.getByRole('checkbox', { name: 'תרגול אבחוני: נושא מחוץ לתכנית' }).check();
    const games = page.locator('fieldset.delivery .material-option input').last();
    await games.check();
    await page.getByLabel('לימדתי מהגרסה הזו של המצגת').check();
    const filed = await fileReport(page, submitButton(page));
    assert.ok(filed.ok, filed.body);
    assert.deepEqual(filed.request.delivery.diagnosticObjectiveIds, ['extra']);
    await page.waitForURL(/\/app\/plan\//);

    const { release_id: releaseId } = lesson.db.prepare('SELECT release_id FROM lesson_deliveries WHERE booking_id=?').get(lesson.bookingId);
    const bundle = visualDeckFixture();
    const version = createHash('sha256').update(JSON.stringify(bundle)).digest('hex');
    const token = 'fixture-private-practice-approval';
    const homework = { id: lesson.receipt.homework.id, url: `https://docs.google.com/document/d/${lesson.receipt.homework.id}/edit` };
    // The production backend handles the request. The fixture represents a private candidate from an obsolete policy.
    lesson.db.prepare("INSERT INTO native_practice_candidates(release_id,booking_id,state,candidate) VALUES (?,?,'review',?)")
      .run(releaseId, lesson.bookingId, JSON.stringify({
        token, version, bundle, homeworkApproval: { docId: homework.id, token: lesson.homeworkToken },
        receipt: { homework, slides: { url: 'https://docs.google.com/presentation/d/fixture-review/edit' } },
        coverage: { taughtObjectives: [], diagnosticObjectives: [{ id: 'extra' }] },
      }));
    await openReport(page, lesson);
    const approve = page.getByRole('button', { name: 'אישור ומסירת התרגול החלופי' });
    await approve.waitFor();
    assert.match(await page.getByRole('link', { name: 'בדיקת המשחקים' }).getAttribute('href'), new RegExp(`~${releaseId}~${version}\\?`));
    await games.uncheck();
    assert.ok(await approve.isDisabled(), 'editing the selection disables approval for the previous intent');
    await games.check();
    const approved = await fileReport(page, approve);
    assert.ok(approved.ok, approved.body);
    assert.deepEqual(approved.request.approvePractice, {
      releaseId, token, homeworkToken: lesson.homeworkToken, revision: JSON.parse(filed.body).delivery.revision,
    });
    assert.equal(JSON.parse(approved.body).reviewRequired, true);
    assert.equal(lesson.db.prepare('SELECT count(*) AS n FROM native_games').get().n, 0);
  } finally {
    await context.close();
    await lesson.cleanup();
  }
}

export async function verifyCoverage(viewport) {
  await rejectRemappedObjective(viewport);
  await correctSavedDeck(viewport, 'saved');
  await correctSavedDeck(viewport, 'current');
  await correctSavedDeck(viewport, 'saved', true);
  await correctDeletedSkill(viewport);
  await manualCoverage(viewport);
  await manualCoverage(viewport, true);
  await verifyPracticeApproval(viewport);
}
