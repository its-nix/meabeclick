import { test, expect } from './fixtures.mjs';
import {DatabaseSync} from 'node:sqlite';
import {seedRetired,receipt as nativeReceipt} from '../learning-archive-fixture.mjs';
import {visualDeckFixture} from '../visual-deck-fixture.mjs';
import {exportGamesFile} from '../../src/lib/server/native-learning/games-file.ts';
import {familySession} from '../characterization/harness.mjs';
import {STUDENT_GAMES_PATH} from '../../src/lib/native-links.ts';
import {REMOVED_ROUTES} from '../../scripts/pr-qa/removed-routes.mjs';
import {BRAND_LOGO_SRC} from '../../src/lib/brand.ts';
import {bookableSlot} from '../booking-slot.mjs';

test.use({ studentAssistant: true });

const profilePath = qa => `/app/students/${qa.learner.code}`;
const studentPath = qa => `/app/student?s=${qa.learner.code}`;
const parentPath = qa => `/app/parent?s=${qa.learner.code}`;
async function homework(qa, task = 'פתרו שלושה תרגילים') {
  const response = await qa.request(`/api/students/${qa.learner.code}/activity`, {
    method: 'POST', json: { kind: 'homework', task, date: '2026-11-05' },
  });
  expect(response.status).toBe(200);
}

test('roles-smoke: anonymous guards and three authenticated dashboards', async ({ qa }, info) => {
  const anonymous = await qa.page('anonymous');
  await anonymous.goto('/app/dashboard');
  await expect(anonymous).toHaveURL(/\/login/);
  for (const [role, path, heading] of [
    ['tutor', '/app/dashboard', null], ['parent', parentPath(qa), 'תלמיד בדיקה qa'], ['student', studentPath(qa), 'היום שלי'],
  ]) {
    const page = await qa.page(role);
    const response = await page.goto(path);
    expect(response.status()).toBe(200);
    await expect(page.getByRole('heading', heading ? { name: heading, exact: true } : { level: 1 }).first()).toBeVisible();
    // The parent brand also names the portal ("מאה בקליק דף ההורים") on wide screens.
    const banner = page.getByRole('banner');
    const brand = banner.getByRole('link', { name: /^מאה בקליק/ });
    await expect(brand).toBeInViewport({ ratio: 1 });
    await expect(brand.locator('img')).toHaveAttribute('src', BRAND_LOGO_SRC);
    if (role === 'student') {
      const box = await banner.boundingBox();
      expect(box.y).toBe(0);
      expect(box.x).toBe(0);
      expect(box.width).toBe(await page.evaluate(() => document.documentElement.clientWidth));
      await expect(page.getByRole('main')).toContainText('תלמיד בדיקה qa');

      if (info.project.name === 'chromium-phone') {
        // viewport-fit=cover: the header must keep its controls below the notch.
        const topInset = 44;
        const cdp = await page.context().newCDPSession(page);
        try {
          await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: topInset } });
          for (const control of [brand, banner.getByRole('button', { name: 'יציאה', exact: true })]) {
            await expect.poll(async () => (await control.boundingBox()).y).toBeGreaterThanOrEqual(topInset);
          }
          expect((await banner.boundingBox()).y).toBe(0);
          await qa.evidence(page, 'student-top-safe-area');
        } finally {
          await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
          await cdp.detach();
        }
      }
    }
    await qa.evidence(page, role);
    await page.getByRole('button', { name: role === 'tutor' ? 'יציאה מהחשבון' : 'יציאה', exact: true }).click();
    // Staff return to the public site; families land on their sign-in page.
    await expect(page).toHaveURL(qa.browserUrl + (role === 'tutor' ? '/' : '/portal'));
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.goto(path);
    await expect(page).toHaveURL(role === 'tutor' ? /\/login/ : /\/portal/);
  }
});

test('public-booking: anonymous visits send no product analytics', async ({ qa }) => {
  const page = await qa.page('anonymous');
  const collectorRequests = [];
  page.on('request', request => {
    if (request.url().includes('/product-analytics/')) collectorRequests.push(request.url());
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  expect(collectorRequests).toEqual([]);
  const status = await page.evaluate(async () => {
    const response = await fetch('/product-analytics/api/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    return response.status;
  });
  expect(status).toBe(404);
});

test('public-booking: a new family is asked how it heard of us once, after booking', async ({ qa }) => {
  const page = await qa.page('anonymous');
  let offered = [];
  await page.route('**/api/availability?**', route => route.fulfill({ json: { calendarConnected: true, calendarFailures: 0, slots: offered } }));
  const openDetails = async start => {
    offered = [{ dateLabel: 'יום לבדיקה', timeLabel: '10:00', start, end: new Date(Date.parse(start) + 90 * 60_000).toISOString() }];
    await page.goto('/booking');
    await page.locator('.dur-card', { hasText: '90 דקות' }).click();
    await page.getByRole('button', { name: /^המשך עם/ }).click();
    await page.locator('.slot', { hasText: '10:00' }).click();
    return page.getByRole('dialog');
  };
  const submit = async dialog => {
    await dialog.locator('.sheet-foot .btn-primary').click();
    // The test server has no calendar, so the booking is saved as awaiting a check.
    await expect(page.locator('#confirmation-title')).toHaveText('קיבלנו את ההזמנה');
  };
  const question = page.getByLabel(/^איך שמעתם עלינו/);

  let dialog = await openDetails(bookableSlot({ day: 1, hour: 10, minutes: 90 }).start);
  await dialog.locator('.who-card', { hasText: 'הילד/ה שלי' }).click();
  await dialog.locator('#inp-name').fill('נועם בדיקה');
  await dialog.locator('#inp-level').selectOption('כיתה ג–ד');
  await dialog.locator('.who-card', { hasText: 'אונליין' }).click();
  await dialog.locator('.sheet-foot .btn-primary').click();
  // The sheet moves focus to the email field a frame after this step opens; text typed before that can be lost.
  await expect(dialog.locator('#inp-email')).toBeFocused();
  await dialog.locator('#inp-email').fill('first-time@example.com');
  await dialog.locator('#inp-phone').fill('+972 50-123-4567');
  await expect(question).toHaveCount(0);
  await submit(dialog);
  await question.selectOption('friend');
  await page.getByRole('button', { name: 'שליחה', exact: true }).click();
  await expect(page.getByText('תודה, רשמנו.', { exact: true })).toBeVisible();
  expect(qa.row('SELECT heard_from FROM bookings_v2 ORDER BY id DESC LIMIT 1').heard_from).toBe('friend');
  await qa.evidence(page, 'first-booking-source');

  // The first booking signed this browser in, so the family is now known.
  dialog = await openDetails(bookableSlot({ day: 2, hour: 10, minutes: 90 }).start);
  await dialog.locator('.who-card', { hasText: 'אונליין' }).click();
  await dialog.locator('.sheet-foot .btn-primary').click();
  await expect(dialog.locator('#contact-summary')).toBeVisible();
  await expect(question).toHaveCount(0);
});

test('public-booking: plan keyboard navigation and availability failure recovery', async ({ qa }) => {
  const page = await qa.page('anonymous');
  await page.goto('/booking');
  await expect(page.getByLabel('תדירות השיעורים')).toHaveCount(0);
  const options = page.getByRole('radio');
  await options.first().click();
  await page.keyboard.press('ArrowLeft');
  await expect(options.nth(1)).toBeFocused();
  let failed = false;
  await page.route('**/api/availability?**', route => {
    if (!failed) { failed = true; return route.fulfill({ status: 503, json: { error: 'synthetic outage' } }); }
    return route.continue();
  });
  await page.getByRole('button', { name: /^המשך עם/ }).click();
  await expect(page.getByRole('button', { name: 'לנסות שוב', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'לנסות שוב', exact: true }).click();
  await expect(page.locator('.slot').first()).toBeVisible();
  await page.locator('.slot').first().click();
  await expect(page.locator('#inp-name')).toBeVisible();
  const preview = await qa.request('/api/booking-preview', {
    method: 'POST', cookie: '', json: { weeks: 3, start: '2099-03-22T08:00:00Z', durationMin: 45 },
  });
  expect(preview.status).toBe(400);
  await qa.evidence(page, 'booking-details');
  for (const path of ['/privacy', '/terms']) {
    expect((await page.goto(path, { waitUntil: 'networkidle' })).status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('tutor-create: failed create preserves draft and retry persists one student', async ({ qa }) => {
  const page = await qa.page('tutor');
  await page.goto('/app/dashboard');
  await page.getByRole('button', { name: 'הוספת תלמיד/ה', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'הוספת תלמיד/ה' });
  await dialog.locator('#ns-name').fill('תלמיד רגרסיה');
  let failed = false;
  await page.route('**/api/students', route => {
    if (route.request().method() === 'POST' && !failed) {
      failed = true; return route.fulfill({ status: 503, json: { error: 'כשל בדיקה זמני' } });
    }
    return route.continue();
  });
  await dialog.getByRole('button', { name: 'הוספת תלמיד/ה', exact: true }).click();
  await expect(dialog.getByText('כשל בדיקה זמני')).toBeVisible();
  await expect(dialog.locator('#ns-name')).toHaveValue('תלמיד רגרסיה');
  await dialog.getByRole('button', { name: 'הוספת תלמיד/ה', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await expect(page.locator('.roster-table').getByRole('link', { name: 'תלמיד רגרסיה', exact: true })).toBeVisible();
  expect(qa.row('SELECT count(*) n FROM students_v2 WHERE name=?', 'תלמיד רגרסיה').n).toBe(1);
  await qa.evidence(page, 'student-created');
});

test('tutor-profile: failed save retains draft then retry survives reload', async ({ qa }) => {
  const page = await qa.page('tutor');
  // Submitting before hydration would fall back to a native GET form submit.
  await page.goto(profilePath(qa) + '?tab=profile', { waitUntil: 'networkidle' });
  const goals = page.getByRole('textbox', { name: 'מטרות', exact: true });
  await expect(goals).toBeVisible();
  let failed = false;
  await page.route(`**/api/students/${qa.learner.code}`, route => {
    if (route.request().method() === 'PATCH' && !failed) {
      failed = true; return route.fulfill({ status: 503, json: { error: 'כשל שמירה זמני' } });
    }
    return route.continue();
  });
  await goals.fill('שליטה בפרבולות');
  const save = page.getByRole('button', { name: 'שמירה', exact: true });
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: 'כשל שמירה זמני' })).toBeVisible();
  await expect(goals).toHaveValue('שליטה בפרבולות');
  expect(qa.row('SELECT goals FROM students_v2 WHERE code=?', qa.learner.code).goals).not.toBe('שליטה בפרבולות');
  const saved = page.waitForResponse(response => response.url().endsWith(`/api/students/${qa.learner.code}`) && response.request().method() === 'PATCH');
  await save.click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByRole('status').filter({ hasText: 'נשמר.' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'כשל שמירה זמני' })).toHaveCount(0);
  // Reading SQLite before the response can contend with the app's write.
  expect(qa.row('SELECT goals FROM students_v2 WHERE code=?', qa.learner.code).goals).toBe('שליטה בפרבולות');
  await page.reload();
  await expect(goals).toHaveValue('שליטה בפרבולות');
  await qa.evidence(page, 'profile-saved');
});

test('homework-publish: teacher assignment reaches student and parent after reload', async ({ qa }) => {
  const page = await qa.page('tutor');
  await page.goto(profilePath(qa) + '?tab=homework');
  const panel = page.getByRole('main').locator('section').filter({ has: page.getByRole('heading', { name: 'שיעורי בית', exact: true }) });
  await panel.getByText('הוספת שיעורי בית', { exact: true }).click();
  await panel.getByRole('textbox', { name: 'משימה', exact: true }).fill('תרגיל רגרסיה חדש');
  await panel.getByRole('button', { name: 'שמירה', exact: true }).click();
  await expect(panel.getByRole('listitem').getByText('תרגיל רגרסיה חדש', { exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'משימה', exact: true })).toHaveValue('');
  await page.reload();
  await expect(panel.getByRole('listitem').getByText('תרגיל רגרסיה חדש', { exact: true })).toBeVisible();
  for (const [role, path] of [['student', studentPath(qa) + '&v=hw'], ['parent', parentPath(qa) + '&v=progress']]) {
    const family = await qa.page(role);
    await family.goto(path);
    await expect(family.getByText('תרגיל רגרסיה חדש', { exact: true })).toBeVisible();
    await family.reload();
    await expect(family.getByText('תרגיל רגרסיה חדש', { exact: true })).toBeVisible();
    await qa.evidence(family, role + '-assignment');
  }
});

test('homework-submit: submission persists, reaches teacher and can be undone', async ({ qa }) => {
  await homework(qa);
  const page = await qa.page('student');
  await page.goto(studentPath(qa) + '&v=hw', { waitUntil: 'networkidle' });
  // One toggle per assignment: "סיימתי" submits, "ביטול הגשה" undoes.
  const task = page.getByRole('main').getByRole('button', { name: /— מטלה 1$/ });
  await expect(task).toHaveAttribute('aria-pressed', 'false');
  await expect(task).toHaveAccessibleName('סיימתי — מטלה 1');
  const refresh = process.env.MEABECLICK_TEST_RUNTIME === 'next'
    ? page.waitForResponse(response => new URL(response.url()).pathname === '/app/student' &&
      response.request().headers().rsc === '1')
    : null;
  await task.click();
  await expect(task).toHaveAttribute('aria-pressed', 'true');
  await expect(task).toHaveAccessibleName('ביטול הגשה — מטלה 1');
  // Reloading during the submission's refresh can surface a cancelled fetch in WebKit.
  if (refresh) await (await refresh).finished();
  await page.reload();
  await expect(task).toHaveAttribute('aria-pressed', 'true');
  const teacher = await qa.page('tutor');
  await teacher.goto(profilePath(qa) + '?tab=homework');
  await expect(teacher.getByRole('checkbox', { name: 'סימון הגשה: פתרו שלושה תרגילים', exact: true })).toBeChecked();
  await task.click();
  await expect(task).toHaveAttribute('aria-pressed', 'false');
  await teacher.reload();
  await expect(teacher.getByRole('checkbox', { name: 'סימון הגשה: פתרו שלושה תרגילים', exact: true })).not.toBeChecked();
  await qa.evidence(page, 'submission-undone');
});

test('parent-history: siblings, tab, reload and browser back preserve identity', async ({ qa }) => {
  const page = await qa.page('parent');
  await page.goto(parentPath(qa));
  await expect(page.getByRole('heading', { name: 'תלמיד בדיקה qa', exact: true })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'ניווט ראשי', exact: true });
  await nav.getByRole('link', { name: 'תשלומים', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'תשלומים', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'תשלומים', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'תשלומים', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'בחירת תלמיד/ה', exact: true }).selectOption(qa.sibling);
  await expect(page.getByRole('heading', { name: 'אחות בדיקה', exact: true })).toBeVisible();
  // Switching child keeps the payments tab.
  await expect(page.getByRole('heading', { name: 'תשלומים', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'תלמיד בדיקה qa', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'אחות בדיקה', exact: true })).toBeVisible();
  await qa.evidence(page, 'sibling-forward');
  await page.getByRole('combobox', { name: 'בחירת תלמיד/ה', exact: true }).selectOption({ label: 'כל התלמידים שלי' });
  await expect(page).toHaveURL(qa.browserUrl + '/app/parent');
  const main = page.getByRole('main');
  await expect(main.getByRole('article')).toHaveCount(2);
  await expect(main.getByRole('link', { name: 'פתיחת הדף של תלמיד בדיקה qa', exact: true })).toBeVisible();
  await expect(main.getByRole('link', { name: 'פתיחת הדף של אחות בדיקה', exact: true })).toBeVisible();
  await expect(page.getByText('תשלומי המשפחה', { exact: true })).toBeVisible();
});

test('permissions: student cannot read sibling, parent money or tutor data', async ({ qa }) => {
  for (const path of [
    `/api/portal/${qa.sibling}`, `/api/portal/${qa.outsider}`, `/api/portal/${qa.learner.code}?kind=parent`,
    '/api/students', `/api/payments?student=${qa.learner.code}`,
    `/api/booking-questionnaire/${qa.row('SELECT id FROM bookings_v2 WHERE student_id=?',qa.learner.studentId).id}`,
  ]) {
    const r = await qa.request(path, { cookie: qa.cookies.student });
    expect([401, 403], path).toContain(r.status);
  }
  const page = await qa.page('student');
  await page.goto('/app/parent');
  await expect(page).toHaveURL(/\/app\/student/);
  await expect(page.getByRole('heading', { name: 'היום שלי', exact: true })).toBeVisible();
  await page.goto(`/app/student?s=${qa.sibling}`);
  await expect(page.getByRole('heading', { name: 'אחות בדיקה', exact: true })).toHaveCount(0);
  // Session invalidation intentionally interrupts the next request, not a
  // CSS preload still belonging to the preceding navigation (WebKit).
  await page.waitForLoadState('networkidle');
  await page.context().clearCookies();
  await page.reload();
  await expect(page).toHaveURL(/\/portal/);
  await qa.evidence(page, 'expired-session');
});

test('permissions: migrated API boundaries refuse unsigned or unauthorized writes',async({qa})=>{
 const cases=[
  ['/api/ask','POST',{slug:qa.learner.code,question:'Synthetic question'},401],
  ['/api/booking-questionnaire/999999','GET',undefined,401],
  ['/api/booking-questionnaire/999999','POST',{action:'generate'},401],
  ['/api/calendar-failures/999999/resolve','POST',{},401],
  ['/api/enrollments/999999','PATCH',{teacherId:1},401],
  ['/api/remind-family','GET',undefined,401],['/api/remind','GET',undefined,401],
  ['/api/students/import-local','POST',{},401],['/api/teachers/1','PATCH',{},401],
 ];
 const before=qa.row('SELECT count(*) n FROM native_results').n;
 for(const [path,method,json,status]of cases){const r=await qa.request(path,{cookie:'',method,json});expect(r.status,path).toBe(status);}
 expect(qa.row('SELECT count(*) n FROM native_results').n).toBe(before);
 const page=await qa.page('student');await page.goto(studentPath(qa));await expect(page.getByRole('heading',{name:'היום שלי',exact:true})).toBeVisible();await qa.evidence(page,'migrated-boundaries-preserve-student');
});

test('workspace: incomplete tutor setup cannot consume or manufacture a Google connection',async({qa})=>{
 for(const [path,destination]of [['/api/tutor-setup/start?code=synthetic-invalid','/app/tutor-setup/synthetic-invalid'],['/app/tutor-setup/callback','/app/tutor-setup/done']]){
  const r=await qa.request(path,{cookie:''});expect(r.status,path).toBe(303);expect(r.headers.get('location')).toBe(destination);
 }
 const page=await qa.page('anonymous');await page.goto('/app/tutor-setup/callback');await expect(page).toHaveURL(/\/app\/tutor-setup\/done/);await qa.evidence(page,'invalid-tutor-setup');
});

test('workspace: verified retirement opens the native library and the legacy endpoints are gone',async({qa})=>{
 const homework=qa.row('SELECT count(*) n FROM homework').n;
 const db=new DatabaseSync(qa.dbPath);seedRetired(db);db.close();
 const page=await qa.page('tutor');await page.goto('/app/library');
 await expect(page.locator('[data-central-drive]')).toHaveCount(0);
 await expect(page.getByRole('link',{name:'ניהול החיבור',exact:true})).toHaveAttribute('href','/app/library/connection');
 await expect(page.getByRole('heading',{name:'מרחב ההוראה',exact:true})).toBeVisible();
 await expect(page.locator('#library-catalog')).toHaveCount(0);
 await expect(page.getByRole('link',{name:'פתיחת המרחב ב־Drive'})).toHaveAttribute('href',`https://drive.google.com/drive/folders/${nativeReceipt.workspaceId}`);
 const folders=[
  ['מצגות',nativeReceipt.presentationsId],['תרגול לבית',nativeReceipt.homeworkId],
  ['הערות למורה',nativeReceipt.notesId],
  ['תיקי התלמידים',nativeReceipt.studentsId],['תבניות',nativeReceipt.templatesId]
 ];
 const destinations=[
  ...folders.map(([name,id])=>[name,`https://drive.google.com/drive/folders/${id}`]),
  ['רישום והתקדמות',`https://docs.google.com/spreadsheets/d/${nativeReceipt.indexId}/edit`],
  ['מדריך למרחב',`https://docs.google.com/document/d/${nativeReceipt.guideId}/edit`]
 ];
 await expect(page.getByRole('link',{name:'משחקים ופעילויות',exact:true})).toHaveAttribute('href','/app/library/games');
 for(const [name,href] of destinations){
  const link=page.getByRole('link',{name,exact:true});
  await expect(link.locator('svg[aria-hidden="true"]').first()).toBeVisible();
  await expect(link).toHaveAttribute('rel',/noopener/);
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href',href);
  await expect(link).toHaveAttribute('target','_blank');
 }
 await expect(page.locator(`a[href*="${nativeReceipt.archiveIndexId}"], a[href*="${nativeReceipt.archiveFolderId}"]`)).toHaveCount(0);
 await expect(page.getByText('מצגות, תרגול ותיקי תלמידים — במקום אחד ב־Google Drive.',{exact:true})).toHaveCount(0);
 for(const path of ['/api/library/prepare','/api/library/import'])expect((await qa.request(path,{method:'POST',json:{template:'math-8',skill:'synthetic'}})).status).toBe(404);
 expect((await qa.request('/api/central-drive-sync',{method:'POST'})).status).toBe(401);
 expect((await qa.request('/api/library/due')).status).toBe(404);expect(qa.row('SELECT count(*) n FROM homework').n).toBe(homework);
 await qa.evidence(page,'native-workspace');
});

test('invitations: WhatsApp link previews safely and redeems only once', async ({ qa }) => {
  const parent = await qa.page('parent');
  await parent.goto(parentPath(qa));
  await parent.getByRole('button', { name: 'הזמנה בוואטסאפ', exact: true }).click();
  const share = parent.getByRole('link', { name: 'שליחה בוואטסאפ', exact: true });
  await expect(share).toBeVisible();
  const text = new URL(await share.getAttribute('href')).searchParams.get('text');
  const invitation = text.match(/http[^\s]+\/enter#[^\s]+/)[0];
  await parent.goto(invitation);
  await expect(parent.getByRole('link', { name: 'צפייה בדף שהתלמיד/ה רואה', exact: true })).toBeVisible();
  const child = await qa.page('anonymous');
  await child.goto(invitation);
  await child.getByRole('button', { name: 'כניסה במכשיר הזה בלי Google', exact: true }).click();
  await expect(child).toHaveURL(/\/app\/student/);
  await expect(child.getByRole('heading', { name: 'היום שלי', exact: true })).toBeVisible();
  const replay = await qa.page('anonymous');
  await replay.goto(invitation);
  // Next.js adds an empty route-announcer alert; assert the page's own alert.
  await expect(replay.getByRole('alert').filter({ hasText: 'לא תקף' })).toBeVisible();
  await qa.evidence(replay, 'replayed-invitation');
});

test('payments: teacher marks debt paid and parent balance follows persisted data', async ({ qa }) => {
  const created = await qa.request('/api/payments', { method: 'POST', json: {
    studentCode: qa.learner.code, date: '2026-01-02', amountAgorot: 12000, kind: 'single', paid: false,
  } });
  expect(created.status).toBe(200);
  const { id } = await created.json();
  const balance = async () => (await (await qa.request(`/api/portal/${qa.learner.code}?kind=parent`, { cookie: qa.cookies.parent })).json()).balance.dueAgorot;
  expect(await balance()).toBe(12000);
  // A balance figure is the <dd> paired with its visible <dt> label.
  const figure = (page, label) => page.getByRole('main').locator('dt', { hasText: label }).locator('xpath=following-sibling::dd[1]');
  const parent = await qa.page('parent');
  await parent.goto(parentPath(qa) + '&v=payments');
  await expect(figure(parent, 'לתשלום עכשיו')).toHaveText('₪120');
  await expect(figure(parent, 'שולם עד כה')).toHaveText('₪0');
  const tutor = await qa.page('tutor');
  await tutor.goto(profilePath(qa) + '?tab=payments', { waitUntil: 'networkidle' });
  const row = tutor.getByRole('main').getByRole('listitem').filter({ hasText: '2026-01-02' });
  await row.getByRole('button', { name: 'סימון כשולם', exact: true }).click();
  await expect.poll(balance).toBe(0);
  // The balance is committed before the tutor's ledger refresh finishes.
  // Wait for the updated control to be usable before navigating away.
  await expect(row.getByRole('button', { name: 'סימון כלא שולם', exact: true })).toBeEnabled();
  await tutor.reload();
  await expect(row.getByRole('button', { name: 'סימון כלא שולם', exact: true })).toBeVisible();
  await expect(figure(tutor, 'לתשלום עכשיו')).toHaveText('₪0');
  await parent.reload();
  await expect(parent.getByRole('heading', { name: 'תשלומים', exact: true })).toBeVisible();
  await expect(figure(parent, 'לתשלום עכשיו')).toHaveText('₪0');
  await expect(figure(parent, 'שולם עד כה')).toHaveText('₪120');
  await qa.evidence(parent, 'parent-paid');
  const charge = parent.getByRole('list', { name: 'חיובים', exact: true }).getByRole('listitem').filter({ hasText: '₪120' });
  await charge.getByRole('link', { name: 'אישור תשלום', exact: true }).click();
  await expect(parent).toHaveURL(qa.browserUrl + '/app/receipt/' + id);
  await expect(parent.getByText(/^מספר אישור/)).toContainText('MB-' + String(id).padStart(6, '0'));
  await expect(parent.getByRole('heading', { name: 'אישור תשלום' })).toBeVisible();
  const webhook = await qa.request('/api/payments/webhook', { cookie: '', method: 'POST', json: {} });
  expect(webhook.status).toBe(404);
});

test('payments: a self-learner has one home with progress, payments and booking', async ({ qa }) => {
  const slot = bookableSlot({ hour: 10, minutes: 90 });
  const booked = await (await fetch(`${qa.baseUrl}/api/book`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'רון אברהם', subject: 'מתמטיקה', level: 'כיתה ט', phone: '0501234567', email: 'ron-self@example.com',
      durationMin: 90, ...slot, isSelf: true }),
  })).json();
  qa.cookies.self = await familySession(booked.portal.link.replace(qa.browserUrl, qa.baseUrl));
  const home = `/app/student?s=${booked.portal.code}`;
  const page = await qa.page('self');
  const launcher = page.getByRole('navigation', { name: 'ניווט ראשי' }).getByRole('button', { name: 'עזרה', exact: true });
  const phone = page.viewportSize().width <= 600;
  if (phone) await page.setViewportSize({ width: 390, height: 700 });
  // No parent dashboard: the old address lands here, keeping the section asked for.
  await page.goto(`/app/parent?s=${booked.portal.code}&v=payments`);
  await expect(page).toHaveURL(new RegExp(`${home.replace('?', '\\?')}&v=payments$`));
  await expect(page.getByRole('heading', { level: 1, name: 'התשלומים שלי', exact: true })).toBeVisible();
  await expect(launcher).toBeInViewport({ ratio: 1 });
  const charges = page.getByRole('list', { name: 'חיובים', exact: true }).getByRole('listitem');
  const charge = charges.filter({ hasText: slot.start.slice(0, 4) }).first();
  await expect(charge).toContainText('₪215');
  await page.getByRole('button', { name: 'שילמתי' }).filter({ visible: true }).first().click();
  await expect(page.getByText('ממתין לאישור').filter({ visible: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('ממתין לאישור').filter({ visible: true }).first()).toBeVisible();
  await qa.evidence(page, 'self-payments');
  if (phone) {
    const overflow = () => page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
    await expect(page.getByRole('banner').getByRole('link', { name: /^מאה בקליק/ })).toBeInViewport({ ratio: 1 });
    // The assistant is a tab in the bottom bar, so the last charge scrolls clear of it.
    const clearOfBar = async row => {
      await page.evaluate(() => window.scrollTo({ top: document.scrollingElement.scrollHeight, behavior: 'instant' }));
      const box = await row.boundingBox();
      expect(box.y + box.height).toBeLessThan((await launcher.boundingBox()).y);
    };
    await clearOfBar(charge);
    expect(await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth)).toBe(0);

    const db = new DatabaseSync(qa.dbPath);
    try {
      const addCharge = db.prepare(`INSERT INTO payments (account_id, student_id, date, kind, amount_agorot, status)
        SELECT account_id, id, ?, 'single', 12000, 'paid' FROM students_v2 WHERE code = ?`);
      for (let day = 1; day <= 12; day++) {
        addCharge.run(`2026-01-${String(day).padStart(2, '0')}`, booked.portal.code);
      }
    } finally { db.close(); }
    await page.reload();
    const rows = charges;
    await expect(rows).toHaveCount(13);
    await expect.poll(overflow).toBeGreaterThan(0);
    await clearOfBar(rows.last());
  }

  const nav = page.getByRole('navigation', { name: 'ניווט ראשי' });
  await nav.getByRole('link', { name: 'התקדמות', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'ההתקדמות שלי', exact: true })).toBeVisible();
  await expect(launcher).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('heading', { name: 'יומן שיעורים', exact: true })).toHaveCount(0);
  await qa.evidence(page, 'self-progress');

  await nav.getByRole('link', { name: 'בית', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'היום שלי', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'משחקים', exact: true })).toHaveAttribute('href', STUDENT_GAMES_PATH);
  await expect(page.getByRole('link', { name: 'קביעת שיעור', exact: true })).toHaveAttribute('href', '/booking');
  await expect(page.getByRole('link', { name: /^התשלומים שלי/ })).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(/ילד|הורה/);
  await qa.evidence(page, 'self-home');
  const homeLocation = page.url();
  await launcher.click();
  const chat = page.getByRole('dialog', { name: 'עזרה בלמידה' });
  await expect(chat).toBeVisible();
  await chat.getByRole('button', { name: 'סגירת העוזר ללמידה' }).click();
  await expect(chat).toBeHidden();
  await expect(page).toHaveURL(homeLocation);
  await expect(page.getByRole('heading', { name: 'היום שלי', exact: true })).toBeVisible();

  const destinations = ['בית', 'שיעורי בית', 'משחקים', 'התקדמות'];
  await expect(nav.getByRole('link')).toHaveText(destinations);
  await expect(nav.getByRole('button')).toHaveText('עזרה');
  await nav.getByRole('link', { name: 'משחקים', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'המשחקים שלי', exact: true })).toBeVisible();
  await expect(nav.getByRole('link')).toHaveText(destinations);
  await expect(nav.getByRole('link', { name: 'משחקים', exact: true })).toHaveAttribute('aria-current', 'page');
  // Payments live in the header for an adult student, so the bar keeps room for the assistant.
  await page.getByRole('banner').getByRole('link', { name: 'תשלומים', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'התשלומים שלי', exact: true })).toBeVisible();
});

test.describe('assistant deferred', () => {
  test.use({ studentAssistant: false });
  test('payments: an adult student keeps payments in the bar while the assistant is off', async ({ qa }) => {
    const booked = await (await fetch(`${qa.baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'רון אברהם', subject: 'מתמטיקה', level: 'כיתה ט', phone: '0501234567', email: 'ron-off@example.com',
        durationMin: 90, ...bookableSlot({ hour: 10, minutes: 90 }), isSelf: true }),
    })).json();
    qa.cookies.self = await familySession(booked.portal.link.replace(qa.browserUrl, qa.baseUrl));
    const page = await qa.page('self');
    await page.goto(`/app/student?s=${booked.portal.code}`);
    const nav = page.getByRole('navigation', { name: 'ניווט ראשי' });
    await expect(nav.getByRole('link')).toHaveText(['בית', 'שיעורי בית', 'משחקים', 'התקדמות', 'תשלומים']);
    await expect(nav.getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('link', { name: 'תשלומים', exact: true })).toHaveCount(0);
  });
});

test('workspace: before the cutover the teaching page explains setup and tutor sections remain reachable', async ({ qa }) => {
  const page = await qa.page('tutor');
  await page.goto('/app/library');
  await expect(page.getByRole('heading', { name: 'מרחב ההוראה', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('עדיין לא הוקם');
  await expect(page.getByRole('link', { name: 'חיבור ל־Google', exact: true })).toHaveAttribute('href', '/app/library/connection');
  await qa.evidence(page, 'library-setup');
  for (const path of ['/app/marketing', '/app/metrics']) {
    expect((await page.goto(path, { waitUntil: 'networkidle' })).status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  }
});

test('workspace: personal Google connection stays tutor-only and explains missing setup',async({qa})=>{
 const tutor=await qa.page('tutor');
 await tutor.goto('/app/library');
 await tutor.getByRole('link',{name:'חיבור ל־Google',exact:true}).click();
 await expect(tutor.getByRole('heading',{name:'מרחב ההוראה ב־Google',exact:true})).toBeVisible();
 await expect(tutor.getByRole('heading',{name:'החיבור עדיין לא הוגדר',exact:true})).toBeVisible();
 await expect(tutor.getByRole('button',{name:'חיבור עם Google',exact:true})).toHaveCount(0);
 await qa.evidence(tutor,'personal-google-setup');
 for(const role of ['student','anonymous']){
  const page=await qa.page(role);await page.goto('/app/library/connection');
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByRole('heading',{name:'מרחב ההוראה ב־Google',exact:true})).toHaveCount(0);
 }
});

test.describe('personal learning Google forms',()=>{
 test.use({learningConnection:true});
 test('workspace: personal Google connects and verifies with native browser forms',async({qa})=>{
  const page=await qa.page('tutor');
  let selections=0;
  const started=[];
  page.on('response',response=>{
   const url=new URL(response.url());
   if(url.pathname==='/api/frontend/library/connection'&&url.searchParams.get('action')==='connect'&&response.request().method()==='POST')started.push(response.status());
  });
  // The page asks the server for Google's address, then navigates there.
  // Replace only Google's external page with its return to the real callback.
  await page.context().route(/^https:\/\/accounts\.google\.com\//,async route=>{
   const provider=new URL(route.request().url());
   expect(provider.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
   expect(provider.searchParams.has('file_ids')).toBe(false);
   expect(provider.searchParams.get('allow_multiple')).toBe('false');
   const query=new URLSearchParams({state:provider.searchParams.get('state'),picked_file_ids:selections++===0?'project12345':'learning12345',code:'learning.synthetic-code'});
   const callback=(qa.browserUrl+'/auth/google/callback?'+query).replaceAll('&','&amp;');
   await route.fulfill({status:200,contentType:'text/html',body:`<!doctype html><meta http-equiv="refresh" content="0;url=${callback}">`});
  });
  await page.goto('/app/library/connection');
  await page.getByRole('button',{name:'חיבור עם Google',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'הוראה'})).toBeVisible();
  await expect(page.getByRole('button',{name:'חיבור עם Google',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'חיבור עם Google',exact:true}).click();
  await expect(page.getByRole('heading',{name:'מרחב ההוראה עבר בדיקה',exact:true})).toBeVisible();
  // A successful check reloads the same page; wait for that reload before reading it.
  const rechecked=page.waitForEvent('load');
  await page.getByRole('button',{name:'בדיקת החיבור עכשיו',exact:true}).click();
  await rechecked;
  await expect(page.getByRole('heading',{name:'מרחב ההוראה עבר בדיקה',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'בדיקת החיבור עכשיו',exact:true})).toBeEnabled();
  await expect(page).toHaveURL(qa.browserUrl+'/app/library/connection');
  await qa.evidence(page,'personal-google-verified');
  expect(started).toEqual([200,200]);
  expect(selections).toBe(2);
  await page.getByRole('navigation',{name:'ניווט ראשי'}).getByRole('link',{name:'לוח בקרה',exact:true}).click();
  const card=page.getByRole('region',{name:'סנכרון Drive',exact:true});
  await expect(card.getByRole('status')).toHaveText('מעודכן',{timeout:20000});
  await expect(card.locator('a[target="_blank"]')).toHaveCount(0);
  await card.getByRole('button',{name:'השהיית הסנכרון',exact:true}).click();
  await expect(card.getByRole('status')).toHaveText('מושהה');
  const second=await qa.page('tutor');await second.goto('/app/dashboard');
  await expect(second.getByRole('region',{name:'סנכרון Drive',exact:true}).getByRole('status')).toHaveText('מושהה');
  await card.getByRole('button',{name:'המשך סנכרון אוטומטי',exact:true}).click();
  await expect(card.getByRole('button',{name:'סנכרון עכשיו',exact:true})).toBeEnabled({timeout:20000});
  await qa.evidence(page,'central-drive-dashboard');
 });
});

test('permissions: retired lesson, game and join routes no longer exist', async ({ qa }) => {
  for (const [route, path] of Object.entries(REMOVED_ROUTES)) {
    const r = await qa.request(path);
    expect(r.status, `${route} via ${path}`).toBe(404);
  }
});

test('learning: public sample game grades on the server and stores nothing', async ({ qa }) => {
  const before = qa.row('SELECT count(*) n FROM native_results').n;
  const page = await qa.page('anonymous');
  await page.setViewportSize({ width: 390, height: 700 });
  const response = await page.goto('/sample-game');
  expect(response.status()).toBe(200);
  const fits = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight);
  expect(await fits(), 'a question fits one phone screen').toBe(true);
  const round = page.locator('[data-task]').first();
  await expect(round.locator('[data-prev-round]')).toHaveAttribute('aria-label', 'לשאלה הקודמת');
  await expect(round.locator('[data-next-round]')).toHaveAttribute('aria-label', 'לשאלה הבאה');
  await expect(round.locator('[data-task-action="hint"]')).toHaveAttribute('aria-label', 'רמז');
  await round.locator('[data-choice]').nth(1).click();
  const attempt = page.waitForResponse(r => r.url().endsWith('/api/sample-game') && r.request().method() === 'POST');
  await round.locator('[data-task-action="attempt"]').click();
  expect((await attempt).status()).toBe(200);
  await expect(round.locator('[data-task-feedback]').filter({ hasText: /\S/ })).toBeVisible();
  expect(await fits(), 'feedback still fits one phone screen').toBe(true);
  await qa.evidence(page, 'sample-game');
  const noSession = await qa.request('/api/sample-game', { cookie: '', method: 'POST', json: {} });
  expect(noSession.status).toBe(409);
  expect(qa.row('SELECT count(*) n FROM native_results').n).toBe(before);
});

test('learning: student plays an approved game while parent and anonymous visitors are turned away', async ({ qa }) => {
  const booking = qa.row('SELECT b.id id, b.student_id studentId FROM bookings_v2 b JOIN students_v2 s ON s.id=b.student_id WHERE s.code=?', qa.learner.code);
  const file = exportGamesFile(visualDeckFixture(), `booking-${booking.id}`);
  const db = new DatabaseSync(qa.dbPath);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    for (const g of file.games) db.prepare(`INSERT INTO native_games (material_id,release_id,student_id,booking_id,game_id,kind,content_json,source_file_id,source_revision,content_sha256,approved_at)
      VALUES ('m1','rel',?,?,?,?,?,'f','1',?,'2028-01-01T00:00:00Z')`).run(booking.studentId, booking.id, g.id, g.kind, JSON.stringify(g), 'a'.repeat(64));
  } finally { db.close(); }
  const game = file.games[0];
  for (const role of ['anonymous', 'parent']) {
    // Next.js page guards answer 307 where SvelteKit answered 302; either
    // way the visitor is sent away from the games, never shown them.
    for (const path of ['/app/student/games', `/app/student/games/${booking.id}/${game.id}`]) {
      const turnedAway = await qa.request(path, { cookie: qa.cookies[role] });
      expect([302, 303, 307], `${role} ${path}`).toContain(turnedAway.status);
      expect(turnedAway.headers.get('location'), `${role} ${path}`).toMatch(/^(?:https?:\/\/[^/]+)?\/(?:portal|login|app\/parent)(?:[?/]|$)/);
    }
    expect((await qa.request(`/api/student-games/${booking.id}`, { cookie: qa.cookies[role], method: 'POST', json: {} })).status, role).toBe(401);
  }
  const page = await qa.page('student');
  await page.goto(studentPath(qa));
  const nav = page.getByRole('navigation', { name: 'ניווט ראשי' });
  const games = nav.getByRole('link', { name: 'משחקים', exact: true });
  const destinations = ['בית', 'שיעורי בית', 'משחקים'];
  await expect(nav.getByRole('link')).toHaveText(destinations);
  await games.click();
  await expect(page.getByRole('heading', { name: 'המשחקים שלי', exact: true })).toBeVisible();
  await expect(nav.getByRole('link')).toHaveText(destinations);
  await expect(games).toHaveAttribute('aria-current', 'page');
  await qa.evidence(page, 'student-games-list');
  await nav.getByRole('link', { name: 'שיעורי בית', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'שיעורי הבית שלי', exact: true })).toBeVisible();
  await expect(nav.getByRole('link')).toHaveText(destinations);
  await page.setViewportSize({ width: 360, height: 640 });
  const response = await page.goto(`/app/student/games/${booking.id}/${game.id}`);
  expect(response.status()).toBe(200);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'student game fits one phone screen').toBe(true);
  expect(await page.content()).not.toContain('"answer"');
  await qa.evidence(page, 'student-game-player');
  expect((await qa.request(`/app/student/games/${booking.id}/nope`, { cookie: qa.cookies.student })).status).toBe(404);
});
