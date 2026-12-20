/**
 * Serving stored files to a signed-in, authorized user. The server reads Drive; families never get Drive access.
 * Every file is checked against its fingerprint first: a file changed or deleted in Drive is refused, and the
 * tutor sees it in the review list.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Session } from '../auth/sessions.ts';
import { getBooking } from '../booking/store.ts';
import type { DriveApi } from '../drive/api.ts';
import { getStoredFile, IntegrityError, readStoredFile, type StoredFile } from '../drive/files.ts';
import { familyFiles } from '../prep/lessons.ts';
import { zipStored } from './zip.ts';

export type FileAccess = 'ok' | 'forbidden' | 'not-found';
type Deps = { db: DatabaseSync; drive: () => DriveApi | null; now: () => Date };

export const FILE_ERRORS = Object.freeze({
  403: 'אין לכם גישה לקובץ הזה.',
  404: 'הקובץ לא נמצא.',
  409: 'הקובץ שונה או נמחק ב־Drive, ולכן אנחנו לא מציגים אותו. כתבו לנו בוואטסאפ ונשלח אותו שוב.',
  503: 'הקבצים לא זמינים כרגע, כי האתר לא מחובר ל־Drive. נסו שוב בעוד כמה דקות.',
});
const FAMILY_KINDS = new Set(['lesson-notes', 'answer-file']);

function error(status: keyof typeof FILE_ERRORS): Response {
  return new Response(FILE_ERRORS[status], {
    status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** RFC 5987: every byte outside attr-char is percent-encoded, including ' ( ) *. */
const headerName = (name: string) => encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The student's own tutor, or a tutor who has a lesson with them (a sibling's tutor, or a stand-in). */
export const teaches = (db: DatabaseSync, tutorId: number, studentId: number) =>
  !!db.prepare(`SELECT 1 FROM students WHERE id = ? AND tutor_id = ?
    UNION ALL SELECT 1 FROM bookings WHERE student_id = ? AND tutor_id = ? LIMIT 1`).get(studentId, tutorId, studentId, tutorId);

export function fileAccess(db: DatabaseSync, session: Session | null, file: StoredFile | null): FileAccess {
  if (!file || file.trashedAt) return 'not-found';
  if (!session) return 'forbidden';
  if (session.kind === 'family') {
    return FAMILY_KINDS.has(file.kind) && session.studentId !== null && file.studentId === session.studentId ? 'ok' : 'forbidden';
  }
  if (file.kind === 'backup') return 'forbidden';
  if (session.tutor.role === 'owner') return 'ok';
  if (file.studentId === null) return 'forbidden';
  return teaches(db, session.tutor.id, file.studentId) ? 'ok' : 'forbidden';
}

export async function serveFile(deps: Deps, session: Session | null, fileId: number): Promise<Response> {
  const file = Number.isInteger(fileId) ? getStoredFile(deps.db, fileId) : null;
  const access = fileAccess(deps.db, session, file);
  if (access === 'not-found') return error(404);
  if (access === 'forbidden') return error(403);
  const api = deps.drive();
  if (!api) return error(503);
  let bytes: Uint8Array;
  try {
    bytes = (await readStoredFile(deps.db, api, file!.id, deps.now())).bytes;
  } catch (e) {
    if (e instanceof IntegrityError) return error(409);
    return error(503);
  }
  const f = file!;
  const inline = f.mimeType === 'application/pdf' || f.mimeType.startsWith('image/');
  const headers: Record<string, string> = {
    'Content-Type': f.mimeType, 'Content-Length': String(bytes.byteLength), 'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${headerName(f.name)}`,
  };
  // Chrome will not show a PDF under a sandbox policy; everything else gets one.
  if (f.mimeType !== 'application/pdf') headers['Content-Security-Policy'] = 'sandbox';
  return new Response(new Uint8Array(bytes), { status: 200, headers });
}

/** The family's files for a lesson as one ZIP, for the booking's tutor or the owner. Files that fail their check are left out. */
export async function serveBookingFiles(deps: Deps, session: Session | null, bookingId: number): Promise<Response> {
  if (!session || session.kind !== 'tutor') return error(403);
  const b = Number.isInteger(bookingId) ? getBooking(deps.db, bookingId) : null;
  if (!b) return error(404);
  if (b.tutorId !== session.tutor.id && session.tutor.role !== 'owner') return error(403);
  const files = familyFiles(deps.db, b);
  if (files.length === 0) return error(404);
  const api = deps.drive();
  if (!api) return error(503);
  const entries: { name: string; bytes: Uint8Array }[] = [];
  let skipped = 0;
  for (const f of files) {
    try {
      entries.push({ name: f.name, bytes: (await readStoredFile(deps.db, api, f.id, deps.now())).bytes });
    } catch {
      skipped++;
    }
  }
  if (entries.length === 0) return error(409);
  const zip = zipStored(entries, deps.now());
  return new Response(zip, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip', 'Content-Length': String(zip.byteLength), 'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename*=UTF-8''family-files-b${b.id}.zip`,
      'X-Files-Skipped': String(skipped),
    },
  });
}
