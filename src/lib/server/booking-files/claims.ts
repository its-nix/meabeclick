/**
 * The database side of a family's booking files: reading receipts, claiming
 * them for a booking, and listing what a student has on file.
 *
 * `booking_files` is the one source of which files a student has. A file's
 * Drive link is never written into the family-editable `materialLinks`: the
 * family can clear or replace its own links without touching the tutors' view
 * of the files, and tutors get the links from here (see `withFiledLinks`).
 *
 * No Drive client in this module, so the preparation brief and the tutor
 * screens can read it without pulling the central Drive in.
 */
import { handle } from '../db.ts';
import { BOOKING_FILES } from '../../../../frontend/lib/shared/booking-files.ts';
import { FILE_ID, verifyFileToken, type FileClaims } from './token.ts';

export const FILE_URL = (id: string) => `https://drive.google.com/file/d/${id}/view`;

/** The tokens a booking request carries, wherever the client put them. */
export function fileTokensFrom(body: unknown): unknown[] {
  const record = (value: unknown) => (value && typeof value === 'object' ? value as Record<string, unknown> : null);
  const root = record(body);
  const raw = record(root?.intake)?.[BOOKING_FILES.tokensField] ?? root?.[BOOKING_FILES.tokensField];
  if (raw === undefined || raw === null || raw === '') return [];
  return Array.isArray(raw) ? raw : [raw];
}

/** A copy of a booking body without the raw receipts: a hold keeps their verified claims instead. */
export function withoutFileTokens<T>(body: T): T {
  if (!body || typeof body !== 'object') return body;
  const copy = { ...body } as Record<string, unknown>;
  delete copy[BOOKING_FILES.tokensField];
  if (copy.intake && typeof copy.intake === 'object' && !Array.isArray(copy.intake)) {
    const intake = { ...copy.intake } as Record<string, unknown>;
    delete intake[BOOKING_FILES.tokensField];
    copy.intake = intake;
  }
  return copy as T;
}

export interface VerifiedFiles {
  /** Receipts that checked out, once per file and at most the per-booking limit. */
  files: FileClaims[];
  /** Receipts that were forged, expired, repeated or over the limit: ignored, never an error. */
  skipped: number;
}

/**
 * Check the receipts of a booking request. The expiry is read here, at the
 * moment the family sends the booking; a booking held for a confirmation keeps
 * these verified claims for the life of the hold, so a late confirmation does
 * not lose the files (see `claimVerifiedFiles`).
 */
export function verifyFileTokens(tokens: unknown[], now = Date.now()): VerifiedFiles {
  const result: VerifiedFiles = { files: [], skipped: 0 };
  const seen = new Set<unknown>();
  const ids = new Set<string>();
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    const checked = verifyFileToken(token, now);
    if (!checked.ok || ids.has(checked.claims.id) || result.files.length >= BOOKING_FILES.maxFiles) { result.skipped += 1; continue; }
    ids.add(checked.claims.id);
    result.files.push(checked.claims);
  }
  return result;
}

export interface ClaimResult {
  claimed: Array<{ id: string; name: string; size: number }>;
  /** Receipts that were not claimed: bad ones, plus any whose file another booking already holds. */
  skipped: number;
}

/**
 * Claim verified files for a booking. Call it inside the booking's own
 * transaction: the claim rows and the booking commit or fail together, and the
 * primary key makes one upload belong to one booking.
 */
export function claimVerifiedFiles(
  verified: VerifiedFiles | { files: Array<Pick<FileClaims, 'id' | 'name' | 'size'>>; skipped: number },
  who: { studentId: number; bookingId: number },
  now = Date.now(),
): ClaimResult {
  const result: ClaimResult = { claimed: [], skipped: verified.skipped };
  const insert = handle().prepare(`
    INSERT OR IGNORE INTO booking_files (file_id, booking_id, student_id, name, size, claimed_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const { id, name, size } of verified.files.slice(0, BOOKING_FILES.maxFiles)) {
    const changes = insert.run(id, who.bookingId, who.studentId, name, size, new Date(now).toISOString()).changes;
    if (!changes) { result.skipped += 1; continue; }
    result.claimed.push({ id, name, size });
  }
  return result;
}

/** Verify the receipts and claim them in one step: a booking made without a hold. */
export function claimBookingFiles(tokens: unknown[], who: { studentId: number; bookingId: number }, now = Date.now()): ClaimResult {
  return claimVerifiedFiles(verifyFileTokens(tokens, now), who, now);
}

export interface FiledFile {
  id: string; bookingId: number; name: string; size: number; claimedAt: string;
  /** The lesson the booking was for, so a tutor can tell which booking a file came with. */
  bookingStart: string;
  /** Drive's link; null for a file Drive no longer has, so no one is sent to a dead link. */
  url: string | null;
  /** The move into the student's folder found the file gone from Drive. Tutors still see it, by name, marked. */
  missing: boolean;
}

/**
 * Files a student's families attached, oldest first, each with the booking it
 * came with. With `bookingId`, only that booking's: the preparation brief is for
 * one lesson. A file the move into the student's folder found gone from Drive
 * (state 'missing') is listed without a link, never hidden: a tutor has to know
 * a family's file is lost. A file deleted after it was moved is not noticed
 * here; nothing watches the student's folder, so its link stays and opens nothing.
 */
export function filedFiles(studentId: number, bookingId?: number): FiledFile[] {
  const rows = handle().prepare(`
    SELECT f.file_id, f.booking_id, f.name, f.size, f.claimed_at, f.state, b.start FROM booking_files f
    JOIN bookings_v2 b ON b.id = f.booking_id
    WHERE f.student_id = ? AND (? IS NULL OR f.booking_id = ?) ORDER BY f.claimed_at, f.file_id
  `).all(studentId, bookingId ?? null, bookingId ?? null) as Array<{ file_id: string; booking_id: number; name: string; size: number; claimed_at: string; state: string; start: string }>;
  return rows.map(row => ({
    id: row.file_id, bookingId: row.booking_id, name: row.name, size: row.size, claimedAt: row.claimed_at, bookingStart: row.start,
    url: row.state === 'missing' ? null : FILE_URL(row.file_id), missing: row.state === 'missing',
  }));
}

/** Drive links of the files a student has on file: for tutors, never written into the family's own links. A lost file has none. */
export const filedLinks = (studentId: number, bookingId?: number): string[] => filedFiles(studentId, bookingId).flatMap(file => file.url ?? []);

/**
 * An intake as a tutor reads it: the family's own links plus the links of the
 * files they attached, built from `booking_files` on every read. Pass the
 * booking when the read is for one (the preparation brief): only its files.
 */
export function withFiledLinks<T extends { studentId: number; materialLinks: string[] }>(intake: T, bookingId?: number): T {
  const filed = filedLinks(intake.studentId, bookingId);
  return filed.length ? { ...intake, materialLinks: [...new Set([...intake.materialLinks, ...filed])] } : intake;
}

/**
 * Files named by a booking still waiting for its family's confirmation. A held
 * booking lives up to a day, longer than a file's receipt, so the cleanup must
 * not delete these.
 *
 * Read from the hold's own `held_files` column, which only the server writes
 * (never from the request body a family sent), and parsed here, row by row:
 * one malformed row is skipped and cannot stop the cleanup.
 */
export function filesInLiveHolds(): Set<string> {
  const rows = handle().prepare(`
    SELECT held_files FROM pending_bookings
    WHERE held_files IS NOT NULL AND status = 'pending' AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).all() as Array<{ held_files: string }>;
  const ids = new Set<string>();
  for (const row of rows) {
    let stored: unknown;
    try { stored = JSON.parse(row.held_files); } catch { continue; }
    for (const file of heldFilesOf(stored)?.files ?? []) ids.add(file.id);
  }
  return ids;
}

/** What a held booking carries in its `held_files` column: the receipts that verified when it was held. */
export interface HeldFiles { files: FileClaims[]; skipped: number }

/**
 * The verified claims of a hold, from what its column stored. Everything is
 * checked again, since a row is only as good as the code that wrote it: each
 * id must look like a Drive file id (the token's own pattern), and an entry
 * that is not an object with the right fields is dropped.
 */
export function heldFilesOf(stored: unknown): HeldFiles | null {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  const { files, skipped } = stored as { files?: unknown; skipped?: unknown };
  if (!Array.isArray(files)) return null;
  const valid = files.filter((file): file is FileClaims => {
    if (!file || typeof file !== 'object') return false;
    const { id, name, size } = file as Partial<FileClaims>;
    return typeof id === 'string' && FILE_ID.test(id) && typeof name === 'string' && Number.isSafeInteger(size);
  });
  return { files: valid.slice(0, BOOKING_FILES.maxFiles), skipped: Number.isSafeInteger(skipped) ? skipped as number : 0 };
}
