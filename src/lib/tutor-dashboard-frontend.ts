import type { TopicView } from './plan-contracts.ts';
import type { TutorHomework } from './tutor-homework.ts';
import type { TeachingHours } from '../../frontend/lib/shared/teaching-hours.ts';
import type { FinanceSummary } from './server/payments.ts';
import type { NativeAuthoringDiagnostics } from './native-authoring-diagnostics.ts';

export interface TutorDashboardStudent {
  id: number;
  code: string;
  name: string;
  subjects: string | null;
  tutorNames: string[];
  nextLesson: { start: string; tutor: string | null; quizBookingId?: number } | null;
  pendingHomework: number;
  dueAgorot: number | null;
}

export interface TutorDashboardReport {
  bookingId: number;
  studentName: string;
  subject?: string | null;
  start: string;
}

export interface TutorDashboardPreparation {
  bookingId: number;
  studentId: number;
  studentName: string;
  state: string;
  start: string;
  brief: { subject: string | null; level: string | null; durationMin: number | null; request?: string; priorKnowledge?: string } | null;
  hasGenerated: boolean;
  validationFindings: { target: string; issue: string; requestedChange?: string }[];
  authoringRejections: NativeAuthoringDiagnostics['rejections'];
  links: { slides?: { url: string }; homework?: { url: string } } | null;
  canBind: boolean;
  canRetry: boolean;
  reason: string | null;
  nextStep: string | null;
  error: string | null;
}

export interface TutorBookingSettings {
  id: number;
  name: string;
  phone: string | null;
  meetUrl: string | null;
  account: string | null;
  email: string | null;
  calendarId: string | null;
  busyCount: number;
  teachingHours: TeachingHours;
  availabilitySource: 'hours' | 'calendar';
  missing: ('calendar' | 'busy')[];
}

export interface TutorDriveStatus {
  connected: boolean;
  enabled: boolean;
  phase: string;
  message?: string | null;
  lastSuccess?: string | null;
}

export interface TutorCalendarStatus {
  failures: { id: number; name: string; start: string }[];
  sourceIssues: { tutorId: number; tutorName: string; index: number; total: number; at: string; reason: string; calendarMode: boolean }[];
}

export interface TutorStudentActivity {
  homework: TutorHomework[];
  lessons: { id: number; slug: string; title: string | null; topic: string | null; status: string; lessonAt: string | null }[];
}

export interface TutorStudentLedger {
  charges: { id: number; date: string; kind: string; amount_agorot: number; status: string; note: string | null; claimed_at: string | null; claim_note: string | null }[];
  balance: { dueAgorot: number; paidAgorot: number };
}

export interface TutorStudentProfile {
  code: string;
  name: string;
  accountName: string;
  accountEmail: string | null;
  accountPhone: string | null;
  style: string | null;
  goals: string | null;
  notes: string | null;
  progress: number;
  progressNote: string | null;
  /** Files the family attached to bookings, with their Drive links and the booking each came with. For tutors only. A file Drive no longer has is listed with `missing` and no link. */
  attachedFiles: { id: string; bookingId: number; bookingStart: string; name: string; size: number; url: string | null; missing: boolean; claimedAt: string }[];
  enrollments: { id: number; subject: string; teacherId: number | null }[];
  plan: { planId: number; topics: TopicView[] } | null;
  games: {
    key: string;
    gameTitle: string;
    rounds: {
      id: number; roundId: string; prompt: string; attempts: number; seconds: number | null;
      outcome: 'correct' | 'assisted' | 'incorrect' | 'awaiting-review';
      skillTitle: string | null; difficulty: number | null; at: string;
    }[];
  }[];
}

export interface TutorDashboard {
  role: 'owner' | 'tutor';
  dateLabel: string;
  students: TutorDashboardStudent[];
  detail: TutorStudentProfile | null;
  pendingReports: TutorDashboardReport[];
  pendingDeliveries: TutorDashboardReport[];
  nativePreparations: TutorDashboardPreparation[];
  nativeAuthoringEnabled: boolean;
  tutors: TutorBookingSettings[];
  googleReady: boolean;
  centralDrive: TutorDriveStatus | null;
  nativeWorkspace: { reviewId: string; feedbackIndexId: string | null } | null;
  engineAlert: { kind: string; until: string | null; affected: { student: string; lessonAt: string }[] } | null;
  balanceDueAgorot: number | null;
  finance: FinanceSummary | null;
}
