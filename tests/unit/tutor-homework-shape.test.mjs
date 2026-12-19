/**
 * The tutor's homework checkbox, broken since #92.
 *
 * #92 split "done" into two stages — submitted, then graded — and changed
 * the activity route to send `submitted`/`graded` and to accept only
 * `{ submitted }` or `{ grade }` on PATCH. The dashboard kept its own copy
 * of the old shape, `{ done: boolean }`: every task rendered unticked,
 * every card counted every task as pending, and ticking one PATCHed
 * `{ done }`, which the route answers with 400 and the page shows as
 * «לא ניתן לעדכן את שיעורי הבית». The same shape declared twice, again —
 * so it is declared once now, in $lib, and both sides import it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (f) => readFileSync(join(process.cwd(), f), 'utf8');
const route = read('src/routes/api/students/[code]/activity/+server.ts');
// The tutor's homework list lives in the student record in the Next.js app.
const record = read('frontend/app/app/students/[code]/record-activity.tsx');

test('the shape is declared once and the route uses it', () => {
  assert.match(read('src/lib/tutor-homework.ts'), /export interface TutorHomework/);
  assert.match(route, /import type \{ TutorHomework \} from '\$lib\/tutor-homework\.ts'/);
  assert.doesNotMatch(record, /interface HomeworkRec/);
});

test('nothing reads a `done` field the server never sends', () => {
  assert.doesNotMatch(record, /\bhw\.done\b|\bh\.done\b/);
});
