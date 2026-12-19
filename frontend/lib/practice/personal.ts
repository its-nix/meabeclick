/**
 * The no-personal-details check for library files: does the text contain the student's full name, first and last
 * together in either order? Pure. A first or last name alone is not checked: many are everyday Hebrew words
 * ("אלה", "גיל", "ים", "זהב"), and the model is never told the name, so a lone match is almost always a coincidence.
 * Hebrew is matched without its vowel points, and the first word may carry up to two one-letter prefixes
 * (ו ה ב ל מ ש כ), so "לדנה בר-לב" and "ודָנָה בר־לב" match; a word that only contains a name ("דנהלה") does not.
 */

const PREFIXES = new Set(['ו', 'ה', 'ב', 'ל', 'מ', 'ש', 'כ']);
/** Hebrew points and cantillation: the combining marks of U+0591–U+05C7. Maqaf (U+05BE) and the like stay, as separators. */
const POINTS = /[\u0591-\u05C7]/gu;

function normalize(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(POINTS, c => (/\p{M}/u.test(c) ? '' : ' '));
}

function partsOf(name: string): string[] {
  const out: string[] = [];
  for (const part of normalize(name ?? '').split(/[\s\-'׳״־]+/u)) {
    const letters = part.replace(/[^\p{L}]/gu, '');
    if ([...letters].length >= 2) out.push(letters);
  }
  return out;
}

/** The word with up to two leading prefix letters removed, each way it can be read. */
function readings(word: string): string[] {
  const chars = [...word];
  const out = [word];
  if (chars.length > 1 && PREFIXES.has(chars[0])) {
    out.push(chars.slice(1).join(''));
    if (chars.length > 2 && PREFIXES.has(chars[1])) out.push(chars.slice(2).join(''));
  }
  return out;
}

export function personalNameFound(text: string, names: { firstName: string; lastName: string }): boolean {
  const first = partsOf(names.firstName), last = partsOf(names.lastName);
  if (first.length === 0 || last.length === 0) return false;
  const words = normalize(text).split(/[^\p{L}]+/u).filter(Boolean);
  const at = (i: number, seq: string[]) =>
    i + seq.length <= words.length && readings(words[i]).includes(seq[0]) && seq.slice(1).every((p, k) => words[i + 1 + k] === p);
  const orders = [[...first, ...last], [...last, ...first]];
  return words.some((_, i) => orders.some(seq => at(i, seq)));
}
