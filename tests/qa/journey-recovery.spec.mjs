// Recovery paths of the deterministic journeys: replacing a family's sign-in
// link (U1), a lesson move whose Calendar write fails (U3) and repeated
// payment requests reaching the server at once (U10), and a report form whose
// script never loads (U7).
import { DatabaseSync } from 'node:sqlite';
import { test, expect } from './fixtures.mjs';
import { formatDateTime } from '../../frontend/lib/shared/dates.ts';

const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('invitations: a new family link retires the unused one and its holder can recover', async ({ qa }) => {
  const code = qa.learner.code;
  const stale = await qa.request(`/api/students/${code}/link`, { method: 'POST', json: { scope: 'account' } });
  expect(stale.status).toBe(200);
  const staleLink = (await stale.json()).link;
  const credentials = () => qa.row(`SELECT count(*) n, sum(revoked_at IS NOT NULL) revoked FROM access_credentials
    WHERE scope_kind = 'account' AND consumed_at IS NULL`);
  const before = credentials();

  // The tutor replaces the family's link and is warned that unused ones stop working.
  const tutor = await qa.page('tutor');
  await tutor.goto(`/app/students/${code}`);
  await tutor.getByRole('button', { name: 'הכנת קישור למשפחה', exact: true }).click();
  await expect(tutor.getByText('קישורים קודמים שעדיין לא שימשו יפסיקו לעבוד.', { exact: true })).toBeVisible();
  await tutor.getByRole('button', { name: 'הכנת קישור חדש', exact: true }).click();
  await expect(tutor.getByRole('status').filter({ hasText: 'הקישור מוכן' })).toBeVisible();
  await tutor.getByRole('button', { name: 'הצגת הקישור', exact: true }).click();
  const freshLink = await tutor.getByRole('textbox', { name: 'קישור לכניסה', exact: true }).inputValue();
  expect(freshLink).toMatch(/\/enter#/);
  expect(freshLink).not.toBe(staleLink);
  expect(credentials(), 'the replaced link is revoked, the new one is live').toEqual({ n: before.n + 1, revoked: before.revoked + 1 });
  expect(await fits(tutor)).toBe(true);

  // The old link is refused and points its holder to a way back in.
  const holder = await qa.page('anonymous');
  await holder.goto(new URL(new URL(staleLink).hash, qa.browserUrl + '/enter').href);
  await expect(holder.getByRole('alert').filter({ hasText: 'לא תקף' })).toBeVisible();
  await qa.evidence(holder, 'retired-family-link');
  await holder.getByRole('link', { name: 'לדף הכניסה', exact: true }).click();
  await expect(holder).toHaveURL(/\/portal$/);
  await expect(holder.getByRole('heading', { name: 'כניסה לדף האישי', exact: true })).toBeVisible();
  await expect(holder.getByRole('link', { name: /^כתבו ל/ })).toBeVisible();
  // The refused link signed nobody in on that device.
  expect(await (await holder.request.get('/api/family')).json()).toEqual({ signedIn: false });

  // Two devices redeem the new link at once: exactly one is signed in.
  const token = new URL(freshLink).hash.slice(1);
  const redeemed = await Promise.all([0, 1].map(() => qa.request('/api/access/redeem', { method: 'POST', cookie: '', json: { token } })));
  expect(redeemed.map(r => r.status).sort()).toEqual([200, 401]);
  const winner = redeemed.find(r => r.status === 200);
  expect(await winner.json()).toMatchObject({ ok: true, destination: '/app/parent' });
  const session = winner.headers.get('set-cookie').split(';')[0];
  expect(await (await qa.request('/api/family', { cookie: session })).json()).toMatchObject({ signedIn: true, kind: 'account', canSeeParentView: true });
});

test.describe('lesson changes', () => {
  // The fake Google answers the first event update with 503.
  test.use({ learningConnection: true, serverEnv: { FAKE_BOOKING_PATCH_FAILURES: '1' } });

  test('parent-history: a move Calendar rejects is flagged at the new time, resolved, then synced', async ({ qa }) => {
    const { code, studentId } = qa.learner;
    const name = qa.row('SELECT name FROM students_v2 WHERE id = ?', studentId).name;
    const booking = qa.row('SELECT id, start, calendar_event_id AS eventId FROM bookings_v2 WHERE student_id = ?', studentId);
    expect(booking.eventId, 'booking wrote a calendar event').toBeTruthy();
    const patches = () => qa.googleRequests()
      .filter(r => r.method === 'PATCH' && r.url.includes(`/events/${encodeURIComponent(booking.eventId)}`));
    const open = () => qa.row('SELECT count(*) n, max(start) start FROM calendar_failures WHERE resolved = 0');

    const parent = await qa.page('parent');
    const lesson = parent.locator(`[data-booking="${booking.id}"]`);
    const move = async () => {
      await parent.goto(`/app/parent?s=${code}`);
      const current = qa.row('SELECT start FROM bookings_v2 WHERE id = ?', booking.id).start;
      await lesson.getByRole('button', { name: 'שינוי מועד', exact: true }).click();
      const picker = lesson.getByRole('group', { name: 'בחירת מועד חדש' });
      await picker.getByRole('button', { name: /בשעה/ }).first().click();
      await picker.getByRole('button', { name: 'אישור מועד חדש', exact: true }).click();
      await expect(parent.getByRole('status').filter({ hasText: 'השיעור הועבר' })).toBeVisible();
      const moved = qa.row('SELECT start FROM bookings_v2 WHERE id = ?', booking.id).start;
      expect(moved).not.toBe(current);
      return moved;
    };

    // The family's move succeeds even though Calendar refuses the update.
    const first = await move();
    await expect.poll(() => patches().length, { message: 'calendar update attempted' }).toBe(1);
    await expect.poll(() => open().n, { message: 'failure flagged for the tutor' }).toBe(1);
    expect(new Date(open().start).toISOString(), 'flagged at the moved time').toBe(new Date(first).toISOString());

    // The tutor sees the lesson to enter by hand, at its new time, and marks it done.
    const tutor = await qa.page('tutor');
    await tutor.goto('/app/dashboard');
    const manual = tutor.locator('section').filter({ has: tutor.getByRole('heading', { name: 'שיעורים שצריך להוסיף ידנית ליומן', exact: true }) });
    const item = manual.getByRole('listitem').filter({ hasText: name });
    await expect(item).toContainText(formatDateTime(first));
    expect(await fits(tutor)).toBe(true);
    await qa.evidence(tutor, 'tutor-calendar-failure');
    await item.getByRole('button', { name: 'הוספתי ליומן', exact: true }).click();
    await expect(manual).toHaveCount(0);
    expect(open().n).toBe(0);
    await tutor.reload();
    await expect(tutor.getByRole('heading', { name: 'שיעורים שצריך להוסיף ידנית ליומן' })).toHaveCount(0);

    // Calendar is back: the next move updates the same event to the new time.
    const second = await move();
    await expect.poll(() => patches().length, { message: 'calendar update retried' }).toBe(2);
    const body = JSON.parse(patches().at(-1).body);
    expect(new Date(body.start.dateTime).toISOString()).toBe(new Date(second).toISOString());
    expect(open().n, 'no new failure').toBe(0);

    // Two cancels at once void the charge and remove the event once.
    const cancel = () => qa.request('/api/bookings', { method: 'POST', cookie: qa.cookies.parent, json: { action: 'cancel', bookingId: booking.id } });
    const answers = await Promise.all([cancel(), cancel()]);
    expect(answers.map(r => r.status).sort(), 'one cancel succeeds, the other finds it done').toEqual([200, 409]);
    expect(await answers.find(r => r.status === 409).json()).toMatchObject({ ok: false, reason: 'already-cancelled' });
    expect(qa.row('SELECT status FROM bookings_v2 WHERE id = ?', booking.id).status).toBe('cancelled');
    expect(qa.row(`SELECT count(*) n FROM payment_events e JOIN payments p ON p.id = e.payment_id
      WHERE p.booking_id = ? AND e.to_status = 'void'`, booking.id).n).toBe(1);
    // A cancel answers only after its Calendar removal, so both answers settle every call.
    expect(qa.googleRequests().filter(r => r.method === 'DELETE' && r.url.includes(booking.eventId)).length, 'one calendar removal').toBe(1);
  });
});

test('payments: simultaneous claims and confirmations change a charge once', async ({ qa }) => {
  const created = await qa.request('/api/payments', { method: 'POST', json: {
    studentCode: qa.learner.code, date: '2026-11-15', kind: 'single', amountAgorot: 13000 } });
  expect(created.status, await created.clone().text()).toBe(200);
  const { id } = await created.json();
  const charge = () => qa.row('SELECT status, claimed_at FROM payments WHERE id = ?', id);
  const events = status => qa.row('SELECT count(*) n FROM payment_events WHERE payment_id = ? AND to_status = ?', id, status).n;

  // The family reports the payment twice at once: one claim is recorded.
  const claim = () => qa.request('/api/payments/claim', { method: 'POST', cookie: qa.cookies.parent, json: { id } });
  const claims = await Promise.all([claim(), claim()]);
  expect(claims.map(r => r.status)).toEqual([200, 200]);
  expect((await Promise.all(claims.map(r => r.json()))).map(b => b.result).sort()).toEqual(['already_claimed', 'claimed']);
  expect(charge()).toMatchObject({ status: 'owed', claimed_at: expect.any(String) });

  // The tutor confirms it twice at once: the charge is paid once.
  const mark = () => qa.request('/api/payments/mark', { method: 'POST', json: { ids: [id], status: 'paid' } });
  const marks = await Promise.all([mark(), mark()]);
  expect(marks.every(r => r.status === 200), 'both confirmations answer').toBe(true);
  expect(charge()).toMatchObject({ status: 'paid', claimed_at: null });
  expect(events('paid'), 'one paid event').toBe(1);

  // A claim on a paid charge records nothing new.
  expect(await (await claim()).json()).toEqual({ result: 'already_paid' });
  expect(events('paid')).toBe(1);
});

test('learning: a report form whose script never loads tells the tutor to refresh', async ({ qa }) => {
  const db = new DatabaseSync(qa.dbPath);
  let booking;
  try {
    booking = db.prepare('SELECT id FROM bookings_v2 WHERE student_id = ?').get(qa.learner.studentId).id;
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    db.prepare('UPDATE bookings_v2 SET start = ?, end = ? WHERE id = ?').run(yesterday, yesterday, booking);
  } finally { db.close(); }
  const notice = page => page.getByRole('status').filter({ hasText: 'הדף עדיין נטען' });

  // The page's scripts fail: the locked form explains itself after a few seconds.
  const broken = await qa.page('tutor');
  await broken.route(/\/_next\/static\/.+\.js(?:\?|$)/, route => route.abort());
  await broken.goto(`/app/report/${booking}`);
  await expect(broken.getByRole('button', { name: 'שליחת הדיווח', exact: true })).toBeDisabled();
  await expect(notice(broken)).toBeVisible({ timeout: 15_000 });
  expect(await fits(broken)).toBe(true);
  await qa.evidence(broken, 'report-script-failed');

  // A normal load hydrates and removes the notice.
  const working = await qa.page('tutor');
  await working.goto(`/app/report/${booking}`);
  await expect(working.getByRole('main')).toBeVisible();
  await expect(notice(working)).toHaveCount(0);
});
