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

test('buildIssue keeps mentions and phone numbers out of the page line', () => {
  const { body } = F.buildIssue('hi', '/@octocat/0521234567');
  assert.ok(!body.includes('@octocat'));
  assert.ok(!body.includes('0521234567'));
});
