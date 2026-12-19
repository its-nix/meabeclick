/**
 * What booking already knows about the visitor.
 *
 * `hooks.server.ts` resolves a family session into `locals.family` on every
 * request, including this one — and until now the booking page never looked
 * at it. So a parent who books monthly re-typed their child's name, subject,
 * level, email and phone every month while the server already knew all five.
 *
 * A visitor with no session gets `known: false` and the ordinary blank form;
 * nothing about the page changes for a first-time family.
 *
 * Only an ACCOUNT session prefills. A student session belongs to a child on
 * their own device, and booking (and paying for) lessons is the account
 * holder's action — a self-paying adult holds an account session, so they
 * are covered.
 */
import { resolveFamilyAccess } from '$server/family.ts';
import { readPortalSummary } from '$server/portal-file.ts';
import { familyAcquisitionSource } from '$server/acquisition-source.ts';
import { getLearnerIntake } from '$server/booking-intake.ts';
import { googleEnabled } from '$server/google-login.ts';
import { uploadsAvailable } from '$server/booking-files/store.ts';
import type { BookingPageData } from '$lib/booking-frontend.ts';

export function bookingPageData(locals: App.Locals): BookingPageData {
  const access = locals.family ? resolveFamilyAccess(locals.family) : null;
  // The legacy runtime (adapter-node) caps every body at 512 KB, so a file would fail there; only the unified runtime, which sets this, takes one.
  const fileUploads = Boolean(process.env.MEABECLICK_NEXT_API_ENTRY) && uploadsAvailable();

  // A signed-out visitor may well be a returning family, so the form does not
  // ask them how they heard of us; a new account is asked after its booking.
  if (!access || !access.canSeeParentView) {
    return { googleEnabled: googleEnabled(), known: false as const, isSelf: false, email: null, phone: null, students: [], acquisitionSource: null, askSource: false, fileUploads };
  }

  const savedSource = familyAcquisitionSource(access.account.id);
  return {
    googleEnabled: googleEnabled(),
    known: true as const,
    acquisitionSource: savedSource,
    /* Asked only the first time: a family with a saved source (even 'unknown') is not asked again. */
    askSource: savedSource === null,
    fileUploads,
    isSelf: access.isSelf,
    email: access.account.email,
    phone: access.account.phone,
    students: access.students.map(s => {
      // Subject and level come from the student's own page, so picking a
      // child carries what they actually learn rather than making a parent
      // re-choose it from a dropdown every time.
      const summary = readPortalSummary(s.code);
      return {
        code: s.code,
        name: s.name,
        emoji: s.emoji ?? '🎓',
        subject: summary?.subject ?? '',
        level: summary?.level ?? '',
        intake: getLearnerIntake(s.id),
      };
    }),
  };
}
