// Ambient types for the API handlers and server code. vite/client gives
// import.meta.glob, which api-runtime.ts and the icon registry use and the
// API build (vite.api.config.ts) resolves. App.Locals is the per-request
// state the API runtime builds (api-runtime.ts readLocals).
/// <reference types="vite/client" />
import type { FamilyIdentity } from '$server/family-auth.ts';

import type { TutorIdentity } from '$server/auth.ts';

declare global {
  namespace App {
    interface Locals {
      /** True when a valid tutor session cookie was presented. */
      authenticated: boolean;
      tutor: TutorIdentity | null;
      /**
       * The account or student a valid family cookie names, or null.
       *
       * Deliberately separate from `authenticated`: a family session must
       * never satisfy a tutor-only guard, and the tutor's session must never
       * be mistaken for a particular family. They are different audiences
       * with different cookies, and collapsing them into one boolean is how
       * a parent ends up reading the dashboard.
       */
      family: FamilyIdentity | null;
      /**
       * Set by the API runtime, never from the request: it has already counted
       * this upload attempt against the client, because the body had no length
       * and had to be rate limited before it was read. See api-runtime.ts.
       */
      uploadAttemptCounted?: boolean;
    }
  }
}
export {};
