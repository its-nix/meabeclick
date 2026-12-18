import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { startServer, login, familySession } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

const markup = html => html.replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
const next = process.env.MEABECLICK_TEST_RUNTIME === 'next';
const privatePage = ({ headers }) => {
  const directives = headers.get('cache-control')?.split(/,\s*/) ?? [];
  assert.ok(directives.includes('private') && directives.includes('no-store'));
};
const book = (baseUrl, day, name, email) => fetch(baseUrl + '/api/book', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name, subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567', email,
    durationMin: 45, mode: 'online', ...bookableSlot({ day, hour: 10, minutes: 45 }) }),
}).then(r => r.json());

test('overview is a linked student table; guarded detail keeps only the selected student tools', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const first = await book(baseUrl, 1, 'Workspace Student A', 'workspace-a@example.test');
    const second = await book(baseUrl, 2, 'Workspace Student B', 'workspace-b@example.test');
    const admin = await login(baseUrl);
    const headers = { Cookie: admin };
    const overview = await fetch(baseUrl + '/app/dashboard', { headers });
    assert.equal(overview.status, 200);
    privatePage(overview);
    const overviewMarkup = markup(await overview.text());
    assert.match(overviewMarkup, /class="roster-table /);
    assert.ok(overviewMarkup.includes(`/app/students/${first.portal.code}`));
    assert.ok(overviewMarkup.includes(`/app/students/${second.portal.code}`));
    assert.doesNotMatch(overviewMarkup, /class="student-card|id="hw-results"|id="lessons-list"|>(?:כניסה לפורטל|כניסה לדף האישי)</);

    const path = `/app/students/${first.portal.code}`;
    const family = await familySession(first.portal.link);
    for (const [student, marker] of [[first, 'A'], [second, 'B']]) {
      const code = student.portal.code;
      const write = (url, data) => fetch(baseUrl + url, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      const charge = await write('/api/payments', {
        studentCode: code, amountAgorot: 12000, date: '2028-01-10', note: 'Workspace payment ' + marker,
      });
      const homework = await write(`/api/students/${code}/activity`, { kind: 'homework', task: 'Workspace task ' + marker });
      assert.equal(charge.status, 200);
      assert.equal(homework.status, 200);
      const plan = await write('/api/plans', {
        code, subject: 'מתמטיקה', templateId: marker === 'A' ? 'math-5u' : 'math-8', goal: 'Workspace plan ' + marker,
      });
      assert.equal(plan.status, 200);
    }
    const sections = next ? [
      ['', /<h2\b[^>]*>השיעור הבא<\/h2>/],
      ['learning-plan', /<h2\b[^>]*>תכנית למידה<\/h2>/],
      ['payments', /<h2\b[^>]*>תשלומים<\/h2>/],
      ['homework', /<h2\b[^>]*>שיעורי בית<\/h2>/],
      ['profile', /<h2\b[^>]*>פרופיל<\/h2>/],
    ] : [['', /class="student-card/]];
    for (const [tab, section] of sections) {
      const url = path + (tab ? '?tab=' + tab : '');
      for (const Cookie of ['', family]) {
        const denied = await fetch(baseUrl + url, { headers: { Cookie }, redirect: 'manual' });
        assert.equal(denied.status, next ? 307 : 302);
        assert.equal(denied.headers.get('location'), '/login?next=' + encodeURIComponent(url));
        assert.doesNotMatch(await denied.text(), /workspace-[ab]@example\.test/);
      }
      const detail = await fetch(baseUrl + url, { headers });
      assert.equal(detail.status, 200, tab || 'overview');
      privatePage(detail);
      const html = await detail.text();
      const rendered = markup(html);
      assert.match(rendered, section);
      assert.match(rendered, /Workspace Student A/);
      if (!next || tab === 'profile') assert.match(rendered, /workspace-a@example\.test/);
      if (tab === 'learning-plan') assert.match(rendered, /חשבון דיפרנציאלי/);
      assert.doesNotMatch(html, /Workspace (?:Student|payment|task|plan) B|workspace-b@example\.test/);
      assert.doesNotMatch(html, /תחום אי הוודאות/);
      assert.ok(!html.includes(second.portal.code), `second student's code on ${tab || 'overview'}`);
    }
    if (next) {
      const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
      const executablePath = process.env.CHROME_BIN ?? (existsSync(localChrome) ? localChrome : undefined);
      const browser = await chromium.launch({ executablePath });
      try {
        const [name, value] = admin.split('=');
        const context = await browser.newContext();
        await context.addCookies([{ name, value, url: baseUrl }]);
        const page = await context.newPage();
        for (const [tab, marker] of [['payments', 'payment'], ['homework', 'task']]) {
          await page.goto(baseUrl + path + '?tab=' + tab);
          await page.getByText('Workspace ' + marker + ' A', { exact: true }).waitFor({ timeout: 10_000 });
          assert.equal(await page.getByText('Workspace ' + marker + ' B', { exact: true }).count(), 0);
        }
      } finally {
        await browser.close();
      }
    }
    for (const api of [`/api/payments?student=${first.portal.code}`, `/api/students/${first.portal.code}/activity`]) {
      for (const Cookie of ['', family]) {
        assert.equal((await fetch(baseUrl + api, { headers: { Cookie } })).status, 401);
      }
      const data = await fetch(baseUrl + api, { headers });
      assert.equal(data.status, 200);
      const json = await data.text();
      assert.match(json, /Workspace (payment|task) A/);
      assert.doesNotMatch(json, /Workspace (payment|task) B/);
    }
    assert.equal((await fetch(baseUrl + '/app/students/unknown-code', { headers })).status, 404);
  } finally { await stop(); }
});

