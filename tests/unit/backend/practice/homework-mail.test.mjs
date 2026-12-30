// Approving homework tells the family by email, once per address on the student.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addStudentEmail } from '../../../../frontend/lib/server/accounts.ts';
import { redeemLink } from '../../../../frontend/lib/server/auth/links.ts';
import { jobsByKey } from '../../../../frontend/lib/server/jobs/queue.ts';
import { runDueJobs } from '../../../../frontend/lib/server/jobs/runner.ts';
import { homeworkMailHandler } from '../../../../frontend/lib/server/practice/homework-mail.ts';
import { JOB_FAILED_TEXT } from '../../../../frontend/lib/server/review/list.ts';
import { now } from '../tutor/loop-fixture.mjs';
import { approvedHomework, homeworkDraft } from './setup.mjs';

const run = (s, mailer) => runDueJobs({ db: s.db, now: () => now, log: () => {}, handlers: { 'homework.mail': homeworkMailHandler({ mailer: () => mailer, siteUrl: 'https://site.test' }) } });
const box = () => { const sent = []; return { sent, send: async m => { sent.push(m); } }; };
const emails = s => s.db.prepare('SELECT email FROM student_emails WHERE student_id = ? ORDER BY id').all(s.studentId).map(r => r.email);

test('a draft mails nobody; its approval mails every address on the student, each with its own way in', async () => {
  const draft = await homeworkDraft();
  assert.equal(jobsByKey(draft.db, 'homework:').length, 0);

  const s = await approvedHomework({ before: s => addStudentEmail(s.db, s.studentId, 'kid@example.com', now.toISOString()) });
  const mail = box();
  await run(s, mail);
  await run(s, mail);
  assert.deepEqual(mail.sent.map(m => m.to), emails(s));
  assert.equal(mail.sent.length, 2);
  for (const m of mail.sent) {
    assert.equal(m.subject, 'שיעורי הבית של Test מחכים בדף האישי');
    const token = m.text.match(/https:\/\/site\.test\/signin\/link\?t=(\S+)/)[1];
    assert.deepEqual(redeemLink(s.db, token, now), { email: m.to, studentId: s.studentId });
    assert.ok(m.html.includes(`href="https://site.test/signin/link?t=${token}"`));
  }
});

test('homework already sent for checking is not announced', async () => {
  const s = await approvedHomework();
  s.db.prepare("UPDATE assignments SET status = 'submitted' WHERE id = ?").run(s.assignmentId);
  const mail = box();
  await run(s, mail);
  assert.equal(mail.sent.length, 0);
});

test('a mail failure is retried and, in the end, shown to the tutor', async () => {
  const s = await approvedHomework();
  await run(s, null);
  const [job] = jobsByKey(s.db, 'homework:');
  assert.deepEqual([job.state, job.lastError, job.studentId], ['queued', 'mail-unavailable', s.studentId]);
  assert.ok(!JSON.stringify(job.payload).includes('@'));
  assert.equal(JOB_FAILED_TEXT['homework.mail'], 'המייל למשפחה על שיעורי הבית לא נשלח. שיעורי הבית כן מופיעים בדף האישי.');
});
