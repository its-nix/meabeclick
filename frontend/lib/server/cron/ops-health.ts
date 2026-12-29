/**
 * The morning health check. It looks for the problems nobody would notice until a family did: a stale backup,
 * a broken Drive connection, no mail setup, and background jobs, calendar writes or family reminders that failed
 * in the last 48 hours. Problems are emailed to every active owner.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { esc, type Mailer, type MailMessage } from '../mail.ts';

export type OpsProblem = 'backup-stale' | 'lessons-backup-stale' | 'drive-broken' | 'mail-missing' | 'jobs-failed' | 'calendar-failed' | 'reminder-failed';

export const OPS_PROBLEM_TEXT: Readonly<Record<OpsProblem, string>> = Object.freeze({
  'backup-stale': 'הגיבוי הלילי לא רץ ב־26 השעות האחרונות.',
  'lessons-backup-stale': 'הגיבוי הלילי של תיקיות השיעורים לא הגיע ל־Drive ב־26 השעות האחרונות.',
  'drive-broken': 'החיבור ל־Drive לא עובד. צריך לחבר אותו מחדש בעמוד Drive של המורה.',
  'mail-missing': 'שליחת המיילים לא מוגדרת בשרת.',
  'jobs-failed': 'פעולה ברקע נכשלה. אפשר לראות אותה ברשימת הבדיקה בלוח הבקרה.',
  'calendar-failed': 'שיעור לא נכתב ליומן. כדאי לבדוק את הגדרות היומן.',
  'reminder-failed': 'תזכורת לשיעור לא נשלחה למשפחה.',
});

const BACKUP_MAX_AGE_MS = 26 * 3_600_000;
const LOOKBACK_MS = 48 * 3_600_000;
const BACKUP_FILE = /^meabeclick-\d{4}-\d{2}-\d{2}-\d{4}\.db$/;
const SUBJECT = 'מאה בקליק: בדיקת הבוקר מצאה בעיה';
const DETAILS = 'פרטים: journalctl --user -u meabeclick-ops-health';

function newestBackupMs(dir: string): number | null {
  let names: string[];
  try { names = readdirSync(dir); } catch { return null; }
  let newest: number | null = null;
  for (const name of names) {
    if (!BACKUP_FILE.test(name)) continue;
    const ms = statSync(join(dir, name)).mtimeMs;
    if (newest === null || ms > newest) newest = ms;
  }
  return newest;
}

export function opsProblems(db: DatabaseSync, o: { backupDir: string; mailer: Mailer | null; lessonAgent?: boolean }, now: Date): OpsProblem[] {
  const problems: OpsProblem[] = [];
  const since = new Date(now.getTime() - LOOKBACK_MS).toISOString();
  const newest = newestBackupMs(o.backupDir);
  if (newest === null || now.getTime() - newest > BACKUP_MAX_AGE_MS) problems.push('backup-stale');
  const lessonsSince = new Date(now.getTime() - BACKUP_MAX_AGE_MS).toISOString();
  if (o.lessonAgent && !db.prepare("SELECT 1 FROM drive_files WHERE kind = 'backup' AND name LIKE 'lessons-%' AND created_at >= ? LIMIT 1").get(lessonsSince)) {
    problems.push('lessons-backup-stale');
  }
  const drive = db.prepare('SELECT status FROM drive_connection WHERE id = 1').get() as { status: string } | undefined;
  if (!drive || drive.status === 'broken') problems.push('drive-broken');
  if (!o.mailer) problems.push('mail-missing');
  if (db.prepare("SELECT 1 FROM jobs WHERE state = 'failed' AND updated_at >= ? LIMIT 1").get(since)) problems.push('jobs-failed');
  if (db.prepare("SELECT 1 FROM bookings WHERE status = 'booked' AND calendar_failed_at >= ? LIMIT 1").get(since)) problems.push('calendar-failed');
  if (db.prepare("SELECT 1 FROM reminders WHERE status = 'failed' AND at >= ? LIMIT 1").get(since)) problems.push('reminder-failed');
  return problems;
}

export function opsAlertEmail(to: string, problems: OpsProblem[]): MailMessage {
  const lines = problems.map(p => OPS_PROBLEM_TEXT[p]);
  return {
    to, subject: SUBJECT,
    text: [...lines, '', DETAILS].join('\n'),
    html: [`<p dir="rtl">${lines.map(esc).join('<br>')}</p>`, `<p dir="rtl">${esc(DETAILS)}</p>`].join('\n'),
  };
}

export async function runOpsHealth(deps: { db: DatabaseSync; mailer: Mailer | null; backupDir: string; lessonAgent?: boolean; now: () => Date }): Promise<{ problems: OpsProblem[]; alerted: boolean }> {
  const problems = opsProblems(deps.db, { backupDir: deps.backupDir, mailer: deps.mailer, lessonAgent: deps.lessonAgent }, deps.now());
  if (problems.length === 0 || !deps.mailer) return { problems, alerted: false };
  const owners = deps.db.prepare("SELECT email FROM tutors WHERE active = 1 AND role = 'owner' ORDER BY id").all() as { email: string }[];
  let alerted = false;
  for (const o of owners) {
    try {
      await deps.mailer.send(opsAlertEmail(o.email, problems));
      alerted = true;
    } catch (e) {
      console.error('[ops-health] alert not sent:', e instanceof Error ? e.message.replace(/\S*@\S*/g, '[address]').slice(0, 200) : 'error');
    }
  }
  return { problems, alerted };
}
