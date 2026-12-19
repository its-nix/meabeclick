/**
 * Families' booking files, in the tutors' Google Drive.
 *
 * A file is uploaded to a holding folder (`02 תלמידים ומעקב / 03 קבצים שהועלו
 * בהזמנה`) and the family gets a signed token. The booking claims the token
 * (a row in `booking_files`, which tutors read their file links from; see
 * claims.ts) and the file moves into the student's own folder under `02 תיקי
 * תלמידים`. Anything never claimed, and not waiting in a held booking, is
 * deleted after the token's life.
 *
 * Never here: a Drive permission on a file, a link served from our domain, or
 * a write while the central Drive is paused (the central client checks the
 * consent epoch before every request).
 */
import { handle } from '../db.ts';
import { learningService } from '../learning-google.ts';
import { centralDriveApi, CentralDriveError } from '../central-drive/api.ts';
import { BOOKING_FILES } from '../../../../frontend/lib/shared/booking-files.ts';
import type { SniffedFile } from './sniff.ts';
import { signFileToken } from './token.ts';
import { filesInLiveHolds } from './claims.ts';

// The database side lives in claims.ts; this module is the part that talks to Drive.
export {
  claimBookingFiles, claimVerifiedFiles, fileTokensFrom, filedFiles, filedLinks, filesInLiveHolds, heldFilesOf,
  verifyFileTokens, withFiledLinks, withoutFileTokens, FILE_URL,
  type ClaimResult, type FiledFile, type HeldFiles, type VerifiedFiles,
} from './claims.ts';

export type DriveApi = ReturnType<typeof centralDriveApi>;

let override: (() => DriveApi | null) | null = null;
/** Test seam: tests that fake Google at the client pass a ready-made api. */
export function useBookingFilesDrive(factory: (() => DriveApi | null) | null) {
  override = factory;
}

/** The central Drive client, or null when Drive is unconfigured, disconnected or paused. */
export function connectDrive(): DriveApi | null {
  if (override) return override();
  try {
    const access = learningService().syncAccess();
    return centralDriveApi({ access, checkpoint: { read: () => null, write: () => {} } });
  } catch {
    return null;
  }
}

/**
 * Whether the booking form may offer the control. A local check; Drive is not
 * called. Hidden too when the connection's last check failed (access revoked),
 * so a family is not offered an upload that would fail. That is the last check
 * on record, not a live one: a revocation nobody has checked for yet still shows it.
 */
export function uploadsAvailable(): boolean {
  if (!connectDrive()) return false;
  if (override) return true;
  try { return learningService().status().state !== 'failed'; } catch { return false; }
}

const isPaused = (error: unknown) => error instanceof Error && error.message === 'paused';

async function folders(api: DriveApi) {
  await api.checkRoot();
  const site = await api.ensureFolder('site', '02 תלמידים ומעקב', api.rootId);
  const holding = await api.ensureFolder('booking-uploads', BOOKING_FILES.holdingFolderName, site.id);
  return { site, holding };
}

/**
 * Uploads in the last day, counted from storage so a restart forgets nothing:
 * what still sits in the holding folder plus what bookings claimed. A file
 * that was claimed and not yet moved is in both lists and counts once.
 */
export function uploadsInTheLastDay(held: Array<{ id: string; appProperties?: Record<string, string> }>, now = Date.now()): number {
  const since = now - BOOKING_FILES.siteWindowMs;
  const ids = new Set<string>();
  for (const file of held) {
    const uploaded = Number(file.appProperties?.meaUploadAt);
    if (Number.isFinite(uploaded) && uploaded > since) ids.add(file.id);
  }
  const claimed = handle().prepare(`SELECT file_id FROM booking_files WHERE claimed_at > ?`).all(new Date(since).toISOString()) as Array<{ file_id: string }>;
  for (const row of claimed) ids.add(row.file_id);
  return ids.size;
}

export type HoldResult =
  | { ok: true; token: string; name: string; size: number; expires: number }
  | { ok: false; refusal: 'full' | 'unavailable' };

/**
 * Store one checked file in the holding folder and return its receipt. The
 * site's caps (a day's uploads, the bytes waiting) are read from Drive and the
 * database each time. Uploads that arrive together may pass the daily cap by
 * the few that were in flight; the cap protects the site, not an exact count.
 */
export async function holdUpload(
  file: { name: string; bytes: Buffer; sniffed: SniffedFile },
  now = Date.now(),
  api: DriveApi | null = connectDrive(),
): Promise<HoldResult> {
  if (!api) return { ok: false, refusal: 'unavailable' };
  try {
    const { holding } = await folders(api);
    const { files: waitingFiles } = await api.listHeld(holding.id);
    const waiting = waitingFiles.reduce((sum, held) => sum + (Number(held.size) || 0), 0);
    if (waiting + file.bytes.length > BOOKING_FILES.holdingBytes) return { ok: false, refusal: 'full' };
    if (uploadsInTheLastDay(waitingFiles, now) >= BOOKING_FILES.perSite) return { ok: false, refusal: 'full' };
    const stored = await api.putHeld(holding.id, file.name, file.sniffed.mime, file.bytes, { meaUploadAt: String(now) });
    const { token, expires } = signFileToken({ id: stored.id, size: file.bytes.length, name: file.name }, now);
    return { ok: true, token, name: file.name, size: file.bytes.length, expires };
  } catch (error) {
    if (!(error instanceof CentralDriveError) && !isPaused(error)) console.error('[book-files] upload failed:', (error as Error)?.message);
    return { ok: false, refusal: 'unavailable' };
  }
}

type ClaimedRow = { file_id: string; student_id: number; student_name: string };
export interface SettleResult {
  moved: number;
  /** Claimed files still waiting in the holding folder, for any reason. */
  pending: number;
  /** Of those, the ones Drive refused to move (trashed, shared, moved by hand, a folder it would not make). They are retried, and the sync reports them. */
  failed: number;
  /** Files Drive no longer has: marked missing in this run, and counted once here so the sync can report them. */
  missing: number;
}
let settling: { epoch: string | null; run: Promise<SettleResult> } | null = null;

/**
 * Move claimed files into their students' folders. Idempotent and safe to
 * call from anywhere: overlapping calls under the same consent epoch share one
 * run (a run begun before a pause or reconnect would hand a later caller its
 * stale pause), and what cannot move now (Drive down, folder missing) stays
 * claimed for the next sync.
 */
export function settleClaimedFiles(api: DriveApi | null = connectDrive(), options: { keepGone?: boolean } = {}): Promise<SettleResult> {
  const epoch = api?.epoch ?? null;
  if (settling?.epoch === epoch) return settling.run;
  const shared: NonNullable<typeof settling> = { epoch, run: settle(api, options.keepGone === true).finally(() => { if (settling === shared) settling = null; }) };
  settling = shared;
  return shared.run;
}

/**
 * `keepGone`: a file Drive no longer has stays claimed instead of being marked missing, so the one that
 * reports it (the sync, which says so in its own report) is the one that finds it.
 */
async function settle(api: DriveApi | null, keepGone: boolean): Promise<SettleResult> {
  const rows = handle().prepare(`
    SELECT f.file_id, f.student_id, s.name AS student_name
    FROM booking_files f JOIN students_v2 s ON s.id = f.student_id
    WHERE f.state = 'claimed' ORDER BY f.claimed_at
  `).all() as ClaimedRow[];
  if (!rows.length) return { moved: 0, pending: 0, failed: 0, missing: 0 };
  if (!api) return { moved: 0, pending: rows.length, failed: 0, missing: 0 };
  let moved = 0;
  let failed = 0;
  let missing = 0;
  let pending = rows.length;
  try {
    const { site, holding } = await folders(api);
    const students = await api.ensureFolder('students', '02 תיקי תלמידים', site.id);
    const place = new Map<number, string>();
    const mark = handle().prepare(`UPDATE booking_files SET state = ?, moved_at = ? WHERE file_id = ?`);
    for (const row of rows) {
      try {
        if (!place.has(row.student_id)) {
          place.set(row.student_id, (await api.ensureFolder(`student:${row.student_id}`, row.student_name, students.id)).id);
        }
        await api.moveHeld(row.file_id, holding.id, place.get(row.student_id)!);
        mark.run('moved', new Date().toISOString(), row.file_id);
        moved += 1;
        pending -= 1;
      } catch (error) {
        if (isPaused(error)) throw error;
        if (error instanceof CentralDriveError && error.code === 'missing' && !keepGone) {
          mark.run('missing', null, row.file_id);
          missing += 1;
          pending -= 1;
        } else if (error instanceof CentralDriveError && error.code === 'missing') {
          // Left claimed for the sync to find and report.
        } else {
          // Left claimed and retried next time; counted so the sync does not call this complete.
          failed += 1;
          if (!(error instanceof CentralDriveError)) console.error('[book-files] move failed:', (error as Error)?.message);
        }
      }
    }
  } catch (error) {
    if (isPaused(error)) throw error;
    // The folders could not be made or read: nothing moved, and all of it is a failure to report.
    failed = pending;
    if (!(error instanceof CentralDriveError)) console.error('[book-files] hand-off failed:', (error as Error)?.message);
  }
  return { moved, pending, failed, missing };
}

export interface CleanupResult {
  removed: number;
  /** Files in the holding folder that failed Drive's checks (not ours, shared, moved): left alone and reported. */
  skipped: number;
  /** Files that were due for deletion but could not be deleted now. */
  failed: number;
}

/**
 * Delete holding files that outlived their token and were never claimed.
 * A file named by a booking still waiting for its family's confirmation is
 * kept: that hold may outlive the file's receipt.
 */
export async function cleanupHeldFiles(api: DriveApi, now = Date.now()): Promise<CleanupResult> {
  const result: CleanupResult = { removed: 0, skipped: 0, failed: 0 };
  // The owner's private root is the whole precondition: the deletion never waits on the full read of managed files (prepare()).
  await api.checkRoot();
  const site = await api.findFolder('site', api.rootId);
  const holding = site && await api.findFolder('booking-uploads', site.id);
  if (!holding) return result;
  const claimed = handle().prepare(`SELECT 1 FROM booking_files WHERE file_id = ?`);
  const age = BOOKING_FILES.tokenTtlMs + BOOKING_FILES.cleanupGraceMs;
  const listed = await api.listHeld(holding.id);
  result.skipped = listed.skipped;
  // Read once: a new hold cannot take a file past its receipt's life, which this loop only reaches after.
  const waiting = filesInLiveHolds();
  for (const file of listed.files) {
    const uploaded = Number(file.appProperties?.meaUploadAt);
    // Without our own timestamp the age is unknown, and an unknown file is kept.
    if (!Number.isFinite(uploaded) || now - uploaded < age || claimed.get(file.id) || waiting.has(file.id)) continue;
    try {
      await api.removeHeld(file.id, holding.id);
      result.removed += 1;
    } catch (error) {
      if (isPaused(error)) throw error;
      result.failed += 1;
    }
  }
  return result;
}

export interface HousekeepingResult { moved: number; pending: number; removed: number; problems: number }

/**
 * What the central sync loop runs on its own, ahead of the long upload: claimed
 * files home, expired ones gone. The two steps do not depend on each other, nor
 * on anything else the sync does, so one failing never stops the other. A pause
 * is the only thing that propagates; anything else is counted in `problems`
 * (files that would not move home, would not be deleted, or failed Drive's
 * checks) and, in `failure`, handed to the caller to report.
 */
export async function settleHeldFiles(api: DriveApi): Promise<HousekeepingResult & { failure: string | null }> {
  let failure: string | null = null;
  const note = (error: unknown) => {
    if (isPaused(error)) throw error;
    failure ??= error instanceof CentralDriveError ? error.code : 'google';
  };
  let settled: SettleResult = { moved: 0, pending: 0, failed: 0, missing: 0 };
  let cleaned: CleanupResult = { removed: 0, skipped: 0, failed: 0 };
  try { settled = await settleClaimedFiles(api); } catch (error) { note(error); }
  try { cleaned = await cleanupHeldFiles(api); } catch (error) { note(error); }
  // A file that would not move home, or that someone removed from Drive, is a problem like one that would not be deleted.
  const problems = settled.failed + settled.missing + cleaned.skipped + cleaned.failed;
  // A file Drive no longer has is the one problem with its own message: nothing a tutor can fix in Drive.
  if (problems && !failure) failure = problems === settled.missing ? 'files_missing' : 'files';
  return { moved: settled.moved, pending: settled.pending, removed: cleaned.removed, problems, failure };
}
