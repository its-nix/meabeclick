export const driveConnectionErrorCodes = [
  'cancelled', 'expired', 'selection', 'account', 'files', 'register', 'offline', 'scope',
  'google', 'api_setup', 'client', 'authorization', 'storage', 'superseded', 'busy', 'setup', 'disconnected',
] as const;

export type DriveConnectionError = typeof driveConnectionErrorCodes[number];

export type ReceiptPageData = {
  confirmation: string;
  payerName: string;
  studentName: string;
  lessonDate: string;
  lessonKind: string;
  lessonMinutes: number | null;
  amountAgorot: number;
  paidAt: string | null;
};

export type TutorSetupData =
  | { state: 'expired' }
  | { state: 'off'; name: string }
  | { state: 'ready'; name: string; start: string; hasRoom: boolean; problem: 'denied' | 'google' | 'scope' | null };

export type TutorSetupResult = { done: false } | { done: true; meetUrl: string; account: string | null };

export type MarketingDay = {
  date: string;
  visitors: number;
  bookings: number;
  paidAgorot: number;
  owedAgorot: number;
};

export type MarketingRow = {
  source: string | null;
  campaign: string | null;
  content: string | null;
  visitors: number;
  bookingClicks: number;
  whatsappClicks: number;
  phoneClicks: number;
  bookingsStarted: number;
  bookings: number;
  reportedLessons: number;
  secondLessons: number;
};

export type MarketingPageData = {
  days: number;
  rows: MarketingRow[];
  heardFrom: Record<string, number>;
  visitors: number;
  completion: { reportedLessons: number; secondLessons: number };
  trends: MarketingDay[];
  sinceIso: string;
  untilIso: string;
};

export type TeachingWorkspaceData = {
  isOwner: boolean;
  nativeWorkspace: {
    workspaceId: string;
    presentationsId: string;
    homeworkId: string;
    gamesId: string;
    notesId: string;
    indexId: string;
    studentsId: string;
    templatesId: string;
    guideId: string;
  } | null;
};

/**
 * Where one practice-game file stands.
 * live: the student plays exactly this. waiting: released when the lesson is approved.
 * changed: Drive holds an edit nobody approved. updating: approved, not copied to the student yet.
 * broken: cannot be played as it is. replaced: a newer file took its place.
 * missing / unread: not in Drive, or not read from it yet.
 */
export type GameFileStatus = 'live' | 'waiting' | 'changed' | 'updating' | 'broken' | 'replaced' | 'missing' | 'unread';

export type LessonGames = {
  bookingId: number;
  student: string;
  topic: string;
  start: string;
  fileId: string | null;
  sha256: string | null;
  driveUrl: string | null;
  status: GameFileStatus;
  studentHasGame: boolean;
  problem: string | null;
  games: { id: string; title: string; rounds: number; href: string | null }[];
};

export type GamesLibraryData = {
  /** 'unavailable': Google did not answer, so the last versions read are listed. 'none': no teaching workspace is connected. */
  drive: 'ok' | 'unavailable' | 'none';
  folderUrl: string | null;
  quizzes: { id: string; version: number; title: string; grades: string[]; questions: number | null; state: 'approved' | 'unapproved'; problem: string | null; href: string }[];
  lessons: LessonGames[];
};

export type DriveSyncData = {
  connected: boolean;
  enabled: boolean;
  phase: string;
  stage?: string | null;
  account: string | null;
  lastSuccess?: string | null;
  done: number;
  total: number;
  uploaded: number;
  reused: number;
  indexUrl?: string | null;
  folderUrl: string | null;
  message?: string | null;
};

export type DriveConnectionData = {
  configured: boolean;
  account: string | null;
  files: { id: string; name: string }[];
  status: { state: string; checkedAt?: string | null } | null;
  sync: DriveSyncData;
  apiSetupUrl: string | null;
  message: string | null;
};

export type DriveConnectionAction = 'connect' | 'verify';
export type DriveConnectionActionResult = { destination: string } | { message: string };
