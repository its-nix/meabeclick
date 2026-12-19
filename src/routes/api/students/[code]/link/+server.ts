/**
 * The link the tutor hands a family, replacing "regenerate their password".
 *
 * What this replaces: `POST /api/students/:code/regenerate` minted a new
 * 4-digit password and showed it to the tutor so she could read it back
 * over WhatsApp. Every recovery was a manual step in her week, and the
 * thing she read out was a secret the family then had to keep.
 *
 * She now copies a link instead. Two of them, because they are for
 * different people: the account link opens the parent view of the whole
 * family, and the student link opens one child's own board.
 *
 * Issuance supersedes older unused credentials for the same account or
 * student scope. A new account link leaves established sessions active, so
 * helping a family does not sign out a device that is already using the
 * portal. A new student link ends that student's earlier sessions.
 */
import { json } from '$server/runtime-responses.ts';
import { canIssueStudentLink, scopedStudent } from '$server/tutor-scope.ts';
import { currentTutor, apiAuthDenied } from '$server/auth.ts';
import { inTransaction } from '$server/db.ts';
import { studentsForAccount, accountForStudent } from '$server/entities.ts';
import { issueAccountCredential, issueStudentCredentials } from '$server/access-credentials.ts';
import { readJson } from '$server/http.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const POST: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;

  const parsed = await readJson(event.request);
  return inTransaction(() => {
    const tutor = currentTutor(event.locals.tutor!);
    if (!tutor) return json({ error: 'unauthorized' }, { status: 401 });
    const student = scopedStudent(tutor, event.params.code);
    if (!student || !canIssueStudentLink(tutor, student.id)) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
    if (parsed instanceof Response) return parsed;

    const account = accountForStudent(student.id);
    if (!account) return json({ error: 'לתיק הזה אין חשבון משפחה, ולכן אי אפשר להכין קישור.' }, { status: 500 });

    const scope = (parsed as Record<string, unknown>)?.scope;

    if (scope === 'account') {
      if (tutor.role !== 'owner' && !studentsForAccount(account.id).every(s => canIssueStudentLink(tutor, s.id))) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
      // A tutor hands this one to the family they know, so it counts as the family's own.
      const credential = issueAccountCredential(account.id, { type: 'admin' }, { provesInbox: true });
      return json({
        scope,
        accountName: account.name,
        link: credential.link,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (scope !== 'student') {
      return json({ error: 'סוג הקישור לא תקין. רעננו את הדף ונסו שוב.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }

    const credential = issueStudentCredentials(student.id, { type: 'admin' });

    return json({
      scope,
      name: student.name,
      link: credential.link,
    }, { headers: { 'Cache-Control': 'no-store' } });
  });
};
