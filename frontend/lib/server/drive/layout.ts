/** The MeaBeclick/ layout in the owner's Drive. Keys are stable paths; names are what Drive shows. */
export interface FolderSpec { key: string; name: string; parent: string | null }

export const ROOT_NAME = 'MeaBeclick';

/** Parents first. */
export const FIXED_FOLDERS: readonly FolderSpec[] = Object.freeze([
  { key: 'root', name: ROOT_NAME, parent: null },
  { key: 'library', name: 'library', parent: 'root' },
  { key: 'library/homework', name: 'homework', parent: 'library' },
  { key: 'library/games', name: 'games', parent: 'library' },
  { key: 'students', name: 'students', parent: 'root' },
  { key: 'inbox', name: 'inbox', parent: 'root' },
  { key: 'inbox/booking-files', name: 'booking-files', parent: 'inbox' },
  { key: 'backups', name: 'backups', parent: 'root' },
].map(f => Object.freeze(f)));

/** Trims, collapses white space, at most 100 characters. */
export function folderName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 100);
}

export function studentFolders(s: { id: number; firstName: string; lastName: string }): FolderSpec[] {
  const key = `students/s${s.id}`;
  return [
    { key, name: folderName(`${s.firstName.trim()} ${s.lastName.trim()} (s${s.id})`), parent: 'students' },
    { key: `${key}/lessons`, name: 'lessons', parent: key },
    { key: `${key}/homework-answers`, name: 'homework-answers', parent: key },
  ];
}

/** lessonDate is YYYY-MM-DD. */
export function lessonFolders(studentId: number, bookingId: number, lessonDate: string): FolderSpec[] {
  const parent = `students/s${studentId}/lessons`;
  const key = `${parent}/b${bookingId}`;
  return [
    { key, name: `${lessonDate} b${bookingId}`, parent },
    { key: `${key}/family-files`, name: 'family-files', parent: key },
  ];
}

export function libraryItemId(kind: 'homework' | 'game', n: number): string {
  return `${kind === 'homework' ? 'hw' : 'game'}-${String(n).padStart(6, '0')}`;
}
