/**
 * The brand values pages share.
 *
 * Lesson decks, which needed the site's palette written into stand-alone HTML, were retired with the old
 * backend. What is left is the logo URL, whose cache-busting version must match the favicon's in
 * frontend/app/layout.tsx (tests/unit/shared/brand-tokens.test.mjs).
 */

/** Original artwork, shared by the site and video exports. */
export const BRAND_LOGO_SRC = '/images/logos/logo-slate.svg?v=blue-20261025';

/** The wordmark beside the logo in page headers. */
export const BRAND_NAME = 'מאה בקליק';
