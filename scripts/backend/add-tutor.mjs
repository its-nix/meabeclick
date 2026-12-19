// Adds a tutor to the new backend's database (the sign-in allow-list).
// Usage: node scripts/backend/add-tutor.mjs <email> <name> <owner|tutor>
// The database is MEABECLICK_DB_PATH, else <DATA_DIR or ./data>/meabeclick.db.
import { database } from '../../frontend/lib/server/db.ts';
import { addTutor, AccountError } from '../../frontend/lib/server/accounts.ts';

const [email, name, role] = process.argv.slice(2);
if (!email || !name || (role !== 'owner' && role !== 'tutor')) {
  console.error('usage: node scripts/backend/add-tutor.mjs <email> <name> <owner|tutor>');
  process.exit(2);
}
try {
  const db = database();
  const id = addTutor(db, { email, name, role }, new Date().toISOString());
  const row = db.prepare('SELECT email FROM tutors WHERE id = ?').get(id);
  console.log(`tutor ${id} ${row.email}`);
} catch (err) {
  console.error(err instanceof AccountError ? `refused: ${err.code}` : String(err));
  process.exit(1);
}
