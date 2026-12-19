import { json } from '$server/runtime-responses.ts';
import { BOOKING_FILE_MESSAGES, BOOKING_FILES, type BookingFileRefusal } from '$lib/booking-files.ts';
import { allowUploadAttempt, clientHasUploadsToday, countAcceptedUpload } from '$server/booking-files/rate-limit.ts';
import { safeFileName, sniffBookingFile } from '$server/booking-files/sniff.ts';
import { holdUpload, uploadsAvailable } from '$server/booking-files/store.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

const refuse = (status: number, code: BookingFileRefusal) =>
  json({ error: BOOKING_FILE_MESSAGES[code], code }, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * One file a family attaches to a booking, before the booking exists. It is
 * checked from its bytes, held in the tutors' Drive and answered with a
 * signed token that POST /api/book later claims. Nothing here reads the file
 * back, serves it, or grants anyone access to it.
 */
export const POST: RequestHandler = async ({ request, getClientAddress, locals }) => {
  // The runtime counts a body of unknown length before it reads it (api-runtime.ts); count here only what it did not.
  const client = getClientAddress();
  if (!locals.uploadAttemptCounted && !allowUploadAttempt(client)) return refuse(429, 'rate');
  if (!clientHasUploadsToday(client)) return refuse(429, 'daily');

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return refuse(400, 'invalid');
  }
  const file = form.get(BOOKING_FILES.fieldName);
  if (!(file instanceof File)) return refuse(400, 'invalid');
  if (file.size === 0) return refuse(400, 'empty');
  if (file.size > BOOKING_FILES.maxBytes) return refuse(413, 'size');

  const bytes = Buffer.from(await file.arrayBuffer());
  const sniffed = sniffBookingFile(bytes);
  if (!sniffed) return refuse(415, 'type');

  // A refused file is refused for what it is, whatever state Drive is in; only then does Drive matter.
  if (!uploadsAvailable()) return refuse(503, 'full');
  const held = await holdUpload({ name: safeFileName(file.name, sniffed.extension), bytes, sniffed });
  if (!held.ok) {
    return held.refusal === 'full' ? refuse(429, 'full') : refuse(503, 'unavailable');
  }
  countAcceptedUpload(client);
  return json(
    { ok: true, token: held.token, name: held.name, size: held.size, expires: held.expires },
    { headers: { 'Cache-Control': 'no-store' } },
  );
};
