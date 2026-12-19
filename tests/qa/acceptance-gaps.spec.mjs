// Deterministic acceptance journeys that had no real-UI coverage on the Next
// runtime: payment claim review (U10), lesson-change billing (U3), tutor
// teaching hours (U4), learning-plan status reaching the family (U5) and
// exact-version approval of a private draft (U6).
import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';
import { familySession } from '../characterization/harness.mjs';
import { tutorCookie } from '../characterization/tutor-scope-fixture.mjs';
import { formatDateTime } from '../../frontend/lib/shared/dates.ts';

const phoneOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
async function rtlAndFits(page) {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(await phoneOverflow(page), 'horizontal overflow').toBe(true);
}
// A second family with its own account, for isolation checks.
async function otherFamily(qa) {
  const link = await qa.request(`/api/students/${qa.outsider}/link`, { method: 'POST', json: { scope: 'account' } });
  expect(link.status).toBe(200);
  qa.cookies.other = await familySession((await link.json()).link.replace(qa.browserUrl, qa.baseUrl));
  return qa.cookies.other;
}

test.describe('payments', () => {
  test('payments: claim, reject, confirm once, undo and receipt isolation', async ({ qa }) => {
    const code = qa.learner.code;
    const studentId = qa.learner.studentId;
    for (const [date, amountAgorot] of [['2026-11-01', 12000], ['2026-11-08', 15000]]) {
      const added = await qa.request('/api/payments', { method: 'POST', json: { studentCode: code, date, kind: 'single', amountAgorot } });
      expect(added.status, await added.clone().text()).toBe(200);
    }
    const chargeId = date => qa.row('SELECT id FROM payments WHERE student_id = ? AND date = ?', studentId, date).id;
    const rejected = chargeId('2026-11-01');
    const confirmed = chargeId('2026-11-08');
    const paidEvents = id => qa.row("SELECT count(*) n FROM payment_events WHERE payment_id = ? AND to_status = 'paid'", id).n;

    // The parent reports both charges as paid.
    const parent = await qa.page('parent');
    await parent.goto(`/app/parent?s=${code}&v=payments`);
    const familyCharge = (page, date) => page.getByRole('list', { name: 'חיובים' }).getByRole('listitem')
      .filter({ has: page.locator(`time[datetime="${date}"]`) });
    for (const date of ['2026-11-01', '2026-11-08']) {
      const row = familyCharge(parent, date);
      // A double tap must not submit twice or surface an error.
      await row.getByRole('button', { name: 'שילמתי', exact: true }).dblclick();
      await expect(row.getByText('ממתין לאישור', { exact: true })).toBeVisible();
    }
    await expect(parent.getByRole('main').getByRole('alert')).toHaveCount(0);
    await parent.reload();
    for (const date of ['2026-11-01', '2026-11-08']) {
      await expect(familyCharge(parent, date).getByText('ממתין לאישור', { exact: true })).toBeVisible();
    }
    await rtlAndFits(parent);
    await qa.evidence(parent, 'parent-claims-pending');
    expect(qa.row('SELECT count(*) n FROM payments WHERE student_id = ? AND claimed_at IS NOT NULL', studentId).n).toBe(2);

    // The tutor sees both pending claims in the student's ledger.
    const tutor = await qa.page('tutor');
    await tutor.goto(`/app/students/${code}?tab=payments`);
    const ledger = tutor.locator('section').filter({ has: tutor.getByRole('heading', { name: 'תשלומים', exact: true }) });
    const tutorCharge = date => ledger.getByRole('listitem').filter({ has: tutor.locator('bdi', { hasText: date }) });
    const paidFigure = ledger.locator('dt', { hasText: 'שולם' }).locator('xpath=following-sibling::dd');
    await expect(paidFigure).toHaveText('₪0');
    for (const date of ['2026-11-01', '2026-11-08']) {
      await expect(tutorCharge(date).getByText('המשפחה דיווחה על תשלום', { exact: true })).toBeVisible();
    }

    // Rejecting one claim leaves the balance untouched and reopens the charge.
    await tutorCharge('2026-11-01').getByRole('button', { name: 'דחיית דיווח', exact: true }).click();
    await expect(tutorCharge('2026-11-01').getByText('פתוח', { exact: true })).toBeVisible();
    await expect(tutorCharge('2026-11-01').getByRole('button', { name: 'דחיית דיווח', exact: true })).toHaveCount(0);
    await expect(paidFigure).toHaveText('₪0');
    expect(qa.row('SELECT status, claimed_at FROM payments WHERE id = ?', rejected)).toEqual({ status: 'owed', claimed_at: null });

    // Confirming the other one (double click) records exactly one settlement.
    const markResponses = [];
    tutor.on('response', response => { if (new URL(response.url()).pathname === '/api/payments/mark') markResponses.push(response.status()); });
    await tutorCharge('2026-11-08').getByRole('button', { name: 'סימון כשולם', exact: true }).dblclick();
    await expect(tutorCharge('2026-11-08').getByText('שולם', { exact: true })).toBeVisible();
    await expect(paidFigure).toHaveText('₪150');
    expect(markResponses).toEqual([200]);
    expect(paidEvents(confirmed)).toBe(1);

    // Undo is supported as "mark unpaid"; confirming again leaves one live settlement.
    await tutorCharge('2026-11-08').getByRole('button', { name: 'סימון כלא שולם', exact: true }).click();
    await expect(paidFigure).toHaveText('₪0');
    expect(qa.row('SELECT status FROM payments WHERE id = ?', confirmed).status).toBe('owed');
    await tutorCharge('2026-11-08').getByRole('button', { name: 'סימון כשולם', exact: true }).click();
    await expect(paidFigure).toHaveText('₪150');
    await tutor.reload();
    await expect(paidFigure).toHaveText('₪150');
    await expect(tutorCharge('2026-11-08').getByText('שולם', { exact: true })).toBeVisible();
    await expect(tutorCharge('2026-11-01').getByText('פתוח', { exact: true })).toBeVisible();
    await rtlAndFits(tutor);
    await qa.evidence(tutor, 'tutor-ledger-reviewed');
    expect(qa.row("SELECT count(*) n FROM payments WHERE student_id = ? AND status = 'paid'", studentId).n).toBe(1);

    // The family sees the outcome and opens the confirmation for the paid charge only.
    await parent.reload();
    await expect(familyCharge(parent, '2026-11-01').getByRole('button', { name: 'שילמתי', exact: true })).toBeVisible();
    await expect(familyCharge(parent, '2026-11-01').getByRole('link', { name: 'אישור תשלום' })).toHaveCount(0);
    await familyCharge(parent, '2026-11-08').getByRole('link', { name: 'אישור תשלום', exact: true }).click();
    await expect(parent).toHaveURL(new RegExp(`/app/receipt/${confirmed}$`));
    await expect(parent.getByRole('heading', { level: 1, name: 'אישור תשלום' })).toBeVisible();
    await expect(parent.getByRole('main')).toContainText('₪150');
    await rtlAndFits(parent);
    await qa.evidence(parent, 'parent-receipt');
    expect((await parent.goto(`/app/receipt/${rejected}`)).status()).toBe(404);

    // A child in the family and another family cannot open the receipt.
    const student = await qa.page('student');
    expect((await student.goto(`/app/receipt/${confirmed}`)).status()).toBe(404);
    await expect(student.getByText('₪150')).toHaveCount(0);
    await otherFamily(qa);
    const other = await qa.page('other');
    expect((await other.goto(`/app/receipt/${confirmed}`)).status()).toBe(404);
    await expect(other.getByText('₪150')).toHaveCount(0);
    // Nor can another family claim this family's charge.
    expect((await qa.request('/api/payments/claim', { method: 'POST', cookie: qa.cookies.other, json: { id: rejected } })).status).toBe(404);
  });
});

test.describe('tutor configuration', () => {
  const minutes = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const israelWeekday = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short' }).format(new Date(iso));

  test('workspace: owner narrows teaching hours and public booking stops offering removed hours', async ({ qa }) => {
    const anonymousSlots = async () => {
      const response = await qa.request('/api/availability?duration=45', { cookie: '' });
      expect(response.status).toBe(200);
      return (await response.json()).slots;
    };
    // Start from known hours rather than the fixture defaults. Availability always
    // covers the seven days from tomorrow, so it includes a Friday whenever it runs.
    const db = new DatabaseSync(qa.dbPath);
    try {
      db.prepare('UPDATE teachers SET teaching_hours = ? WHERE id = 1')
        .run(JSON.stringify(Object.fromEntries([0, 1, 2, 3, 4, 5].map(day => [day, ['09:00', '18:00']]))));
    } finally { db.close(); }
    const before = await anonymousSlots();
    expect(before.some(slot => minutes(slot.timeLabel) >= minutes('11:00')), 'pinned hours offer late slots').toBe(true);
    expect(before.some(slot => israelWeekday(slot.start) === 'Fri'), 'pinned hours offer Fridays').toBe(true);

    const tutorName = qa.row('SELECT name FROM teachers WHERE id = 1').name;
    const page = await qa.page('tutor');
    const openSettings = async () => {
      await page.getByText('מורים ויומנים', { exact: true }).click();
      const row = page.getByRole('listitem').filter({ has: page.getByText(tutorName, { exact: true }) })
        .filter({ has: page.getByRole('button', { name: 'הגדרות הזמנה' }) });
      await row.getByRole('button', { name: 'הגדרות הזמנה', exact: true }).click();
      const form = row.locator('form');
      await expect(form.getByRole('group', { name: 'שעות הוראה' })).toBeVisible();
      return form;
    };
    await page.goto('/app/dashboard');
    let form = await openSettings();
    const days = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי'];
    for (const day of days) {
      await form.getByRole('checkbox', { name: day, exact: true }).check();
      await form.getByLabel(`${day} משעה`, { exact: true }).fill('09:00');
      await form.getByLabel(`${day} עד שעה`, { exact: true }).fill('11:00');
    }
    await form.getByRole('checkbox', { name: 'שישי', exact: true }).uncheck();
    await rtlAndFits(page);
    await qa.evidence(page, 'teaching-hours-edit');
    const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/teachers/1' && response.request().method() === 'PATCH');
    await form.getByRole('button', { name: 'שמירה', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(form).toHaveCount(0);
    expect(JSON.parse(qa.row('SELECT teaching_hours FROM teachers WHERE id = 1').teaching_hours))
      .toEqual(Object.fromEntries([0, 1, 2, 3, 4].map(day => [day, ['09:00', '11:00']])));

    await page.reload();
    form = await openSettings();
    for (const day of days) {
      await expect(form.getByLabel(`${day} משעה`, { exact: true })).toHaveValue('09:00');
      await expect(form.getByLabel(`${day} עד שעה`, { exact: true })).toHaveValue('11:00');
    }
    await expect(form.getByRole('checkbox', { name: 'שישי', exact: true })).not.toBeChecked();

    // Every offered start now fits 09:00–11:00 for a 45-minute lesson, never on Friday.
    const after = await anonymousSlots();
    expect(after.length).toBeGreaterThan(0);
    for (const slot of after) {
      expect(minutes(slot.timeLabel), slot.timeLabel).toBeGreaterThanOrEqual(minutes('09:00'));
      expect(minutes(slot.timeLabel) + 45, slot.timeLabel).toBeLessThanOrEqual(minutes('11:00'));
      expect(israelWeekday(slot.start)).not.toBe('Fri');
    }
    const visitor = await qa.page('anonymous');
    await visitor.goto('/booking');
    await visitor.getByRole('button', { name: /^המשך עם/ }).click();
    const offered = visitor.locator('.slot');
    await expect(offered.first()).toBeVisible();
    for (const label of await offered.filter({ visible: true }).allInnerTexts()) {
      expect(minutes(label.trim()), label).toBeGreaterThanOrEqual(minutes('09:00'));
      expect(minutes(label.trim()) + 45, label).toBeLessThanOrEqual(minutes('11:00'));
    }
    await rtlAndFits(visitor);
    await qa.evidence(visitor, 'booking-narrowed-hours');

    // An assigned tutor and a family can neither see nor change the owner's settings.
    qa.cookies.assigned = tutorCookie(2);
    const assigned = await qa.page('assigned');
    await assigned.goto('/app/dashboard');
    await expect(assigned.getByRole('heading', { level: 1, name: 'לוח בקרה' })).toBeVisible();
    await expect(assigned.getByRole('button', { name: 'הגדרות הזמנה' })).toHaveCount(0);
    const widen = { teachingHours: { 0: ['08:00', '21:00'] } };
    // Only the owner may change settings: other tutors are forbidden, non-tutors unauthenticated.
    for (const [who, cookie, status] of [['assigned tutor', qa.cookies.assigned, 403], ['parent', qa.cookies.parent, 401], ['anonymous', '', 401]]) {
      const response = await qa.request('/api/teachers/1', { method: 'PATCH', cookie, json: widen });
      expect(response.status, who).toBe(status);
    }
    expect(JSON.parse(qa.row('SELECT teaching_hours FROM teachers WHERE id = 1').teaching_hours)[0]).toEqual(['09:00', '11:00']);
  });
});

test.describe('lesson changes', () => {
  // Loads the fake Google, so calendar writes are recorded rather than sent.
  test.use({ learningConnection: true });

  test('parent-history: moved lesson keeps one charge, cancelled lesson owes nothing, tutor schedule and calendar follow', async ({ qa }) => {
    const { code, studentId } = qa.learner;
    const name = qa.row('SELECT name FROM students_v2 WHERE id = ?', studentId).name;
    const booking = qa.row('SELECT id, start, calendar_event_id AS eventId FROM bookings_v2 WHERE student_id = ?', studentId);
    const charges = () => {
      const db = qa.row(`SELECT count(*) n, sum(status = 'void') voided, sum(status = 'owed') owed, max(amount_agorot) amount
        FROM payments WHERE booking_id = ?`, booking.id);
      return { n: db.n, voided: db.voided, owed: db.owed, amount: db.amount };
    };
    const initial = charges();
    expect(initial).toMatchObject({ n: 1, voided: 0, owed: 1 });
    expect(booking.eventId, 'booking wrote a calendar event').toBeTruthy();
    const calendarCalls = method => qa.googleRequests()
      .filter(r => r.method === method && r.url.includes(`/events/${encodeURIComponent(booking.eventId)}`));

    const tutor = await qa.page('tutor');
    const upcoming = tutor.locator('section[aria-labelledby="tutor-upcoming"]');
    await tutor.goto('/app/dashboard');
    await expect(upcoming.getByRole('listitem').filter({ hasText: name })).toContainText(formatDateTime(booking.start));

    // The parent moves the lesson.
    const parent = await qa.page('parent');
    await parent.goto(`/app/parent?s=${code}`);
    const lesson = parent.locator(`[data-booking="${booking.id}"]`);
    await lesson.getByRole('button', { name: 'שינוי מועד', exact: true }).click();
    const picker = lesson.getByRole('group', { name: 'בחירת מועד חדש' });
    await picker.getByRole('button', { name: /בשעה/ }).first().click();
    await picker.getByRole('button', { name: 'אישור מועד חדש', exact: true }).click();
    await expect(parent.getByRole('status').filter({ hasText: 'השיעור הועבר' })).toBeVisible();
    const moved = qa.row('SELECT start, status FROM bookings_v2 WHERE id = ?', booking.id);
    expect(moved.start).not.toBe(booking.start);
    expect(moved.status).toBe('confirmed');
    expect(charges(), 'a move neither adds nor voids a charge').toEqual(initial);
    await expect.poll(() => calendarCalls('PATCH').length + calendarCalls('PUT').length, { message: 'calendar event moved' }).toBeGreaterThan(0);
    await rtlAndFits(parent);
    await qa.evidence(parent, 'parent-lesson-moved');

    await tutor.reload();
    await expect(upcoming.getByRole('listitem').filter({ hasText: name })).toContainText(formatDateTime(moved.start));

    // Another family and the child cannot cancel it.
    const other = await otherFamily(qa);
    expect((await qa.request('/api/bookings', { method: 'POST', cookie: other, json: { action: 'cancel', bookingId: booking.id } })).status).toBe(404);
    expect((await qa.request('/api/bookings', { method: 'POST', cookie: qa.cookies.student, json: { action: 'cancel', bookingId: booking.id } })).status).toBe(403);
    expect(qa.row('SELECT status FROM bookings_v2 WHERE id = ?', booking.id).status).toBe('confirmed');

    // The parent cancels inside the policy window: the open charge is voided once.
    await lesson.getByRole('button', { name: 'ביטול השיעור', exact: true }).click();
    await parent.getByRole('dialog', { name: 'לבטל את השיעור?' }).getByRole('button', { name: 'כן, לבטל את השיעור' }).click();
    await expect(parent.getByRole('status').filter({ hasText: 'השיעור בוטל.' })).toBeVisible();
    expect(qa.row('SELECT status FROM bookings_v2 WHERE id = ?', booking.id).status).toBe('cancelled');
    expect(charges()).toEqual({ ...initial, voided: 1, owed: 0 });
    expect(qa.row(`SELECT count(*) n FROM payment_events e JOIN payments p ON p.id = e.payment_id
      WHERE p.booking_id = ? AND e.to_status = 'void'`, booking.id).n).toBe(1);
    // The cancel answered (status shown) only after its Calendar removal, so the count is final.
    expect(calendarCalls('DELETE').length, 'one calendar removal').toBe(1);
    await expect.poll(() => qa.row('SELECT calendar_event_id AS id FROM bookings_v2 WHERE id = ?', booking.id).id).toBeNull();
    await expect(lesson.getByText('בוטל', { exact: true })).toBeVisible();

    // A fresh page: the first one is still refreshing itself after the cancel,
    // and on WebKit that refresh interrupts a new navigation.
    const payments = await qa.page('parent');
    await payments.goto(`/app/parent?s=${code}&v=payments`);
    const charge = payments.getByRole('list', { name: 'חיובים' }).getByRole('listitem');
    await expect(charge).toHaveCount(1);
    await expect(charge.getByText('בוטל', { exact: true })).toBeVisible();
    await expect(charge.getByRole('button', { name: 'שילמתי' })).toHaveCount(0);
    for (const label of ['לתשלום עכשיו', 'לשיעורים הבאים']) {
      await expect(payments.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd')).toHaveText('₪0');
    }
    await rtlAndFits(payments);
    await qa.evidence(payments, 'parent-cancelled-charge');

    await tutor.reload();
    await expect(upcoming.getByRole('listitem').filter({ hasText: name })).toHaveCount(0);
    // Let the dashboard's calendar check finish; WebKit reports a fetch aborted by navigation as a page error.
    await tutor.waitForLoadState('networkidle');
    await tutor.goto(`/app/students/${code}?tab=payments`);
    const ledger = tutor.locator('section').filter({ has: tutor.getByRole('heading', { name: 'תשלומים', exact: true }) });
    await expect(ledger.getByRole('listitem').filter({ hasText: 'בוטל' })).toHaveCount(1);
    await expect(ledger.locator('dt', { hasText: 'לתשלום עכשיו' }).locator('xpath=following-sibling::dd')).toHaveText('₪0');
  });
});

test.describe('student management', () => {
  test('tutor-profile: a plan skill status set by the tutor reaches the parent and can be withdrawn', async ({ qa }) => {
    const { code } = qa.learner;
    const tutor = await qa.page('tutor');
    await tutor.goto(`/app/plan/${code}`);
    await tutor.getByRole('combobox', { name: 'תבנית' }).selectOption('math-5u');
    await tutor.getByLabel('מטרה', { exact: true }).fill('לפתור משוואות');
    await tutor.getByRole('button', { name: 'יצירת תכנית' }).click();
    const tree = tutor.getByRole('region', { name: 'מפת למידה' });
    await expect(tree).toBeVisible();
    await tree.locator('details > summary').first().click();
    await tree.locator('details details > summary').first().click();
    const update = tree.getByRole('button', { name: /עדכון סטטוס עבור/ }).first();
    const skill = (await update.getAttribute('aria-label')).replace('עדכון סטטוס עבור ', '');
    const setStatus = async (value, label) => {
      await update.click();
      const dialog = tutor.getByRole('dialog');
      await dialog.getByRole('combobox', { name: 'סטטוס', exact: true }).selectOption(value);
      await dialog.getByRole('button', { name: 'שמירת סטטוס' }).click();
      await expect(dialog.getByRole('heading', { name: 'היסטוריית סטטוס' }).locator('..')).toContainText(label);
      await tutor.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    };
    await setStatus('independent', 'בוצע עצמאית');
    await rtlAndFits(tutor);
    await qa.evidence(tutor, 'tutor-plan-status');

    const parent = await qa.page('parent');
    await parent.goto(`/app/parent?s=${code}&v=progress`);
    const understood = parent.getByRole('heading', { name: 'מה כבר ברור' }).locator('..').getByRole('listitem').filter({ hasText: skill });
    await expect(understood).toContainText('בוצע עצמאית');
    await parent.reload();
    await expect(understood).toContainText('בוצע עצמאית');
    await rtlAndFits(parent);
    await qa.evidence(parent, 'parent-progress-understood');

    // Withdrawing the judgement removes it from the family view.
    await setStatus('needs_review', 'דורש חזרה');
    await parent.reload();
    await expect(parent.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(understood).toHaveCount(0);

    // The plan stays tutor-only; another family cannot read this learner's portal.
    await parent.goto(`/app/plan/${code}`);
    await expect(parent).toHaveURL(/\/login/);
    const other = await otherFamily(qa);
    const portal = await qa.request(`/api/portal/${code}?kind=parent`, { cookie: other });
    // The refusal carries nothing about the learner: only the generic error.
    expect(portal.status).toBe(401);
    expect(await portal.json()).toEqual({ error: 'אין גישה לדף הזה' });
  });
});
