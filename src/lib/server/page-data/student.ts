import type { StudentBoard } from '$lib/family-frontend.ts';
/**
 * The student board's guard.
 *
 * Reached two ways, both of which arrive here already holding a session:
 * a child tapping the link their parent forwarded, or a parent opening
 * their own child's board from the parent view. There is no gate to render, because there is no secret to ask for.
 *
 * What this replaces: the page read a code from `?s=` or localStorage and a
 * pin from `student_pin_<code>`, then asked for the pin when either was
 * missing — enforcing `צריך 4 ספרות`, a rule left over from the original
 * 4-digit PIN model that the password migration never removed. A family
 * whose password was not four digits was told to enter digits they had
 * never been asked for.
 */
import { redirect } from '$server/runtime-responses.ts';
import { resolveFamilyAccess, studentInScope, defaultStudent } from '$server/family.ts';
import { googleEnabled, hasGoogleIdentity } from '$server/google-login.ts';
import { nativeHomeworkIds, studentHomeworkLinks } from '$server/native-learning/homework-share.ts';
import { studentAssistantEnabled } from '$server/student-assistant.ts';
import type { RequestEvent } from '$server/runtime-responses.ts';

export const load = ({ locals, url, setHeaders }: Pick<RequestEvent, 'locals' | 'url' | 'setHeaders'>): StudentBoard => {
  const access = locals.family ? resolveFamilyAccess(locals.family) : null;
  if (!access) redirect(303, '/portal');

  const requested = url.searchParams.get('s');
  const student = (requested ? studentInScope(access, requested) : null) ?? defaultStudent(access);

  /* Asking for a student this session cannot reach — a sibling, or another
     family's child — is answered the same way as asking for nothing:
     whatever they are entitled to. A denial page would confirm that the
     code they tried names a real student. */
  if (!student) redirect(303, access.canSeeParentView ? '/app/parent' : '/portal');
  if (student.code !== requested) redirect(303, `/app/student?s=${encodeURIComponent(student.code)}`);

  const nativeHomework=studentHomeworkLinks(access, student.id);
  if(nativeHomework.length)setHeaders({'cache-control':'private, no-store'});
  return {
    nativeHomework,
    /** Homework rows that are a native Doc: shown through the Doc card, not as a written task. */
    nativeHomeworkIds: nativeHomeworkIds(student.id),
    googleEnabled: googleEnabled(),
    googleLinked: hasGoogleIdentity(access.identity),
    studentId: student.id,
    code: student.code,
    /** Whether to offer a way back to the parent view — a child's session
     *  has nowhere to go back to. */
    canSeeParentView: access.canSeeParentView,
    isSelf: access.isSelf,
    assistantEnabled: studentAssistantEnabled(),
  };
};
