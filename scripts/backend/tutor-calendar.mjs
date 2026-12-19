// Sets a tutor's calendar settings in the new backend's database. The only
// way to set them until plan 6's calendar settings page.
// Usage: node scripts/backend/tutor-calendar.mjs <email> [--source hours|calendar]
//          [--calendar-id ID] [--busy-ics URL]... [--hours JSON] [--meet URL]
// --busy-ics replaces every busy address with the ones given.
// Busy-calendar addresses are secrets: this never prints one, only a count.
// The database is MEABECLICK_DB_PATH, else <DATA_DIR or ./data>/meabeclick.db.
import { database } from '../../frontend/lib/server/db.ts';
import { normalizeEmail } from '../../frontend/lib/server/accounts.ts';
import { readTutorCalendar, setTutorCalendar, bookableTutors } from '../../frontend/lib/server/booking/tutor-calendar.ts';

const USAGE = 'usage: node scripts/backend/tutor-calendar.mjs <email> [--source hours|calendar] [--calendar-id ID] [--busy-ics URL]... [--hours JSON] [--meet URL]';
const [rawEmail, ...rest] = process.argv.slice(2);
const email = rawEmail ? normalizeEmail(rawEmail) : null;
if (!email) { console.error(USAGE); process.exit(2); }

const patch = {};
const busy = [];
for (let i = 0; i < rest.length; i += 2) {
  const flag = rest[i];
  const value = rest[i + 1];
  if (value === undefined) { console.error(USAGE); process.exit(2); }
  if (flag === '--source') patch.availabilitySource = value;
  else if (flag === '--calendar-id') patch.calendarId = value;
  else if (flag === '--busy-ics') busy.push(value);
  else if (flag === '--meet') patch.meetUrl = value;
  else if (flag === '--hours') {
    try { patch.teachingHours = JSON.parse(value); } catch { console.error('refused: bad teachingHours'); process.exit(1); }
  } else { console.error(USAGE); process.exit(2); }
}
if (busy.length) patch.busyIcs = busy;

try {
  const db = database();
  const row = db.prepare('SELECT id FROM tutors WHERE email = ?').get(email);
  if (!row) { console.error('refused: no such tutor'); process.exit(1); }
  const id = Number(row.id);
  setTutorCalendar(db, id, patch);
  const s = readTutorCalendar(db, id);
  const bookable = bookableTutors(db).some(t => t.id === id);
  console.log(`tutor ${id}: source=${s.availabilitySource} calendar=${s.calendarId ? 'set' : 'none'} busy addresses=${s.busyIcs.length} meet=${s.meetUrl ? 'set' : 'none'} bookable=${bookable ? 'yes' : 'no'}`);
} catch (err) {
  // Errors from setTutorCalendar name the field, never its value.
  console.error(`refused: ${err instanceof Error ? err.message : 'error'}`);
  process.exit(1);
}
