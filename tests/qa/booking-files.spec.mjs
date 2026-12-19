// A family attaches files while booking. The tutors' Drive is the fake Google
// of the other central Drive journeys: it records every call, so the journey
// can show where a file went and that no one was ever given access to it.
import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';
import { BOOKING_FILE_MESSAGES, BOOKING_FILES } from '../../frontend/lib/shared/booking-files.ts';

const pdf = (label = '') => Buffer.from(`%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF ${label}`);

// The workspace journey's connection, with only the selection Google would return for the right folder.
async function connectDrive(qa) {
  const page = await qa.page('tutor');
  await page.context().route(/^https:\/\/accounts\.google\.com\//, async route => {
    const provider = new URL(route.request().url());
    const query = new URLSearchParams({ state: provider.searchParams.get('state'), picked_file_ids: 'learning12345', code: 'learning.synthetic-code' });
    const callback = (qa.browserUrl + '/auth/google/callback?' + query).replaceAll('&', '&amp;');
    await route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><meta http-equiv="refresh" content="0;url=${callback}">` });
  });
  await page.goto('/app/library/connection');
  await page.getByRole('button', { name: 'חיבור עם Google', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'מרחב ההוראה עבר בדיקה', exact: true })).toBeVisible();
  // The first sync makes the Drive folders; wait for it so the journey runs on a settled Drive.
  await expect.poll(async () => (await (await fetch(qa.baseUrl + '/api/central-drive', { headers: { Cookie: qa.cookies.tutor } })).json()).phase, { timeout: 40_000 }).toBe('complete');
}

const driveAction = (qa, action) => fetch(qa.baseUrl + '/api/central-drive', {
  method: 'POST', headers: { Cookie: qa.cookies.tutor, Origin: qa.browserUrl, 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
});

// Drives /booking as a new family to the second pane, where the intake form lives.
async function openIntake(page, { name, email }) {
  await page.goto('/booking');
  await page.getByRole('button', { name: /^המשך עם/ }).click();
  const slots = page.locator('.slot').filter({ visible: true });
  await expect(slots.first()).toBeVisible();
  await slots.first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'הילד/ה שלי', exact: true }).click();
  await dialog.getByLabel('שם התלמיד/ה').fill(name);
  await dialog.getByLabel('כיתה או רמה').selectOption('כיתה ט');
  await dialog.getByRole('button', { name: /^אונליין/ }).click();
  await dialog.getByRole('button', { name: 'המשך', exact: true }).click();
  // The sheet moves focus to the email field a frame after this step opens; text typed before that can be lost.
  await expect(dialog.getByLabel('מייל')).toBeFocused();
  await dialog.getByLabel('מייל').fill(email);
  await dialog.getByLabel('טלפון').fill('0501234567');
  return { dialog, confirm: dialog.getByRole('button', { name: /^קביעת השיעור|^מעלים את הקבצים/ }), picker: dialog.locator('input[type=file]'), attached: dialog.getByRole('list', { name: 'הקבצים שצורפו' }) };
}

const calls = qa => qa.googleRequests().filter(r => new URL(r.url).hostname === 'www.googleapis.com');

test.describe('files attached to a booking', () => {
  test.use({ learningConnection: true });

  test('public-booking: a family attaches a file, books, and it lands in the student folder with its link for the tutors', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    const { dialog, picker, attached, confirm } = await openIntake(page, { name: 'תלמיד קבצים', email: 'files-family@example.test' });

    const control = dialog.getByRole('group', { name: /קבצים לשיעור/ });
    await expect(control).toBeVisible();
    await expect(control.getByText('אל תשלחו מסמכים אישיים של אחרים')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await picker.setInputFiles({ name: 'דף עבודה.pdf', mimeType: 'application/pdf', buffer: pdf('worksheet') });
    await expect(attached.getByText('דף עבודה.pdf')).toBeVisible();
    await expect(attached.getByText(/צורף/)).toBeVisible();
    await expect(attached.getByRole('button', { name: 'הסרת הקובץ דף עבודה.pdf' })).toBeVisible();
    await qa.evidence(page, 'file-attached');

    await confirm.click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    await expect(page.getByText('לא צורפו')).toHaveCount(0);

    const claim = () => qa.row(`SELECT f.file_id, f.state, f.name FROM booking_files f JOIN students_v2 s ON s.id = f.student_id WHERE s.name = 'תלמיד קבצים'`);
    await expect.poll(() => claim()?.state, { message: 'the file moves into the student folder' }).toBe('moved');
    const { file_id: fileId, name } = claim();
    expect(name).toBe('דף עבודה.pdf');

    // The tutors find the file where they already read about a student: on the student's page, not in a database row.
    const { code } = qa.row(`SELECT code FROM students_v2 WHERE name = 'תלמיד קבצים'`);
    const tutor = await qa.page('tutor');
    await tutor.goto(`/app/students/${code}`);
    const filed = tutor.getByRole('region', { name: 'קבצים מהמשפחה' });
    await expect(filed).toBeVisible();
    const link = filed.getByRole('link', { name: 'דף עבודה.pdf' });
    await expect(link).toHaveAttribute('href', `https://drive.google.com/file/d/${fileId}/view`);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(filed.getByText(/KB$/)).toBeVisible();
    await qa.evidence(tutor, 'tutor-sees-attached-file');

    const drive = calls(qa);
    const upload = drive.find(r => r.method === 'POST' && r.url.includes('/upload/drive/v3/files') && r.body.includes('"name":"דף עבודה.pdf"'));
    expect(upload, 'the file was uploaded once').toBeTruthy();
    expect(upload.body).toContain('%PDF-1.7');
    const folderNames = drive.filter(r => r.method === 'POST' && /\/drive\/v3\/files\?/.test(r.url) && r.body?.includes('"mimeType":"application/vnd.google-apps.folder"')).map(r => JSON.parse(r.body).name);
    expect(folderNames).toEqual(expect.arrayContaining([BOOKING_FILES.holdingFolderName, 'תלמיד קבצים', '02 תיקי תלמידים']));
    const move = drive.find(r => r.method === 'PATCH' && r.url.includes(`/drive/v3/files/${fileId}`));
    expect(move.url).toMatch(/addParents=.+&removeParents=|removeParents=.+&addParents=/);
    expect(drive.filter(r => r.url.includes('/permissions')), 'no one is given access to the file').toEqual([]);
    expect(drive.filter(r => /alt=media|\/export/.test(r.url)), 'the file is never read back').toEqual([]);
    await qa.evidence(page, 'booked-with-file');

    // Drive loses the file (the sync records this when a move finds it gone): tutors still see it, by name and booking, marked, with no link.
    const db = new DatabaseSync(qa.dbPath);
    try { db.exec('PRAGMA busy_timeout=5000'); db.prepare(`UPDATE booking_files SET state = 'missing' WHERE file_id = ?`).run(fileId); } finally { db.close(); }
    await tutor.reload();
    await expect(filed.getByText('דף עבודה.pdf')).toBeVisible();
    await expect(filed.getByText(/מההזמנה לשיעור ב־/)).toBeVisible();
    await expect(filed.getByText('הקובץ לא נמצא ב־Drive')).toBeVisible();
    await expect(filed.getByRole('link')).toHaveCount(0);
    await qa.evidence(tutor, 'tutor-sees-missing-file');
  });

  test('public-booking: a file stays attached when the sheet is closed and the hour is picked again, and is not uploaded twice', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    const { dialog, picker, attached } = await openIntake(page, { name: 'תלמיד חוזר', email: 'files-reopen@example.test' });
    await picker.setInputFiles({ name: 'שמור.pdf', mimeType: 'application/pdf', buffer: pdf('keep') });
    await expect(attached.getByText(/צורף/)).toBeVisible();
    const uploads = () => calls(qa).filter(r => r.method === 'POST' && r.url.includes('/upload/drive/v3/files') && r.body.includes('"name":"שמור.pdf"')).length;
    expect(uploads()).toBe(1);

    // A taken hour closes the sheet the same way: the family then picks another hour and comes back to this step.
    await dialog.getByRole('button', { name: 'סגירה', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('.slot').filter({ visible: true }).first().click();
    const again = page.getByRole('dialog');
    await again.getByRole('button', { name: 'המשך', exact: true }).click();
    const list = again.getByRole('list', { name: 'הקבצים שצורפו' });
    await expect(list.getByText('שמור.pdf')).toBeVisible();
    await expect(list.getByText(/צורף/)).toBeVisible();
    expect(uploads(), 'the file was not sent to the site a second time').toBe(1);
    await qa.evidence(page, 'file-kept-after-reopen');

    await again.getByRole('button', { name: /^קביעת השיעור/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    expect(qa.row(`SELECT f.name FROM booking_files f JOIN students_v2 s ON s.id = f.student_id WHERE s.name = 'תלמיד חוזר'`)?.name).toBe('שמור.pdf');
  });

  test('public-booking: a file of the wrong kind, one too large, and more than three are each refused in Hebrew', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    const { dialog, picker, attached } = await openIntake(page, { name: 'תלמיד סירוב', email: 'files-refusals@example.test' });
    const problem = dialog.getByRole('alert').filter({ hasText: /\S/ });

    // The name and the browser's type claim a PDF; the bytes are a program.
    await picker.setInputFiles({ name: 'מבחן.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ\u0090\u0000 not a pdf at all') });
    await expect(problem).toContainText(BOOKING_FILE_MESSAGES.type);
    await expect(problem).toContainText('מבחן.pdf');
    await expect(attached).toHaveCount(0);
    await qa.evidence(page, 'file-refused-type');

    // Too large: the form says so at once, and the server says the same if asked.
    await picker.setInputFiles({ name: 'גדול.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([pdf(), Buffer.alloc(BOOKING_FILES.maxBytes)]) });
    await expect(problem).toContainText(BOOKING_FILE_MESSAGES.size);
    await expect(attached).toHaveCount(0);
    // Sent from the test, not the page: WebKit can post a 10 MB in-memory Blob as an empty file,
    // and this checks the server's rule, which does not depend on the browser.
    const form = new FormData();
    form.set('file', new Blob(['%PDF-1.7\n', new Uint8Array(BOOKING_FILES.maxBytes)], { type: 'application/pdf' }), 'big.pdf');
    const response = await fetch(qa.baseUrl + '/api/book/files', { method: 'POST', headers: { Origin: qa.browserUrl }, body: form });
    const direct = { status: response.status, body: await response.json() };
    expect(direct).toEqual({ status: 413, body: { error: BOOKING_FILE_MESSAGES.size, code: 'size' } });

    // Four at once: three are kept, the fourth is turned away, and the button stops offering more.
    await picker.setInputFiles([1, 2, 3, 4].map(n => ({ name: `דף ${n}.pdf`, mimeType: 'application/pdf', buffer: pdf(`page ${n}`) })));
    await expect(attached.getByRole('listitem')).toHaveCount(3);
    await expect(attached.getByText(/צורף/)).toHaveCount(3);
    await expect(problem).toContainText(BOOKING_FILE_MESSAGES.count);
    await expect(dialog.getByRole('button', { name: 'צירוף קבצים' })).toBeDisabled();
    await expect(dialog.getByText('צירפתם 3 קבצים, וזה המקסימום.')).toBeVisible();
    await qa.evidence(page, 'file-refused-count');

    // Removing one gives the slot back.
    await attached.getByRole('button', { name: 'הסרת הקובץ דף 2.pdf' }).click();
    await expect(attached.getByRole('listitem')).toHaveCount(2);
    await expect(dialog.getByRole('button', { name: 'צירוף קבצים' })).toBeEnabled();
    expect(qa.row('SELECT count(*) n FROM booking_files').n).toBe(0);
  });

  test('public-booking: a receipt that stopped working never fails the booking, and the family is told', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    const { picker, attached, confirm } = await openIntake(page, { name: 'תלמיד קבלה', email: 'files-receipt@example.test' });
    await picker.setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: pdf('receipt') });
    await expect(attached.getByText(/צורף/)).toBeVisible();
    await page.locator('input[name="intake_file_tokens"]').evaluate(input => { input.value = 'v1.expired.receipt'; });
    await confirm.click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    await expect(page.getByText('ההזמנה נשמרה, אבל קובץ אחד לא צורף. אפשר לשלוח אותו לנו בוואטסאפ.')).toBeVisible();
    expect(qa.row('SELECT count(*) n FROM booking_files').n).toBe(0);
    expect(qa.row(`SELECT count(*) n FROM bookings_v2 b JOIN students_v2 s ON s.id = b.student_id WHERE s.name = 'תלמיד קבלה'`).n).toBe(1);
    await qa.evidence(page, 'booked-file-skipped');
  });

  test('public-booking: a stalled upload can be cancelled, and the family books without the file', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    // The upload never answers: the request is taken and left open, as a dead connection would.
    const stalled = [];
    await page.route('**/api/book/files', route => { stalled.push(route); });
    const { dialog, picker, attached, confirm } = await openIntake(page, { name: 'תלמיד תקוע', email: 'files-stalled@example.test' });
    await picker.setInputFiles([
      { name: 'תקוע.pdf', mimeType: 'application/pdf', buffer: pdf('stuck') },
      { name: 'ממתין.pdf', mimeType: 'application/pdf', buffer: pdf('waiting') },
    ]);
    await expect(attached.getByText('מעלים את הקובץ…')).toHaveCount(2);
    await expect.poll(() => stalled.length).toBe(1);
    await expect(confirm).toBeDisabled();
    await expect(confirm).toHaveText(/מעלים את הקבצים/);
    await qa.evidence(page, 'upload-stalled');

    // The one waiting its turn is cancelled first, so it must never be sent at all.
    await attached.getByRole('button', { name: 'ביטול ההעלאה של הקובץ ממתין.pdf' }).click();
    await expect(attached.getByRole('listitem')).toHaveCount(1);
    await attached.getByRole('button', { name: 'ביטול ההעלאה של הקובץ תקוע.pdf' }).click();
    await expect(attached).toHaveCount(0);
    await expect(dialog.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await expect(dialog.getByRole('button', { name: 'צירוף קבצים' })).toBeEnabled();
    await page.waitForTimeout(500);
    expect(stalled.length, 'the cancelled file that never started was never sent').toBe(1);
    await qa.evidence(page, 'upload-cancelled');

    await confirm.click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    await expect(page.getByText('לא צורפו')).toHaveCount(0);
    expect(qa.row('SELECT count(*) n FROM booking_files').n).toBe(0);
    expect(qa.row(`SELECT count(*) n FROM bookings_v2 b JOIN students_v2 s ON s.id = b.student_id WHERE s.name = 'תלמיד תקוע'`).n).toBe(1);
  });

  test('public-booking: an upload that never finishes is stopped after a minute with a message, and booking works', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    await page.clock.install();
    await page.route('**/api/book/files', () => {});
    const { dialog, picker, attached, confirm } = await openIntake(page, { name: 'תלמיד איטי', email: 'files-slow@example.test' });
    await picker.setInputFiles({ name: 'איטי.pdf', mimeType: 'application/pdf', buffer: pdf('slow') });
    await expect(attached.getByText('מעלים את הקובץ…')).toBeVisible();
    await page.clock.runFor(BOOKING_FILES.uploadTimeoutMs + 1000);
    const problem = dialog.getByRole('alert').filter({ hasText: /\S/ });
    await expect(problem).toContainText(BOOKING_FILE_MESSAGES.timeout);
    await expect(problem).toContainText('איטי.pdf');
    await expect(attached).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await qa.evidence(page, 'upload-timed-out');
    await page.clock.resume();
    await confirm.click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
  });

  test('public-booking: the upload limit is explained in Hebrew and the family books without the file', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    const { dialog, picker, attached, confirm } = await openIntake(page, { name: 'תלמיד מגבלה', email: 'files-limit@example.test' });
    // Every attempt counts against the client, whatever the file; the next one is asked to wait.
    const attempts = await page.evaluate(async count => {
      const statuses = [];
      for (let i = 0; i < count; i++) {
        // WebKit can free a FormData nothing points to before it is sent, and the file then arrives empty. Keep it.
        const form = window.sentForm = new FormData();
        form.set('file', new Blob(['%PDF-1.7\n'], { type: 'application/pdf' }), `try-${i}.pdf`);
        statuses.push((await fetch('/api/book/files', { method: 'POST', body: form })).status);
      }
      return statuses;
    }, BOOKING_FILES.perClient);
    expect(attempts.every(status => status === 200)).toBe(true);
    await picker.setInputFiles({ name: 'עוד.pdf', mimeType: 'application/pdf', buffer: pdf('one more') });
    const problem = dialog.getByRole('alert').filter({ hasText: /\S/ });
    await expect(problem).toContainText(BOOKING_FILE_MESSAGES.rate);
    await expect(problem).toContainText('עוד.pdf');
    await expect(attached).toHaveCount(0);
    await qa.evidence(page, 'upload-rate-limited');

    await confirm.click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    expect(qa.row('SELECT count(*) n FROM booking_files').n).toBe(0);
    expect(qa.row(`SELECT count(*) n FROM bookings_v2 b JOIN students_v2 s ON s.id = b.student_id WHERE s.name = 'תלמיד מגבלה'`).n).toBe(1);
  });

  test('public-booking: with the tutors\' Drive paused the control is gone and booking works as it did', async ({ qa }) => {
    await connectDrive(qa);
    const online = await qa.page('anonymous');
    const first = await openIntake(online, { name: 'תלמיד פעיל', email: 'files-active@example.test' });
    await expect(first.dialog.getByRole('button', { name: 'צירוף קבצים' })).toBeVisible();

    expect((await driveAction(qa, 'pause')).status).toBe(200);
    const page = await qa.page('anonymous');
    const { dialog, confirm } = await openIntake(page, { name: 'תלמיד מושהה', email: 'files-paused@example.test' });
    await expect(dialog.getByRole('textbox', { name: /קישורים לחומרים/ })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'צירוף קבצים' })).toHaveCount(0);
    await expect(dialog.getByRole('group', { name: /קבצים לשיעור/ })).toHaveCount(0);
    await qa.evidence(page, 'files-hidden-drive-paused');
    // A page that was open before the pause is told plainly, with a way forward, and nothing is written.
    const before = calls(qa).filter(r => r.method === 'POST').length;
    const stale = await page.evaluate(async () => {
      const form = window.sentForm = new FormData();
      form.set('file', new Blob(['%PDF-1.7\n'], { type: 'application/pdf' }), 'late.pdf');
      const response = await fetch('/api/book/files', { method: 'POST', body: form });
      return { status: response.status, body: await response.json() };
    });
    expect(stale).toEqual({ status: 503, body: { error: BOOKING_FILE_MESSAGES.full, code: 'full' } });
    expect(calls(qa).filter(r => r.method === 'POST').length).toBe(before);

    await confirm.click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    expect(qa.row('SELECT count(*) n FROM booking_files').n).toBe(0);
  });
});

test.describe('files attached to a booking, with Google sign-in on the page', () => {
  test.use({ learningConnection: true, serverEnv: { GOOGLE_LOGIN_CLIENT_ID: 'synthetic-login-client', GOOGLE_LOGIN_CLIENT_SECRET: 'synthetic-login-secret' } });

  test('public-booking: continuing with Google keeps the files already attached', async ({ qa }) => {
    await connectDrive(qa);
    const page = await qa.page('anonymous');
    // Google is not reached: the start of the sign-in sends the browser straight back with the draft the page saved.
    await page.route('**/auth/google/start', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<meta http-equiv="refresh" content="0;url=/booking?resume=1">' }));
    const { dialog, picker, attached } = await openIntake(page, { name: 'תלמיד גוגל', email: 'files-google@example.test' });
    await picker.setInputFiles({ name: 'לפני גוגל.pdf', mimeType: 'application/pdf', buffer: pdf('before google') });
    await expect(attached.getByText(/צורף/)).toBeVisible();
    const google = dialog.getByRole('button', { name: 'המשך עם Google', exact: true });
    await expect(dialog.getByText('השעה שבחרתם והקבצים שצירפתם יישמרו')).toBeVisible();
    await qa.evidence(page, 'before-google');
    await google.click();

    await page.waitForURL(url => !new URL(url).searchParams.has('resume'));
    const back = page.getByRole('dialog');
    await expect(back).toBeVisible();
    const list = back.getByRole('list', { name: 'הקבצים שצורפו' });
    await expect(list.getByText('לפני גוגל.pdf')).toBeVisible();
    await expect(list.getByText(/צורף/)).toBeVisible();
    await qa.evidence(page, 'after-google');
    // The draft brought the family back to the same step, with its details filled in.
    await expect(back.getByLabel('מייל')).toHaveValue('files-google@example.test');
    await back.getByRole('button', { name: /^קביעת השיעור/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'השיעור נקבע!' })).toBeVisible();
    expect(qa.row(`SELECT f.name FROM booking_files f JOIN students_v2 s ON s.id = f.student_id WHERE s.name = 'תלמיד גוגל'`)?.name).toBe('לפני גוגל.pdf');
  });
});
