#!/usr/bin/env node
/**
 * Fulfil a family's request to delete a file they attached to a booking, after
 * the file itself is deleted in Drive: clears its `booking_files` row, so no
 * tutor page, email or brief keeps a dead link. Imports nothing from src/, so
 * it can run inside the production container (piped to `node -`, as vision-metrics.mjs).
 *
 *   node scripts/clear-booking-file.mjs <Drive link or file id>          # shows the row, changes nothing
 *   node scripts/clear-booking-file.mjs <Drive link or file id> --yes    # clears it
 *
 * DATA_DIR/results.db, or DB_PATH. Delete the file in Drive first, and empty it
 * from the trash (Drive keeps a trashed file for 30 days).
 */
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const [target, ...flags] = process.argv.slice(2);
const id = target?.match(/\/d\/([\w-]+)/)?.[1] ?? target;
if (!id || !/^[\w-]{10,}$/.test(id)) { console.error('Usage: clear-booking-file.mjs <Drive link or file id> [--yes]'); process.exit(2); }
const db = new DatabaseSync(process.env.DB_PATH || join(process.env.DATA_DIR ?? './data', 'results.db'));
const row = db.prepare(`SELECT f.file_id, f.name, f.state, s.name AS student, b.start FROM booking_files f
  JOIN students_v2 s ON s.id = f.student_id JOIN bookings_v2 b ON b.id = f.booking_id WHERE f.file_id = ?`).get(id);
if (!row) { console.error(`No booking file ${id}.`); process.exit(1); }
console.log(`${row.name} (${row.state}), ${row.student}, booking ${row.start}`);
if (!flags.includes('--yes')) { console.log('Not cleared. Run again with --yes once the file is deleted in Drive.'); process.exit(0); }
db.prepare('DELETE FROM booking_files WHERE file_id = ?').run(id);
console.log('Cleared.');
