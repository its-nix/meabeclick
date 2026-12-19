// The post-release smoke test's helper (runbook section C). Run inside the app container.
//   node scripts/backend/smoke.mjs seed --email <e> --tutor <tutorEmail> [--phone <p>]
//     creates the smoke student (בדיקה מערכת, grade 8, payer <e>, that tutor) and a 45-minute online lesson that
//     started one minute ago, with no calendar write; prints "student <id> booking <id>".
//   node scripts/backend/smoke.mjs cancel-booking <id>
//     cancels it as its own tutor (plan 6's cancelBooking, no calendar call: the runbook deletes any event by hand);
//     prints "cancelled <id>", or exits 1 with "not cancelled <id>".
// Neither prints an email. The database is MEABECLICK_DB_PATH, else <DATA_DIR or ./data>/meabeclick.db.
import { database } from '../../frontend/lib/server/db.ts';
import { masterTree } from '../../frontend/lib/server/master.ts';
import { AccountError, activeTutorByEmail, activeTutorById, createStudent } from '../../frontend/lib/server/accounts.ts';
import { insertBooking } from '../../frontend/lib/server/booking/store.ts';
import { cancelBooking } from '../../frontend/lib/server/booking/cancel.ts';

const USAGE = [
  'usage: node scripts/backend/smoke.mjs seed --email <e> --tutor <tutorEmail> [--phone <p>]',
  '       node scripts/backend/smoke.mjs cancel-booking <id>',
].join('\n');
const usage = () => { console.error(USAGE); process.exit(1); };
const fail = msg => { console.error(msg); process.exit(1); };

function flags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!/^--(email|tutor|phone)$/.test(argv[i]) || argv[i + 1] === undefined) return null;
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'seed') {
  const f = flags(rest);
  if (!f || !f.email || !f.tutor) usage();
  const db = database();
  const tutor = activeTutorByEmail(db, f.tutor);
  if (!tutor) fail('no active tutor with that email');
  const now = new Date();
  try {
    const studentId = createStudent(db, { firstName: 'בדיקה', lastName: 'מערכת', grade: 8, levels: [], tutorId: tutor.id, payerEmail: f.email },
      masterTree(), now.toISOString());
    const start = new Date(now.getTime() - 60_000);
    const { bookingId } = insertBooking(db, {
      studentId, tutorId: tutor.id, start: start.toISOString(), end: new Date(start.getTime() + 45 * 60_000).toISOString(), minutes: 45,
      mode: 'online', topicKey: null, topicOther: null, note: 'בדיקת מערכת', phone: (f.phone ?? '').trim(),
      contactEmail: db.prepare('SELECT email FROM student_emails WHERE student_id = ? AND is_payer = 1').get(studentId).email,
    }, now);
    console.log(`student ${studentId} booking ${bookingId}`);
  } catch (err) {
    fail(err instanceof AccountError ? `refused: ${err.code}` : 'seed failed');
  }
} else if (command === 'cancel-booking') {
  if (rest.length !== 1 || !/^\d+$/.test(rest[0])) usage();
  const id = Number(rest[0]);
  const db = database();
  const row = db.prepare('SELECT tutor_id FROM bookings WHERE id = ?').get(id);
  const tutor = row ? activeTutorById(db, Number(row.tutor_id)) : null;
  const out = tutor ? await cancelBooking({ db, now: () => new Date(), calendarCancel: null }, tutor, id) : { result: 'not-found' };
  if (out.result !== 'cancelled') fail(`not cancelled ${id}`);
  console.log(`cancelled ${id}`);
} else usage();
