/**
 * Files a family attaches in the booking form: every limit and every Hebrew
 * refusal in one place. Client-safe (no server imports); the server in
 * src/lib/server/booking-files/ enforces exactly these numbers, and the form
 * uses them only to refuse early. The server is the authority.
 *
 * Files go to the tutors' Google Drive and nowhere else; see
 * docs/superpowers/specs/2026-12-10-booking-file-uploads-design.md.
 */
const MB = 1024 * 1024;

export const BOOKING_FILES = {
  /** Files one booking can carry. */
  maxFiles: 3,
  /** Bytes per file. */
  maxBytes: 10 * MB,
  /** The whole request: the file plus multipart framing. Only /api/book/files may be this large. */
  maxRequestBytes: 10 * MB + 64 * 1024,
  /** Upload attempts one client may make in `clientWindowMs`. */
  perClient: 5,
  clientWindowMs: 10 * 60_000,
  /** Files one client may have accepted in a day, so one client cannot spend the whole site's cap. */
  perClientDay: 20,
  /** Accepted uploads, whole site, in `siteWindowMs`. */
  perSite: 100,
  siteWindowMs: 24 * 60 * 60_000,
  /** How long the form waits for one upload before giving up on it. The family can cancel sooner. */
  uploadTimeoutMs: 60_000,
  /** Bytes allowed to wait in the holding folder at once. */
  holdingBytes: 1024 * MB,
  /** How long a token (and so an unclaimed file) is good for. */
  tokenTtlMs: 24 * 60 * 60_000,
  /** Cleanup waits this long past the token's life, so a claim can never meet a deletion. */
  cleanupGraceMs: 60 * 60_000,
  holdingFolderName: '03 קבצים שהועלו בהזמנה',
  fieldName: 'file',
  tokensField: 'intake_file_tokens',
} as const;

/** What the first bytes can prove. The name and the browser's type are never trusted. */
export const BOOKING_FILE_TYPES = {
  pdf: { extension: 'pdf', mime: 'application/pdf' },
  jpeg: { extension: 'jpg', mime: 'image/jpeg' },
  png: { extension: 'png', mime: 'image/png' },
  heic: { extension: 'heic', mime: 'image/heic' },
  docx: { extension: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
} as const;
export type BookingFileKind = keyof typeof BOOKING_FILE_TYPES;

/** For the file picker's `accept`: a convenience, not a check. */
export const BOOKING_FILE_ACCEPT = Object.values(BOOKING_FILE_TYPES)
  .flatMap(type => [`.${type.extension}`, type.mime])
  .concat(['.jpeg', 'image/heif'])
  .join(',');

export type BookingFileRefusal =
  | 'type' | 'size' | 'empty' | 'count' | 'rate' | 'daily' | 'full' | 'unavailable' | 'invalid' | 'timeout';

const LINK_OR_WHATSAPP = 'אפשר להדביק קישור מ־Google Drive, או לכתוב לנו בוואטסאפ.';

export const BOOKING_FILE_MESSAGES: Record<BookingFileRefusal, string> = {
  type: 'הקובץ לא נשמר כי אנחנו מקבלים רק PDF, תמונה (JPG, PNG, HEIC) או קובץ Word (DOCX).',
  size: 'הקובץ לא נשמר כי הוא גדול מדי. אפשר לצרף קובץ עד 10 MB, או להדביק קישור מ־Google Drive.',
  empty: 'הקובץ ריק ולכן לא נשמר. בחרו קובץ אחר.',
  count: `אפשר לצרף עד ${BOOKING_FILES.maxFiles} קבצים. הסירו קובץ כדי לצרף אחר.`,
  rate: 'העלתם הרבה קבצים בזמן קצר. נסו שוב בעוד כמה דקות. בינתיים אפשר להדביק קישור מ־Google Drive.',
  daily: `העלתם היום הרבה קבצים ואי אפשר להעלות עוד. ${LINK_OR_WHATSAPP}`,
  full: `העלאת קבצים לא זמינה כרגע. ${LINK_OR_WHATSAPP}`,
  unavailable: `לא הצלחנו לשמור את הקובץ. נסו שוב. ${LINK_OR_WHATSAPP}`,
  invalid: 'לא הצלחנו לקרוא את הקובץ. נסו לבחור אותו שוב.',
  timeout: `ההעלאה לקחה יותר מדי זמן ולכן הופסקה. נסו שוב. ${LINK_OR_WHATSAPP}`,
};

/** Shown on the confirmation when the booking went through but a file did not come along. */
export function skippedFilesNotice(count: number): string {
  return count === 1
    ? 'ההזמנה נשמרה, אבל קובץ אחד לא צורף. אפשר לשלוח אותו לנו בוואטסאפ.'
    : `ההזמנה נשמרה, אבל ${count} קבצים לא צורפו. אפשר לשלוח אותם לנו בוואטסאפ.`;
}

export function formatFileSize(bytes: number): string {
  if (bytes >= MB) return `${(bytes / MB).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
