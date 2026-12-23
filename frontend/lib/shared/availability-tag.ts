/**
 * The tag that marks a calendar event as bookable teaching time.
 *
 * A tutor puts a timed event titled with this phrase in their Google
 * Calendar; those events, not a weekly template, say when students can
 * book. The title only has to CONTAIN the phrase ("זמין להוראה - ערב"),
 * so it is matched after normalising: NFC, no Hebrew niqqud, no Unicode
 * directional marks (Calendar and phone keyboards insert them), lowercase,
 * whitespace collapsed. The feminine "זמינה להוראה" counts too. A negation word directly before the phrase ("לא זמין
 * להוראה", "אינו זמין להוראה") makes it the opposite, so that title is not a
 * window; a negation anywhere else ("זמין להוראה (לא בקיץ)") changes nothing.
 *
 * PURE: no database and no network.
 */

export const AVAILABILITY_TAG = 'זמין להוראה';

// Niqqud and cantillation U+0591–U+05C7 except the four punctuation marks in
// that block (maqaf U+05BE, paseq U+05C0, sof pasuq U+05C3, nun hafukha
// U+05C6), which separate words and must not be stripped; LRM/RLM U+200E/F;
// embeddings and overrides U+202A–U+202E; isolates U+2066–U+2069.
const IGNORED = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function normalise(text: string): string {
  return text.normalize('NFC').replace(IGNORED, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The tag as a tutor of either gender writes it. */
const NEEDLES = [AVAILABILITY_TAG, 'זמינה להוראה'].map(normalise);

/** Hebrew negations that, standing directly before the phrase, cancel it. */
const NEGATIONS = ['לא', 'אינו', 'אינה', 'אין'];

/** The normalised text before position `at` ends in a negation WORD (not the tail of a longer one). */
function negatedBefore(text: string, at: number): boolean {
  const before = text.slice(0, at).trimEnd();
  return NEGATIONS.some(word => before.endsWith(word)
    && !/\p{L}/u.test(before.charAt(before.length - word.length - 1)));
}

export function isAvailabilityTitle(title: string | undefined): boolean {
  if (!title) return false;
  const text = normalise(title);
  return NEEDLES.some(needle => {
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
      if (!negatedBefore(text, at)) return true;
    }
    return false;
  });
}

const WORD_AVAILABLE = normalise('זמין');
const WORD_FOR_TEACHING = normalise('להוראה');
/** A word that says "available" in some form: זמינה, זמינים, פנוי, פנויה… */
const AVAILABLE_LIKE = /^(זמינ|פנוי)/u;

/**
 * A title that looks like an attempt at the tag but is not a window: it has
 * the word זמין on its own, or "available" in another form right before
 * להוראה, or it is the tag negated. Whole words only, so "זמינות" or "הכנה
 * להוראה" is ordinary text. The dashboard counts these so a typo
 * ("זמין להוראא") cannot silently remove availability.
 */
export function isNearMissTitle(title: string | undefined): boolean {
  if (!title || isAvailabilityTitle(title)) return false;
  const words = normalise(title).split(/[^\p{L}\p{N}]+/u);
  return words.some((word, i) => word === WORD_AVAILABLE
    || (word === WORD_FOR_TEACHING && i > 0 && AVAILABLE_LIKE.test(words[i - 1])));
}
