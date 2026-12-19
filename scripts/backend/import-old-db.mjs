// The one-time import of the old database into the new one (runbook steps A9 and B6). Run inside the app container.
// Usage: node scripts/backend/import-old-db.mjs --from <old.db> [--fixes <file>] [--dry-run]
// The target is MEABECLICK_DB_PATH, else <DATA_DIR or ./data>/meabeclick.db. The source is opened read-only.
// Prints the report as JSON: counts, numeric ids and codes only. Exit 0 written or a clean dry run, 2 blocking
// problems (nothing written), 1 an error. Errors never echo source data or paths.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { database } from '../../frontend/lib/server/db.ts';
import { masterTree } from '../../frontend/lib/server/master.ts';
import { AccountError } from '../../frontend/lib/server/accounts.ts';
import { importOldDatabase } from '../../frontend/lib/server/import/import.ts';

const USAGE = 'usage: node scripts/backend/import-old-db.mjs --from <old.db> [--fixes <file>] [--dry-run]';

function parse(argv) {
  const out = { from: null, fixes: null, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if ((a === '--from' || a === '--fixes') && argv[i + 1] !== undefined) out[a.slice(2)] = argv[++i];
    else return null;
  }
  return out;
}

const fail = message => { console.error(`import failed: ${message}`); process.exit(1); };

const args = parse(process.argv.slice(2));
if (args?.help) { console.log(USAGE); process.exit(0); }
if (!args || !args.from) { console.error(USAGE); process.exit(1); }

let fixes = {};
if (args.fixes) {
  try { fixes = JSON.parse(readFileSync(args.fixes, 'utf8')); } catch { fail('cannot read the fixes file as JSON'); }
  if (!fixes || typeof fixes !== 'object' || Array.isArray(fixes)) fail('the fixes file must hold one JSON object');
}

let old;
try { old = new DatabaseSync(args.from, { readOnly: true }); old.prepare('SELECT 1 FROM students_v2 LIMIT 1').get(); }
catch { fail('cannot open the old database read-only'); }

let report;
try {
  report = importOldDatabase(old, database(), masterTree(), { fixes, now: new Date(), dryRun: args.dryRun });
} catch (err) {
  // Our own messages hold only codes and numeric ids; anything else (an SQLite message) may quote data.
  const msg = err instanceof AccountError ? `refused: ${err.code}`
    : err instanceof Error && /^(target is not empty|the owed amounts do not add up|no owner to import|bad time in [a-z ]+\d+|payment \d+ has (a bad date|an unknown kind)|the fix for student \d+ names a tutor who is not imported|the fix for tutor \d+ has an unknown role)$/.test(err.message)
      ? err.message : 'unexpected error (details withheld: they may hold personal data)';
  fail(msg);
}
console.log(JSON.stringify(report, null, 2));
process.exit(report.blocking.length ? 2 : 0);
