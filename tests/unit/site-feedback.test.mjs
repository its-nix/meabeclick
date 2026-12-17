/**
 * Pure side of the site feedback form: validation, PII redaction and the
 * GitHub issue builder. The repo is public, so these tests pin what must
 * never reach an issue: contact details, mentions, issue links, and text
 * that escapes the code fence.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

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
  assert.ok(body.includes(F.REDACTED));
});

test('buildIssue puts a hostile page only inside a code fence', () => {
  const pages = [
    '/ https://github.com/its-nix/meabeclick/issues/1',
    '/[x](https://evil.example)',
    '/<img src=x>',
    '/GH-12 @octocat',
    '/```\n# injected\n```',
  ];
  for (const page of pages) {
    const { body } = F.buildIssue('hi', page);
    // Everything outside the fenced blocks must be our own static label.
    const outside = body
      .replace(/(`{3,})\n[\s\S]*?\n\1/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    assert.equal(outside, 'עמוד:', `page ${JSON.stringify(page)} leaked outside fence: ${body}`);
  }
});

test('buildIssue caps the page at 200 characters on one line', () => {
  const { body } = F.buildIssue('hi', '/' + 'a'.repeat(500));
  assert.ok(!body.includes('a'.repeat(201)));
  assert.ok(body.includes('a'.repeat(199)));
  const v = F.validateFeedback({ message: 'hi', page: '/' + 'a'.repeat(500) });
  assert.equal(v.page.length, 200);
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
