/**
 * What a file is, from its bytes. The name and the browser's type say what the
 * sender hopes; only the content decides. Nothing here decompresses or parses
 * deeply: a PDF, an image, or a ZIP whose central directory names a Word body.
 */
import { BOOKING_FILE_TYPES, type BookingFileKind } from '../../../../frontend/lib/shared/booking-files.ts';

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);
/** Where a PDF's `%PDF-` may start: after an optional byte-order mark and white space, and no deeper than this. */
const PDF_WINDOW = 1024;
const PDF_SPACE = new Set([0x09, 0x0a, 0x0c, 0x0d, 0x20]);

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0) =>
  bytes.length >= at + signature.length && signature.every((value, index) => bytes[at + index] === value);
const text = (bytes: Uint8Array, from: number, to: number) => Buffer.from(bytes.subarray(from, to)).toString('latin1');

/**
 * A .docx is a ZIP holding `word/document.xml`; read the names from the central directory.
 * A macro-enabled document (a `vbaProject` part in any directory, which Word also keeps in a renamed .docx) is
 * refused: a tutor opening it from Drive should never be one click from a macro. Names only, nothing is decompressed.
 */
function isDocx(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return false;
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  // End-of-central-directory record: at most 65535 bytes of comment from the end.
  const floor = Math.max(0, view.length - 22 - 0xffff);
  let end = -1;
  for (let at = view.length - 22; at >= floor; at--) {
    if (view.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) return false;
  const entries = view.readUInt16LE(end + 10);
  let offset = view.readUInt32LE(end + 16);
  let hasBody = false;
  let hasTypes = false;
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > view.length || view.readUInt32LE(offset) !== 0x02014b50) return false;
    const nameLength = view.readUInt16LE(offset + 28);
    const extraLength = view.readUInt16LE(offset + 30);
    const commentLength = view.readUInt16LE(offset + 32);
    if (offset + 46 + nameLength > view.length) return false;
    const name = view.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (name.toLowerCase().includes('vbaproject')) return false;
    if (name === 'word/document.xml') hasBody = true;
    if (name === '[Content_Types].xml') hasTypes = true;
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return hasBody && hasTypes;
}

export interface SniffedFile {
  kind: BookingFileKind;
  extension: string;
  mime: string;
}

export function sniffBookingFile(bytes: Uint8Array): SniffedFile | null {
  const kind = detect(bytes);
  return kind ? { kind, ...BOOKING_FILE_TYPES[kind] } : null;
}

/** `%PDF-` at the start (a BOM and leading white space allowed): a marker buried in HTML or a ZIP does not make a PDF. */
function isPdf(bytes: Uint8Array): boolean {
  let at = startsWith(bytes, [0xef, 0xbb, 0xbf]) ? 3 : 0;
  while (at < PDF_WINDOW && at < bytes.length && PDF_SPACE.has(bytes[at])) at++;
  return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d], at);
}

function detect(bytes: Uint8Array): BookingFileKind | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (bytes.length >= 12 && text(bytes, 4, 8) === 'ftyp' && HEIC_BRANDS.has(text(bytes, 8, 12))) return 'heic';
  if (isDocx(bytes)) return 'docx';
  return isPdf(bytes) ? 'pdf' : null;
}

/**
 * A name safe to store and to show: no path, no control or direction-override
 * characters, and the extension that the content proved rather than the one typed.
 */
export function safeFileName(raw: string, extension: string): string {
  const leaf = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = leaf
    .normalize('NFC')
    // Controls, DEL, the left-to-right and right-to-left marks, the embedding and override controls and the isolates.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .trim();
  const stem = cleaned.replace(/\.(pdf|jpe?g|png|heic|heif|docx?)$/i, '').replace(/^\.+/, '').trim() || 'קובץ';
  return `${[...stem].slice(0, 80).join('')}.${extension}`;
}
