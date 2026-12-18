/** Pages and API boundaries each real-data journey verifies. Import impact is discovered separately. */
export const JOURNEYS = [
  { id: 'native-lessons', routes: ['/api/learning-feedback', '/api/native-lessons/[bookingId]', '/app/native-review-activities', '/app/native-review-activities/[bookingId]', '/api/native-activities/[bookingId]'] },
  { id: 'roles-smoke', routes: ['/api/frontend/auth', '/login', '/portal', '/app/dashboard', '/app/parent', '/app/student', '/api/login', '/api/logout', '/api/me', '/api/family'] },
  { id: 'public-booking', routes: ['/api/frontend/booking', '/api/frontend/confirm-booking', '/booking/questions/[bookingId]', '/api/booking-questionnaire/[bookingId]', '/', '/booking', '/confirm-booking', '/privacy', '/terms', '/api/availability', '/api/book', '/api/book/files', '/api/family/source', '/api/booking-preview', '/api/events', '/product-analytics/api/[kind]'] },
  { id: 'site-feedback', routes: ['/feedback', '/api/feedback'] },
  { id: 'tutor-create', routes: ['/api/frontend/dashboard', '/app/dashboard', '/api/students'] },
  { id: 'tutor-profile', routes: ['/app/students/[code]', '/app/dashboard', '/api/students/[code]', '/api/students/[code]/activity', '/api/students/[code]/native-results'] },
  { id: 'homework-publish', routes: ['/app/students/[code]', '/app/student', '/app/parent', '/app/report/[booking]', '/api/students/[code]/activity', '/api/portal/[code]', '/api/portal/[code]/homework'] },
  { id: 'homework-submit', routes: ['/app/student', '/app/parent', '/app/students/[code]', '/api/students/[code]/activity', '/api/portal/[code]/homework', '/api/portal/[code]'] },
  { id: 'parent-history', routes: ['/api/frontend/parent', '/api/frontend/student', '/api/bookings', '/api/availability', '/app/parent', '/app/student', '/api/portal/[code]', '/api/portal-students'] },
  { id: 'permissions', routes: ['/api/booking-questionnaire/[bookingId]', '/api/quiz-tree-approvals', '/api/quiz-tree-approvals/[treeId]/[version]', '/app/quiz-content', '/app/quiz-content/[treeId]/[version]', '/api/ask', '/api/remind', '/api/calendar-failures/[id]/resolve', '/api/enrollments/[id]', '/api/remind-family', '/api/students/import-local', '/api/teachers/[id]', '/app/student', '/app/parent', '/app/dashboard', '/app/students/[code]', '/api/portal/[code]', '/api/family', '/api/students/[code]/activity'] },
  { id: 'invitations', routes: ['/enter', '/portal', '/onboarding', '/onboarding/submit', '/app/parent', '/auth/google/start', '/auth/google/callback', '/api/student-link', '/api/students/[code]/link', '/api/access/redeem', '/api/access/inspect'] },
  { id: 'payments', routes: ['/api/frontend/receipt/[id]', '/app/parent', '/app/student', '/api/portal/[code]', '/app/students/[code]', '/api/payments', '/api/payments/all', '/api/payments/mark', '/api/payments/claim', '/api/payments/webhook', '/app/receipt/[id]'] },
  { id: 'learning', routes: ['/api/frontend/games', '/api/frontend/plan/[code]', '/api/frontend/report/[booking]', '/app/student', '/app/student/games', '/app/student/games/[bookingId]/[gameId]', '/api/student-games/[bookingId]', '/sample-game', '/api/sample-game', '/api/learning-pilot', '/api/reports', '/api/reports/prompt', '/app/plan/[code]', '/app/report/[booking]', '/api/plans', '/api/plans/[id]/events'] },
  { id: 'workspace', routes: ['/api/frontend/library', '/api/frontend/library/connection', '/api/frontend/games-library', '/api/game-versions/[bookingId]', '/app/library/games', '/api/frontend/marketing', '/api/frontend/metrics', '/api/frontend/tutor-setup/[code]', '/api/frontend/tutor-setup/done', '/api/tutor-setup/start', '/app/tutor-setup/callback', '/api/central-drive', '/api/central-drive-sync', '/app/library', '/app/library/connection', '/app/marketing', '/app/metrics', '/api/calendar-failures', '/api/health/ops', '/api/teachers/[id]', '/api/teachers/[id]/setup-link', '/api/teachers/[id]/availability-preview', '/app/tutor-setup/[code]', '/app/tutor-setup/done'] },
];
export const JOURNEY_IDS = JOURNEYS.map(journey => journey.id);

/**
 * The ten deterministic user journeys accepted for the MVP. Each names the catalog
 * journeys whose routes it spans (PR impact and route coverage) and the synthetic
 * suites that exercise it through the Next.js UI or its API boundary. Scheduled
 * monitors run all of them; a failing title prefix identifies the owning journey.
 */
export const USER_JOURNEYS = [
  { id: 'U1', name: 'Identity and family', catalog: ['roles-smoke', 'invitations', 'permissions'],
    evidence: ['tests/qa/journeys.spec.mjs', 'tests/qa/journey-recovery.spec.mjs', 'tests/qa/quiz-questionnaire.spec.mjs', 'tests/browser/google-onboarding.mjs', 'tests/characterization/google-onboarding.test.mjs', 'tests/characterization/admin-access-links.test.mjs'] },
  { id: 'U2', name: 'Booking', catalog: ['public-booking'],
    evidence: ['tests/browser/booking-journey.mjs', 'tests/qa/booking-acceptance.spec.mjs', 'tests/qa/booking-questionnaire.spec.mjs', 'tests/qa/quiz-questionnaire.spec.mjs', 'tests/qa/booking-intake.spec.mjs', 'tests/qa/booking-files.spec.mjs', 'tests/characterization/booking-files.test.mjs', 'tests/characterization/booking-wiring.test.mjs', 'tests/characterization/booking-wiring-calendar.test.mjs', 'tests/characterization/booking-wiring-calendar-recovery.test.mjs', 'tests/characterization/lesson-calendar-write.test.mjs'] },
  { id: 'U3', name: 'Lesson management', catalog: ['parent-history'],
    evidence: ['tests/qa/acceptance-gaps.spec.mjs', 'tests/qa/journey-recovery.spec.mjs', 'tests/qa/family-lessons.spec.mjs', 'tests/characterization/booking-schedule.test.mjs', 'tests/characterization/booking-wiring.test.mjs', 'tests/characterization/booking-wiring-calendar.test.mjs', 'tests/characterization/booking-wiring-calendar-recovery.test.mjs'] },
  { id: 'U4', name: 'Tutor configuration', catalog: ['workspace', 'tutor-create'],
    evidence: ['tests/qa/acceptance-gaps.spec.mjs', 'tests/qa/booking-acceptance.spec.mjs', 'tests/qa/journeys.spec.mjs', 'tests/characterization/tutor-settings.test.mjs', 'tests/characterization/tutor-setup.test.mjs', 'tests/browser/next-drive-connection.mjs'] },
  { id: 'U5', name: 'Student management', catalog: ['tutor-create', 'tutor-profile'],
    evidence: ['tests/qa/acceptance-gaps.spec.mjs', 'tests/qa/journeys.spec.mjs', 'tests/qa/plan-foundation-save.spec.mjs', 'tests/browser/next-family.mjs', 'tests/characterization/enrollment-isolation.test.mjs'] },
  // Exact-version approval is enforced when the report is filed, so U6 also owns that `learning` check.
  { id: 'U6', name: 'Teaching preparation', catalog: ['native-lessons', 'learning'],
    evidence: ['tests/qa/acceptance-version.spec.mjs', 'tests/qa/native-lessons.spec.mjs', 'tests/browser/report-coverage-journey.mjs', 'tests/characterization/lesson-loop-integration.test.mjs'] },
  { id: 'U7', name: 'Lesson reporting', catalog: ['learning', 'homework-publish'],
    evidence: ['tests/browser/report-journey.mjs', 'tests/qa/tutor-report-return.spec.mjs', 'tests/qa/quiz-questionnaire.spec.mjs', 'tests/qa/journey-recovery.spec.mjs', 'tests/characterization/report-api.test.mjs', 'tests/characterization/student-games.test.mjs'] },
  { id: 'U8', name: 'Student practice', catalog: ['homework-submit', 'learning'],
    evidence: ['tests/qa/journeys.spec.mjs', 'tests/characterization/student-games.test.mjs', 'tests/characterization/homework-two-stages.test.mjs'] },
  { id: 'U9', name: 'Parent progress', catalog: ['parent-history'],
    evidence: ['tests/qa/family-lessons.spec.mjs', 'tests/qa/journeys.spec.mjs', 'tests/characterization/family-data-correctness.test.mjs'] },
  { id: 'U10', name: 'Payments', catalog: ['payments'],
    evidence: ['tests/qa/acceptance-gaps.spec.mjs', 'tests/qa/journeys.spec.mjs', 'tests/qa/journey-recovery.spec.mjs', 'tests/browser/next-owner-finance.mjs', 'tests/characterization/payments.test.mjs', 'tests/characterization/payment-receipt.test.mjs'] },
];
