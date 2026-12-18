/**
 * Pure side of the site feedback form: validation, PII redaction and the
 * GitHub issue builder. The repo is public, so these tests pin what must
 * never reach an issue: contact details, mentions, issue links, and text
 * that escapes the code fence.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// site-feedback.ts imports marketing.ts, which opens the database: use a
// throwaway one, never the default file.
process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'site-feedback-pure-')), 'results.db');

const F = await import('../../src/lib/server/site-feedback.ts');

test('redactPii removes phone numbers written in common formats', () => {
  for (const input of ['התקשרו 052-123 4567 או 0521234567', '+972 52 123 4567']) {
    const out = F.redactPii(input);
    assert.doesNotMatch(out, /\d{7,}/);
    assert.doesNotMatch(out.replace(/\D/g, ''), /\d{7,}/);
    assert.ok(out.includes(F.REDACTED), out);
  }
});

test('redactPii removes emails and leaves ordinary text alone', () => {
  assert.equal(F.redactPii('a.b@gmail.com'), F.REDACTED);
  assert.equal(F.redactPii('כתבו לי ב-a.b@gmail.com תודה'), `כתבו לי ב-${F.REDACTED} תודה`);
  assert.equal(F.redactPii('כיתה ח׳ ו-3 תרגילים'), 'כיתה ח׳ ו-3 תרגילים');
});

test('validateFeedback rejects empty, non-string, null and oversize messages', () => {
  assert.deepEqual(F.validateFeedback({ message: '  ' }), { ok: false });
  assert.deepEqual(F.validateFeedback({ message: 5 }), { ok: false });
  assert.deepEqual(F.validateFeedback(null), { ok: false });
  assert.deepEqual(F.validateFeedback({ message: 'x'.repeat(F.MESSAGE_MAX + 1) }), { ok: false });
  assert.equal(F.validateFeedback({ message: 'x'.repeat(F.MESSAGE_MAX) }).ok, true);
});

test('validateFeedback trims the message and sanitizes the page', () => {
  assert.deepEqual(F.validateFeedback({ message: ' היי ', page: '/booking?x=1' }), {
    ok: true,
    message: 'היי',
    page: '/booking',
  });
  assert.deepEqual(F.validateFeedback({ message: 'היי', page: 'https://evil.example' }), {
    ok: true,
    message: 'היי',
    page: null,
  });
  assert.deepEqual(F.validateFeedback({ message: 'היי', page: 7 }), {
    ok: true,
    message: 'היי',
    page: null,
  });
});

test('buildIssue labels, titles and fences the message without mentions or links', () => {
  const issue = F.buildIssue('שלום @octocat #12\nשורה שנייה', '/booking');
  assert.deepEqual(issue.labels, ['site-feedback']);
  assert.equal(issue.title, 'שלום octocat 12');
  assert.ok(issue.title.length <= 80);
  assert.match(issue.body, /```\nשלום @octocat #12\nשורה שנייה\n```/);
  assert.ok(issue.body.includes('/booking'));
});

test('buildIssue cuts long titles to 80 characters', () => {
  assert.equal(F.buildIssue('א'.repeat(300), null).title.length, 80);
});

test('buildIssue never produces an empty title', () => {
  assert.ok(F.buildIssue('@@ ##', null).title.length > 0);
});

test('buildIssue opens a fence longer than any backtick run in the message', () => {
  const body = F.buildIssue('x ``` y ````` z', null).body;
  const opening = body.split('\n')[0].match(/^`+/)[0];
  assert.equal(opening.length, 6);
  assert.ok(body.endsWith(`\n${opening}`));
});

test('buildIssue uses a plain three-backtick fence when the message has none', () => {
  assert.ok(F.buildIssue('hello', null).body.startsWith('```\nhello\n```'));
});

test('buildIssue redacts phone numbers in title and body', () => {
  const issue = F.buildIssue('052-123-4567 hello', null);
  assert.ok(!issue.title.includes('052'));
  assert.ok(!issue.body.includes('052'));
});

test('buildIssue keeps phone numbers out of the page line', () => {
  const { body } = F.buildIssue('hi', '/student/0521234567');
  assert.ok(!body.includes('0521234567'));
  assert.doesNotMatch(body, /\d{4}/);
});

test('a page path is cut at the first segment that is not a fixed route name', () => {
  const cases = [
    ['/', '/'],
    ['/booking?x=1', '/booking'],
    ['/booking/questions/123', '/booking/questions'],
    ['/app/tutor-setup/Ab3dEf9Gh2JkLm', '/app/tutor-setup'],
    ['/app/tutor-setup/done', '/app/tutor-setup/done'],
    ['/app/plan/abc-def', '/app/plan'],
    ['/privacy/extra/words', '/privacy'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(F.validateFeedback({ message: 'x', page: input }).page, expected, input);
  }
  for (const input of ['/unknown', '/Ab3dEf9Gh2Jk', '/אחר', 'https://evil.example', '', 'booking']) {
    assert.equal(F.validateFeedback({ message: 'x', page: input }).page, null, input);
  }
});

test('a setup-link code in the page never reaches the stored page or the issue', () => {
  const secret = 'Zq8wK3mT7vB2nXc4';
  const v = F.validateFeedback({ message: 'x', page: `/app/tutor-setup/${secret}?code=${secret}` });
  assert.ok(v.ok);
  assert.equal(v.page, '/app/tutor-setup');
  // Rows saved by earlier code may still hold the long form: the issue builder cuts it too.
  const issue = F.buildIssue('x', `/app/tutor-setup/${secret}`);
  assert.ok(!issue.body.includes(secret));
  assert.ok(!issue.title.includes(secret));
  assert.ok(issue.body.includes('/app/tutor-setup'));
});

test('buildIssue publishes no hostile page text at all', () => {
  const pages = [
    '/ https://github.com/its-nix/meabeclick/issues/1',
    '/[x](https://evil.example)',
    '/<img src=x>',
    '/GH-12 @octocat',
    '/```\n# injected\n```',
  ];
  for (const page of pages) {
    const { body } = F.buildIssue('hi', page);
    assert.ok(!body.includes('עמוד:'), `page ${JSON.stringify(page)} produced a page block: ${body}`);
    assert.doesNotMatch(body, /evil|octocat|GH-12|injected|github\.com/);
    // Only the message fence remains.
    assert.equal(body.replace(/(`{3,})\n[\s\S]*?\n\1/g, '').trim(), '');
  }
});

test('buildIssue puts an allowed page only inside a code fence', () => {
  const { body } = F.buildIssue('hi', '/booking');
  const outside = body.replace(/(`{3,})\n[\s\S]*?\n\1/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(outside, 'עמוד:');
});

test('a page of repeated route names is capped at 200 characters on one line', () => {
  const page = '/' + 'app/'.repeat(300);
  const v = F.validateFeedback({ message: 'hi', page });
  assert.ok(v.ok);
  assert.ok(Array.from(v.page).length <= 200);
  assert.doesNotMatch(v.page, /\n/);
  const { body } = F.buildIssue('hi', page);
  assert.ok(!body.includes('app/'.repeat(60)));
});

test('huge input is refused or cut before any expensive work', () => {
  const t0 = Date.now();
  assert.equal(F.validateFeedback({ message: 'a'.repeat(500_000) }).ok, false);
  const longPage = F.validateFeedback({ message: 'x', page: '/' + 'a'.repeat(500_000) });
  assert.ok(longPage.ok);
  assert.equal(longPage.page, null);
  const dense = F.validateFeedback({ message: 'a'.repeat(F.MESSAGE_MAX) });
  assert.ok(dense.ok);
  F.buildIssue(dense.message, null);
  F.buildIssue('x'.repeat(F.MESSAGE_MAX), '/' + 'a'.repeat(100_000));
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
});

test('redactPii catches internationalised email domains and full-width phone punctuation', () => {
  for (const input of ['alice@bücher.example', 'דוד@דוגמה.ישראל', '052（123）4567', '０５２－１２３－４５６７', '052．123．4567']) {
    const out = F.redactPii(`צרו קשר: ${input} תודה`);
    assert.ok(out.includes(F.REDACTED), `${input} -> ${out}`);
    assert.doesNotMatch(out, /bücher|דוגמה|123|１２３/);
    const issue = F.buildIssue(`${input} שלום`, null);
    assert.doesNotMatch(issue.title + issue.body, /bücher|דוגמה|123|１２３/, input);
  }
});

test('redactPii catches phones written with RTL marks and typographic dashes', () => {
  const cases = [
    '052\u200F-123-4567', // right-to-left mark
    '052\u2013123\u20134567', // en dash, em dash
    '052\u05BE123\u05BE4567', // Hebrew maqaf
    '052\u2011123\u20114567', // non-breaking hyphen
    '\u0660\u0665\u0662\u0661\u0662\u0663\u0664\u0665\u0666\u0667', // Arabic-Indic digits
    '\uFF10\uFF15\uFF12\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16\uFF17', // full-width digits
  ];
  for (const input of cases) {
    assert.equal(F.redactPii(input), F.REDACTED, JSON.stringify(input));
  }
});

test('redactPii catches emails with a Hebrew local part or an apostrophe', () => {
  assert.equal(F.redactPii('דוד@gmail.com'), F.REDACTED);
  assert.equal(F.redactPii('שלחו ל-דוד.כהן@gmail.com תודה'), `שלחו ל-${F.REDACTED} תודה`);
  assert.equal(F.redactPii("o'brien@x.com"), F.REDACTED);
  assert.equal(F.redactPii('כתבו ב-a.b@gmail.com'), `כתבו ב-${F.REDACTED}`);
});

test('redactPii keeps dotted dates but still removes dotted phone numbers', () => {
  assert.equal(F.redactPii('זה קרה ב-17.12.2026 בבוקר'), 'זה קרה ב-17.12.2026 בבוקר');
  assert.equal(F.redactPii('ב-5.1.27'), 'ב-5.1.27');
  assert.doesNotMatch(F.redactPii('052.123.4567'), /\d{3}/);
  assert.doesNotMatch(F.redactPii('05.21.23.4567'), /\d{4}/);
  assert.ok(F.redactPii('052.123.4567').includes(F.REDACTED));
});

test('redactPii catches phones split by zero-width characters or a full-width hyphen', () => {
  for (const sep of ['​', '‌', '‍', '⁠', '﻿', '－']) {
    const out = F.redactPii(`052${sep}123${sep}4567`);
    assert.ok(out.includes(F.REDACTED), `separator U+${sep.codePointAt(0).toString(16)}`);
    assert.doesNotMatch(out, /\d{3}/);
  }
});

test('redactPii catches an email whose local part is quoted', () => {
  const out = F.redactPii('כתבו ל-"דוד כהן"@example.com בבקשה');
  assert.doesNotMatch(out, /example\.com|@/);
  assert.ok(out.includes(F.REDACTED));
  assert.ok(out.startsWith('כתבו ל-'));
});

test('validateFeedback counts characters, so an emoji is one, not two', () => {
  assert.equal(F.validateFeedback({ message: '😀'.repeat(F.MESSAGE_MAX) }).ok, true);
  assert.equal(F.validateFeedback({ message: '😀'.repeat(F.MESSAGE_MAX + 1) }).ok, false);
  assert.equal(F.validateFeedback({ message: 'א'.repeat(F.MESSAGE_MAX + 1) }).ok, false);
});

test('a time after a dotted date keeps both, while a phone beside a date is still removed', () => {
  assert.equal(F.redactPii('ב-17.12.2026 10:30 בבוקר'), 'ב-17.12.2026 10:30 בבוקר');
  assert.equal(F.redactPii('17.12.2026 בשעה 10:30'), '17.12.2026 בשעה 10:30');
  const both = F.redactPii('ב-17.12.2026 התקשרו 052-123-4567');
  assert.ok(both.includes('17.12.2026'));
  assert.doesNotMatch(both, /4567|123/);
  // A phone written with dots is not mistaken for a date.
  assert.doesNotMatch(F.redactPii('05.21.23.45.67'), /\d{4}/);
  assert.doesNotMatch(F.redactPii('052.12.2026'), /2026/);
});

test('the page normaliser is idempotent and cuts only at segment boundaries', () => {
  const page = '/' + 'app/'.repeat(49) + 'privacy';
  const once = F.publicPagePath(page);
  assert.ok(once.length <= 200);
  assert.ok(/(app\/)*app$/.test(once.slice(1)), `no partial segment: ${once.slice(-12)}`);
  assert.equal(F.publicPagePath(once), once);
  const stored = F.validateFeedback({ message: 'x', page }).page;
  assert.equal(stored, once);
  // What is stored is exactly what the issue shows.
  assert.ok(F.buildIssue('x', stored).body.includes(`\n${stored}\n`));
  for (const input of ['/', '/booking', '/app/tutor-setup/abc', '/unknown']) {
    const n = F.publicPagePath(input);
    assert.equal(n === null ? null : F.publicPagePath(n), n);
  }
});

test('look-alike characters cannot hide an email or phone in the public copy', () => {
  for (const input of ['parent@example．com', 'ｐａｒｅｎｔ＠example.com', 'parent@bu\u0308cher.example']) {
    const issue = F.buildIssue(`צרו קשר ${input} תודה`, null);
    assert.doesNotMatch(issue.title + issue.body, /parent|ｐａｒｅｎｔ|example|cher/i, input);
    assert.ok(issue.body.includes(F.REDACTED), input);
  }
});

test('a pasted invitation, setup link or other secret never reaches the issue title or body', () => {
  const secret = 'Qx7Lm2Vt9Rb4Nw8Kc3Hd6Fj1Ps5Zg0Ya2Ue4Io7Tq9';
  const inputs = [
    `הקישור לא עובד https://meabeclick.com/enter#${secret}`,
    `לא נפתח /enter#${secret}`,
    `${secret}`,
    `https://meabeclick.com/app/tutor-setup/${secret}`,
    `/app/tutor-setup/${secret}?x=1`,
    `meabeclick.com/enter#${secret} תודה`,
    `www.example.org/path?token=abc`,
  ];
  for (const input of inputs) {
    const issue = F.buildIssue(input, null);
    for (const part of [issue.title, issue.body]) {
      assert.ok(!part.includes(secret), `${input} -> ${part}`);
      assert.doesNotMatch(part, /\/enter|tutor-setup|https?:|www\./i, `${input} -> ${part}`);
    }
    assert.ok(issue.body.includes(F.REDACTED), input);
  }
  // Ordinary text is untouched.
  assert.equal(F.redactPii('הכפתור לא עובד בדף ההזמנה'), 'הכפתור לא עובד בדף ההזמנה');
});

test('only a valid, standalone date is kept: an invalid date or a phone with a date shape is removed', () => {
  assert.doesNotMatch(F.buildIssue('05.21.2345-67', null).body, /\d{4}|2345/);
  assert.doesNotMatch(F.buildIssue('05.12.2345-67', null).title, /67/);
  assert.doesNotMatch(F.redactPii('31.02.2345-6789'), /6789/);
  assert.equal(F.redactPii('ב-31.12.2026'), 'ב-31.12.2026');
  assert.equal(F.redactPii('ב-3.1.27 וב-17.12.2026 10:30'), 'ב-3.1.27 וב-17.12.2026 10:30');
});

test('invisible marks inside an address cannot hide it', () => {
  for (const mark of ['\u200F', '\u200E', '\u200B', '\u2066', '\uFEFF']) {
    const issue = F.buildIssue(`כתבו ל-parent@example${mark}.com או parent${mark}@example.com`, null);
    assert.doesNotMatch(issue.title + issue.body, /parent|example/, `U+${mark.codePointAt(0).toString(16)}`);
  }
});
