import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';
import { familySession } from '../characterization/harness.mjs';
import { OFFICE_ADDRESS, OFFICE_NAV_LINK } from '../../src/lib/contact.ts';

test.use({ studentAssistant: true });

const room = 'https://meet.google.com/aaa-bbbb-ccc';
// Next.js keeps an empty role="alert" route announcer on every page.
const alert = page => page.getByRole('alert').and(page.locator(':not(#__next-route-announcer__)'));
const upcomingLessons = page => page.getByRole('region', { name: 'השיעורים הקרובים', exact: true });
const nextLessonCard = page => page.locator('section')
  .filter({ has: page.getByRole('heading', { name: 'השיעור הבא', exact: true }) });

for (const role of ['parent', 'self']) {
  test(`parent-history: ${role} can join, move and cancel a lesson`, async ({ qa }, info) => {
    let code = qa.learner.code;
    if (role === 'self') {
      const response = await qa.request('/api/book', { method: 'POST', cookie: '', json: {
        name: 'רון אברהם', subject: 'מתמטיקה', level: 'כיתה ט', phone: '0501234567',
        email: 'self@example.test', durationMin: 45, isSelf: true, mode: 'online',
        start: '2028-01-10T10:00:00+02:00', end: '2028-01-10T10:45:00+02:00',
      } });
      expect(response.ok).toBe(true);
      const { portal } = await response.json();
      code = portal.code;
      qa.cookies.self = await familySession(portal.link.replace(qa.browserUrl, qa.baseUrl));
    }
    const db = new DatabaseSync(qa.dbPath);
    try {
      db.prepare('UPDATE teachers SET meet_url = ?').run(room);
      db.prepare('UPDATE bookings_v2 SET mode = ? WHERE student_id = ?').run('online', qa.learner.studentId);
      db.prepare(`INSERT INTO bookings_v2 (student_id, teacher_id, start, end, at, duration, mode)
        SELECT id, 1, '2099-01-15T08:00:00Z', '2099-01-15T08:45:00Z',
          '2026-01-01T00:00:00Z', 45, 'in_person' FROM students_v2 WHERE code = ?`).run(code);
    } finally { db.close(); }

    const phone = info.project.name.endsWith('phone');
    const page = await qa.page(role, { isMobile: phone, hasTouch: phone,
      viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 } });
    const bookingPreloads = new Set();
    page.on('request', request => {
      if (new URL(request.url()).pathname !== '/booking/__data.json') return;
      const settled = request.response().then(response => response?.finished());
      bookingPreloads.add(settled);
      void settled.then(() => bookingPreloads.delete(settled));
    });
    await page.goto('/app/parent');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    if (role === 'parent') {
      await expect(page.getByRole('link', { name: 'הצטרפות לשיעור' })).toHaveAttribute('href', room);
      await expect(page.getByText('אין שיעורים קרובים לאחות בדיקה.')).toBeVisible();
      await page.getByRole('link', { name: /^פתיחת הדף של / }).and(page.locator(`[href$="?s=${code}"]`)).click();
    }

    const location = page.getByRole('link', { name: 'הצטרפות לשיעור' });
    await expect(location).toHaveAttribute('href', room);
    if (role === 'self' && process.env.MEABECLICK_TEST_RUNTIME === 'next') {
      const actions = page.getByRole('group', { name: 'קביעת שיעור ויצירת קשר' });
      await expect(actions).toBeVisible();
      expect((await actions.boundingBox()).y).toBeLessThan((await nextLessonCard(page).boundingBox()).y);
    }
    const popup = page.waitForEvent('popup');
    await location.click();
    const joined = await popup;
    await expect(joined).toHaveURL(room);
    await joined.close();
    await location.scrollIntoViewIfNeeded();
    await qa.evidence(page, `${role}-next`);

    const id = Number(await page.locator('[data-booking]').first().getAttribute('data-booking'));
    const lesson = page.locator(`[data-booking="${id}"]`);
    const start = () => qa.row('SELECT start FROM bookings_v2 WHERE id = ?', id).start;
    if (role === 'self') {
      const charge = qa.row('SELECT id FROM payments WHERE booking_id = ?', id);
      const marked = await qa.request('/api/payments/mark', {
        method: 'POST', json: { ids: [charge.id], status: 'paid', method: 'cash' },
      });
      expect(marked.status).toBe(200);
    }
    const before = start();
    await lesson.getByRole('button', { name: 'שינוי מועד' }).click();
    const lessonTime = lesson.locator('time bdi');
    const originalTime = await lessonTime.innerText();
    const slot = lesson.getByRole('button', { name: /בשעה/ }).filter({ hasNotText: originalTime }).first();
    const selectedTime = await slot.innerText();
    await slot.click();
    await qa.evidence(page, `${role}-reschedule`);
    await lesson.getByRole('button', { name: 'אישור מועד חדש' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'השיעור הועבר' })).toBeVisible();
    expect(start()).not.toBe(before);
    // The success notice can appear before either view has refreshed.
    await expect(lessonTime).toHaveText(selectedTime);
    await expect(nextLessonCard(page)).toContainText(selectedTime);

    await lesson.getByRole('button', { name: 'ביטול' }).click();
    await page.getByRole('button', { name: 'לא, להשאיר' }).click();
    await expect(lesson.getByRole('button', { name: 'ביטול' })).toBeVisible();
    await lesson.getByRole('button', { name: 'ביטול' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    const viewport = page.viewportSize();
    expect(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2)).toBeLessThan(2);
    expect(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2)).toBeLessThan(2);
    await info.attach(`${role}-cancel`, { body: await page.screenshot(), contentType: 'image/png' });
    await page.getByRole('button', { name: 'כן, לבטל את השיעור' }).click();
    await expect(lesson.getByText('בוטל', { exact: true })).toBeVisible();
    if (role === 'self') {
      await expect(page.getByRole('status').filter({ hasText: 'השיעור בוטל. נבדוק את התשלום ששילמתם עליו ונחזור אליכם.' })).toBeVisible();
      expect(qa.row('SELECT status FROM payments WHERE booking_id = ?', id).status).toBe('paid');
    }
    await expect(lesson.getByRole('button')).toHaveCount(0);
    await expect(location).toHaveCount(0);
    const next = nextLessonCard(page);
    await expect(next).toContainText(OFFICE_ADDRESS);
    await expect(next.getByRole('link', { name: 'ניווט למשרד' })).toHaveAttribute('href', OFFICE_NAV_LINK);
    // Reloading mid-preload can surface WebKit's cancelled speculative fetch as a page error.
    await page.mouse.move(0, 0);
    await Promise.all(bookingPreloads);
    await page.reload();
    await expect(lesson.getByText('בוטל', { exact: true })).toBeVisible();
    if (role === 'self' && phone) {
      const launch = page.getByRole('button', { name: 'פתיחת העוזר ללמידה', exact: true });
      await expect(launch).toHaveCount(1);
      await page.evaluate(() => window.scrollTo({ top: document.scrollingElement.scrollHeight, behavior: 'instant' }));
      const button = await launch.boundingBox();
      const schedule = await upcomingLessons(page).boundingBox();
      const nav = await page.getByRole('navigation', { name: 'ניווט ראשי' }).boundingBox();
      expect(button.y).toBeGreaterThan(schedule.y + schedule.height);
      expect(button.y + button.height).toBeLessThan(nav.y);
      expect(button.x).toBeLessThan(40);
    }
  });
}

test('parent-history: a child sees only their own read-only lesson list', async ({ qa }) => {
  const page = await qa.page('student');
  await page.goto('/app/student');
  const panel = upcomingLessons(page);
  await expect(panel.locator('[data-booking]')).toHaveCount(1);
  await expect(panel.getByRole('button')).toHaveCount(0);
  await expect(panel.getByRole('link', { name: 'קביעת שיעור' })).toHaveCount(0);
});

test('parent-history: the self-learner home stays compact with no upcoming lessons', async ({ qa }) => {
  const response = await qa.request('/api/book', { method: 'POST', cookie: '', json: {
    name: 'רון אברהם', subject: 'מתמטיקה', level: 'כיתה ט', phone: '0501234567',
    email: 'empty-self@example.test', durationMin: 45, isSelf: true, mode: 'online',
    start: '2099-01-10T10:00:00+02:00', end: '2099-01-10T10:45:00+02:00',
  } });
  expect(response.ok).toBe(true);
  const { portal } = await response.json();
  qa.cookies.self = await familySession(portal.link.replace(qa.browserUrl, qa.baseUrl));
  const db = new DatabaseSync(qa.dbPath);
  try {
    db.prepare(`UPDATE bookings_v2 SET start = '2020-01-01T08:00:00Z', end = '2020-01-01T08:45:00Z'
      WHERE student_id = (SELECT id FROM students_v2 WHERE code = ?)`).run(portal.code);
    db.prepare(`INSERT INTO google_identities (subject, scope_kind, scope_id, email, created_at)
      SELECT 'qa-empty-self', 'account', account_id, 'empty-self@example.test', ?
      FROM students_v2 WHERE code = ?`).run(new Date().toISOString(), portal.code);
  } finally { db.close(); }

  const page = await qa.page('self', { viewport: { width: 390, height: 700 }, colorScheme: 'dark' });
  await page.goto('/app/student');
  await expect(page.getByText('אין שיעורים קרובים.', { exact: true })).toBeVisible();
  await expect(page.getByText('נקבע יחד בקרוב')).toHaveCount(0);
  const bookingLinks = page.locator('main a[href="/booking"]');
  await expect(bookingLinks).toHaveCount(1);
  await expect(bookingLinks.first()).toHaveAccessibleName('קביעת שיעור');
  const contact = page.getByRole('link', { name: 'למורה בוואטסאפ', exact: true });
  await expect(contact).toHaveAttribute('href', /^https:\/\/wa\.me\//);
  await expect(page.getByText('הכל מוכן לשיעור הראשון', { exact: true })).toBeVisible();
  if (process.env.MEABECLICK_TEST_RUNTIME === 'next') {
    const actions = page.getByRole('group', { name: 'קביעת שיעור ויצירת קשר' });
    const [title, book, whatsapp, firstLesson] = await Promise.all([
      page.getByRole('heading', { name: 'היום שלי', exact: true }).boundingBox(),
      actions.getByRole('link', { name: 'קביעת שיעור' }).boundingBox(),
      actions.getByRole('link', { name: 'למורה בוואטסאפ' }).boundingBox(),
      page.getByText('הכל מוכן לשיעור הראשון', { exact: true }).boundingBox(),
    ]);
    expect(book.y).toBeGreaterThanOrEqual(title.y + title.height);
    expect(book.y + book.height).toBeLessThan(firstLesson.y);
    expect(Math.abs(book.y + book.height / 2 - whatsapp.y - whatsapp.height / 2)).toBeLessThan(1);
    expect(whatsapp.x + whatsapp.width).toBeLessThan(book.x);
  }
  await expect.poll(() => page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight)).toBe(0);
  const question = await page.getByRole('button', { name: 'פתיחת העוזר ללמידה', exact: true }).boundingBox();
  const nav = await page.getByRole('navigation', { name: 'ניווט ראשי' }).boundingBox();
  expect(question.y + question.height).toBeLessThan(nav.y);
  await qa.evidence(page, 'self-home-no-upcoming-lessons');

  // The lesson list is loaded on the server, out of reach of page.route.
  // A cancelled future row whose duration node:sqlite cannot read as a
  // Number fails only the upcoming-lessons query, not the rest of the page.
  const broken = new DatabaseSync(qa.dbPath);
  try {
    broken.prepare(`INSERT INTO bookings_v2 (student_id, teacher_id, start, end, at, duration, status)
      SELECT id, 1, '2099-02-01T08:00:00Z', '2099-02-01T08:45:00Z', '2026-01-01T00:00:00Z', 9007199254740993, 'cancelled'
      FROM students_v2 WHERE code = ?`).run(portal.code);
  } finally { broken.close(); }
  await page.reload();
  await expect(alert(page)).toContainText('לא הצלחנו לטעון את השיעורים הקרובים');
  await expect(bookingLinks).toBeVisible();
  await expect(contact).toBeVisible();
});

test('parent-history: compact RTL overview and reachable payment history', async ({ qa }, info) => {
  const phone = info.project.name.endsWith('phone');
  const page = await qa.page('parent', {
    viewport: phone ? { width: 390, height: 700 } : { width: 1280, height: 800 },
  });
  const dashboard = '/app/parent?s=qa-sibling';
  const overflow = () => page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
  await page.goto(dashboard);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const brand = page.getByRole('banner').getByRole('link', { name: /^מאה בקליק/ });
  await expect(brand).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('אין שיעורים קרובים.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'השיעור הבא', exact: true })).toHaveCount(0);
  const book = page.getByRole('link', { name: 'קביעת שיעור', exact: true });
  await expect(book).toHaveAttribute('href', '/booking');
  await expect(book).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('link', { name: 'למורה בוואטסאפ', exact: true })).toHaveAttribute('href', /^https:\/\/wa\.me\//);
  await expect(page.getByRole('button', { name: 'הזמנה בוואטסאפ', exact: true })).toBeVisible();
  await expect.poll(overflow).toBe(0);
  await qa.evidence(page, 'parent-compact-overview');

  const nav = page.getByRole('navigation', { name: 'ניווט ראשי' });
  await nav.getByRole('link', { name: 'תשלומים', exact: true }).click();
  await expect(brand).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('link', { name: /PayBox/ })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('אין עדיין חיובים. כל שיעור יופיע כאן.', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect.poll(overflow).toBe(0);
  await qa.evidence(page, 'parent-compact-payments');

  const db = new DatabaseSync(qa.dbPath);
  try {
    const addCharge = db.prepare(`INSERT INTO payments (account_id, student_id, date, kind, amount_agorot, status)
      SELECT account_id, id, ?, 'single', 12000, 'paid' FROM students_v2 WHERE code = 'qa-sibling'`);
    for (let day = 1; day <= 12; day++) {
      addCharge.run(`2026-01-${String(day).padStart(2, '0')}`);
    }
  } finally { db.close(); }
  await page.reload();
  const rows = page.getByRole('list', { name: 'חיובים', exact: true }).getByRole('listitem');
  await expect(rows).toHaveCount(12);
  await expect.poll(overflow).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo({ top: document.scrollingElement.scrollHeight, behavior: 'instant' }));
  const lastReceipt = rows.last().getByRole('link', { name: 'אישור תשלום', exact: true });
  await expect(lastReceipt).toBeInViewport({ ratio: 1 });
  const [receiptBox, navBox] = await Promise.all([lastReceipt.boundingBox(), nav.boundingBox()]);
  expect(receiptBox.y + receiptBox.height).toBeLessThan(navBox.y);
  await lastReceipt.click();
  await expect(page.getByRole('heading', { name: 'אישור תשלום', exact: true })).toBeVisible();
});

test('parent-history: move picker excludes sibling-only hours and learner conflicts', async ({ qa }, info) => {
  const week = (from, to) => JSON.stringify(Object.fromEntries(
    [0, 1, 2, 3, 4, 5].map(day => [day, [from, to]]),
  ));
  const db = new DatabaseSync(qa.dbPath);
  let id, foreignId, available;
  const cookie = qa.cookies.parent;
  try {
    db.prepare('UPDATE teachers SET teaching_hours = ? WHERE id = 1').run(week('09:00', '12:00'));
    db.prepare(`UPDATE teachers SET teaching_hours = ?, calendar_id = 'sibling@example.test',
      busy_ics = (SELECT busy_ics FROM teachers WHERE id = 1) WHERE id = 2`).run(week('15:00', '16:00'));
    db.prepare(`UPDATE enrollments SET teacher_id = 2
      WHERE student_id = (SELECT id FROM students_v2 WHERE code = ?)`).run(qa.sibling);

    const ordinary = await qa.request('/api/availability?duration=45', { cookie });
    expect(ordinary.ok).toBe(true);
    const { slots } = await ordinary.json();
    const firstDay = slots.filter(slot => slot.dateLabel === slots[0].dateLabel);
    expect(firstDay.map(s => s.timeLabel)).toContain('15:00');
    const conflict = firstDay.find(s => s.timeLabel === '09:00');
    available = firstDay.find(s => s.timeLabel === '10:00');
    const current = firstDay.find(s => s.timeLabel === '10:30');
    id = db.prepare('SELECT id FROM bookings_v2 WHERE student_id = ?').get(qa.learner.studentId).id;
    db.prepare('UPDATE bookings_v2 SET start = ?, end = ? WHERE id = ?').run(current.start, current.end, id);
    db.prepare(`INSERT INTO bookings_v2 (student_id, teacher_id, start, end, at, duration)
      VALUES (?, 2, ?, ?, ?, 45)`).run(qa.learner.studentId, conflict.start, conflict.end, conflict.start);
    foreignId = Number(db.prepare(`INSERT INTO bookings_v2 (student_id, teacher_id, start, end, at, duration)
      SELECT id, 2, '2099-01-15T08:00:00Z', '2099-01-15T08:45:00Z', ?, 45
      FROM students_v2 WHERE code = ?`).run(conflict.start, qa.outsider).lastInsertRowid);
  } finally { db.close(); }

  const path = `/api/availability?bookingId=${id}`;
  expect((await qa.request(path, { cookie: '' })).status).toBe(401);
  expect((await qa.request(path, { cookie: qa.cookies.student })).status).toBe(403);
  expect((await qa.request(`/api/availability?bookingId=${foreignId}`, { cookie })).status).toBe(404);

  const phone = info.project.name.endsWith('phone');
  const page = await qa.page('parent', { isMobile: phone, hasTouch: phone });
  await page.goto('/app/parent');
  const lesson = page.locator(`[data-booking="${id}"]`);
  await lesson.getByRole('button', { name: 'שינוי מועד' }).click();
  const slot = time => lesson.getByRole('button', { name: `${available.dateLabel} בשעה ${time}`, exact: true });
  await expect(slot('10:00')).toBeVisible();
  for (const unavailable of ['09:00', '09:30', '10:30', '15:00']) await expect(slot(unavailable)).toHaveCount(0);
  await slot('10:00').click();
  await lesson.getByRole('button', { name: 'אישור מועד חדש' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'השיעור הועבר' })).toBeVisible();
  expect(qa.row('SELECT start, teacher_id FROM bookings_v2 WHERE id = ?', id))
    .toEqual({ start: available.start, teacher_id: 1 });
});

test('parent-history: dismiss the move picker during loading, failure and empty availability', async ({ qa }) => {
  const page = await qa.page('parent');
  await page.goto('/app/parent');
  const lesson = page.locator('[data-booking]').first();
  const open = lesson.getByRole('button', { name: 'שינוי מועד' });
  const picker = lesson.getByRole('group', { name: 'בחירת מועד חדש' });
  const close = picker.getByRole('button', { name: 'סגירה' });
  const url = '**/api/availability?bookingId=*';
  for (const state of ['loading', 'failure', 'empty']) {
    const request = new Promise(resolve => page.route(url, resolve, { times: 1 }));
    await open.click();
    const route = await request;
    if (state === 'loading') {
      await expect(picker.getByRole('status')).toHaveText('בודקים מועדים פנויים…');
    } else {
      await route.fulfill({ status: state === 'failure' ? 503 : 200, json: { slots: [] } });
      await expect(state === 'failure' ? picker.getByRole('button', { name: 'לנסות שוב' })
        : picker.getByText(/אין כרגע מועדים פנויים/)).toBeVisible();
    }
    await close.click();
    await expect(picker).toHaveCount(0);
    if (state === 'loading') await route.fulfill({ json: { slots: [] } });
  }
});
