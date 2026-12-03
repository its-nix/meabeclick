import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { nativeLesson } from '../characterization/report-native-fixture.mjs';
import { browser, pageErrors, isFiling, openReport, openTutor, submitButton } from './report-browser-session.mjs';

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

export async function verifyCoverage(viewport) {
  await rejectRemappedObjective(viewport);
  await correctSavedDeck(viewport, 'saved');
  await correctSavedDeck(viewport, 'current');
  await correctSavedDeck(viewport, 'saved', true);
  await correctDeletedSkill(viewport);
  await manualCoverage(viewport);
  await manualCoverage(viewport, true);
}

// This module is also the command-line journey. Close its shared browser even
// when an assertion fails, so an invoked verification cannot idle indefinitely.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  for(const viewport of [{width:1280,height:800},{width:390,height:844}])await verifyCoverage(viewport);
  assert.deepEqual(pageErrors,[],'no uncaught page errors');
  console.log(JSON.stringify({syntheticOnly:true,viewports:['desktop','phone'],coverageVerified:true}));
 }finally{await browser.close();}
}
