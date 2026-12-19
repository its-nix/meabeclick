import { BOOKING_FILES } from '../../../../frontend/lib/shared/booking-files.ts';

type Bucket = { started: number; count: number };

const clients = new Map<string, Bucket>();
const days = new Map<string, Bucket>();

function take(bucket: Bucket, now: number, windowMs: number, limit: number): boolean {
  if (now - bucket.started >= windowMs) {
    bucket.started = now;
    bucket.count = 0;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/**
 * Every upload attempt counts against its client, valid or not. In memory by
 * design, as access-rate-limit.ts: production is one Node process, and a
 * restart only forgives a few minutes of one client's history.
 */
export function allowUploadAttempt(client: string, now = Date.now()): boolean {
  let bucket = clients.get(client);
  if (!bucket) {
    bucket = { started: now, count: 0 };
    clients.set(client, bucket);
  }
  const allowed = take(bucket, now, BOOKING_FILES.clientWindowMs, BOOKING_FILES.perClient);
  if (clients.size > 2_000) {
    for (const [key, value] of clients) if (now - value.started >= BOOKING_FILES.clientWindowMs) clients.delete(key);
  }
  return allowed;
}

/** Whether a client has accepted uploads left today. Does not count: see `countAcceptedUpload`. */
export function clientHasUploadsToday(client: string, now = Date.now()): boolean {
  const bucket = days.get(client);
  return !bucket || now - bucket.started >= BOOKING_FILES.siteWindowMs || bucket.count < BOOKING_FILES.perClientDay;
}

/**
 * Count one upload that Drive accepted. The daily cap per client keeps one
 * client from using the whole site's 100 a day. In memory like the window
 * above: the client's address is not stored anywhere, so a restart forgives it.
 */
export function countAcceptedUpload(client: string, now = Date.now()) {
  let bucket = days.get(client);
  if (!bucket) {
    bucket = { started: now, count: 0 };
    days.set(client, bucket);
  }
  take(bucket, now, BOOKING_FILES.siteWindowMs, Infinity);
  if (days.size > 2_000) {
    for (const [key, value] of days) if (now - value.started >= BOOKING_FILES.siteWindowMs) days.delete(key);
  }
}

/**
 * The site-wide daily cap is not here: it is counted from storage (the holding
 * folder and `booking_files`, see store.ts), so a restart cannot reset it.
 */
export function resetUploadLimits() {
  clients.clear();
  days.clear();
}
