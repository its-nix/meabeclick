import type { AssignmentPreview, LearnerIntake } from './server/booking-contracts.ts';
import type { LessonMode, LessonPlace } from '../../frontend/lib/shared/lesson-mode.ts';
import type { Attribution } from '../../frontend/lib/shared/marketing.ts';

export interface BookingPageData {
  googleEnabled: boolean;
  known: boolean;
  isSelf: boolean;
  email: string | null;
  phone: string | null;
  students: Array<{
    code: string;
    name: string;
    emoji: string;
    subject: string;
    level: string;
    intake: LearnerIntake | null;
  }>;
  acquisitionSource: string | null;
  askSource: boolean;
  /** Whether the form may offer to attach files: false while the tutors' Drive is paused or disconnected. */
  fileUploads: boolean;
}

export type ConfirmationPageData =
  | { valid: false; token?: string; confirmed?: boolean; error?: string }
  | {
    valid: true;
    token: string;
    studentName: string;
    subject: string;
    when: string;
    price: number | null;
    tutorName: string | null;
  };

export interface BookingSlot {
  start: string;
  end: string;
  dateLabel: string;
  timeLabel: string;
}

export interface BookingAvailability {
  slots?: BookingSlot[];
  calendarConnected?: boolean;
  calendarFailures?: number;
  error?: string;
}

export interface BookingPreview {
  assignment?: AssignmentPreview | null;
}

export type BookingIntakeFields = Record<string, string | string[]>;

export interface BookingRequest {
  name: string;
  subject: string;
  request: string;
  level: string;
  phone: string;
  email: string;
  isSelf: boolean;
  start: string;
  end: string;
  durationMin: number;
  mode: LessonMode | null;
  intake: BookingIntakeFields;
  attribution?: Attribution;
  heardFrom?: string;
  heardDetail?: string;
}

export interface BookingResponse {
  ok?: boolean;
  repeatBooking?: boolean;
  accountCreated?: boolean;
  fallback?: boolean;
  awaitingConfirmation?: boolean;
  pending?: boolean;
  place?: LessonPlace | null;
  portal?: { link: string; code: string; studentName: string; isNewFamily: boolean } | null;
  linkEmailed?: boolean;
  familyEmailed?: boolean;
  questionnaireBookingId?: number;
  askSource?: boolean;
  error?: string;
  code?: string;
  tutorId?: number;
  intakeErrors?: Record<string, string>;
  /** The booking stands, but some attached files did not come along. */
  filesNotice?: string;
}

export interface DiagnosticQuestion {
  id: string;
  text: string;
  skillId: number | null;
  skillRef?: string | null;
}

export interface Questionnaire {
  version: 1 | 2;
  source: 'model' | 'fallback' | 'skipped';
  model: string | null;
  failure: string | null;
  questions: DiagnosticQuestion[];
  receipt?: string;
  answers?: Record<string, string>;
}
export interface QuestionnaireResponse {
  questionnaire: Questionnaire | null;
  grade: string | null;
  intake: LearnerIntake | null;
}
