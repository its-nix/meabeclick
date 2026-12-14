/**
 * The tag that marks a calendar event as bookable teaching time.
 *
 * A tutor puts a timed event titled with this phrase in their Google
 * Calendar; those events, not a weekly template, say when students can
 * book. The title only has to CONTAIN the phrase ("זמין להוראה - ערב"),
 * so it is matched after normalising: NFC, no Hebrew niqqud, no Unicode
 * directional marks (Calendar and phone keyboards insert them), lowercase,
 * whitespace collapsed.
 *
 * PURE: no database and no network.
 */

export const AVAILABILITY_TAG = 'זמין להוראה';

// Niqqud and cantillation U+0591–U+05C7; LRM/RLM U+200E/F; embeddings and
// overrides U+202A–U+202E; isolates U+2066–U+2069.
const IGNORED = /[\u0591-\u05C7\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function normalise(text: string): string {
  return text.normalize('NFC').replace(IGNORED, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const NEEDLE = normalise(AVAILABILITY_TAG);

export function isAvailabilityTitle(title: string | undefined): boolean {
  if (!title) return false;
  return normalise(title).includes(NEEDLE);
}
