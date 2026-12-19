/**
 * The no-personal-details check for library files: does the text contain the student's first or last name? Pure.
 * Hebrew is matched without its vowel points and with up to two one-letter prefixes (ו ה ב ל מ ש כ), so "לדנה"
 * and "ודָנָה" match "דנה"; a word that only contains a name ("דנהלה") does not.
 */

const PREFIXES = new Set(['ו', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ']);
/** Hebrew points and cantillation: the combining marks of U+0591–U+05C7. Maqaf (U+05BE) and the like stay, as separators. */
const POINTS = /[\u0591-\u05C7]/gu;

function normalize(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(POINTS, c => (/\p{M}/u.test(c) ? '' : ' '));
}

function nameParts(names: { firstName: string; lastName: string }): Set<string> {
  const parts = new Set<string>();
  for (const name of [names.firstName, names.lastName]) {
    for (const part of normalize(name ?? '').split(/[\s\-'׳״־]+/u)) {
      const letters = part.replace(/[^\p{L}]/gu, '');
      if ([...letters].length >= 2) parts.add(letters);
    }
  }
  return parts;
}

export function personalNameFound(text: string, names: { firstName: string; lastName: string }): boolean {
  const parts = nameParts(names);
  if (parts.size === 0) return false;
  for (const word of normalize(text).split(/[^\p{L}]+/u)) {
    if (!word) continue;
    if (parts.has(word)) return true;
    const chars = [...word];
    if (chars.length > 1 && PREFIXES.has(chars[0])) {
      if (parts.has(chars.slice(1).join(''))) return true;
      if (chars.length > 2 && PREFIXES.has(chars[1]) && parts.has(chars.slice(2).join(''))) return true;
    }
  }
  return false;
}
