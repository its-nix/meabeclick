import type { Balance, Charge } from './family-format.ts';
import type { FamilyHomework } from './family-homework.ts';
import type { FamilyLesson } from './family-lesson.ts';
import type { LessonPlace } from '../../frontend/lib/shared/lesson-mode.ts';
import type { ProgressFacts } from './progress-facts.ts';
import type { UpcomingBooking } from './server/booking-contracts.ts';

export interface NextLesson {
  date?: string;
  time?: string;
  type?: string;
  place?: LessonPlace;
}

/** Fields consumed by the family dashboards from GET /api/portal/:code. */
export interface FamilyPortal {
  name: string;
  emoji?: string;
  subject?: string;
  level?: string;
  tutor?: string;
  tutorPhone?: string;
  nextLesson?: NextLesson | null;
  homework?: FamilyHomework[];
  lessons?: FamilyLesson[];
  progress?: ProgressFacts;
  balance?: Balance | null;
  charges?: Charge[];
}

export interface OverviewChild {
  code: string;
  name: string;
  emoji: string;
  subject: string;
  level: string;
  nextLesson: { date: string; time: string; place: LessonPlace } | null;
  openHomework: number;
  lessonCount: number;
  dueAgorot: number;
  upcomingAgorot: number;
  paidAgorot: number;
}

export interface FamilyOverview {
  accountName: string;
  isSelf: boolean;
  family: Balance;
  children: OverviewChild[];
}

export interface FamilyGoogleStatus {
  googleEnabled: boolean;
  googleLinked: boolean;
}

export interface StudentBoard extends FamilyGoogleStatus {
  code: string;
  studentId: number;
  canSeeParentView: boolean;
  isSelf: boolean;
  nativeHomework: { url: string; forwardable: boolean; homeworkId: number | null }[];
  nativeHomeworkIds: number[];
  assistantEnabled: boolean;
}

export interface ParentBoard extends FamilyGoogleStatus {
  accountName: string;
  isSelf: boolean;
  view: 'overview' | 'board';
  selected: string | null;
  overview: FamilyOverview | null;
  students: { id: number; code: string; name: string; emoji: string }[];
}

export interface StudentGames {
  code: string;
  name: string;
  isSelf: boolean;
  assistantEnabled: boolean;
  lessons: {
    bookingId: number;
    games: { id: string; title: string; intro: string; kind: string; rounds: number }[];
  }[];
}

export interface FamilyUpcomingBookings {
  bookings: UpcomingBooking[];
}

export type HomeworkSubmission = {
  homework: { id: number; submitted: boolean; graded: boolean }[];
  progress: ProgressFacts;
};
