import type { DatabaseSync } from 'node:sqlite';
import type { Level, MasterTree } from '../tree/master.ts';
import { inTransaction } from './db.ts';
import { createStudentTree } from './tree-store.ts';

export type AccountErrorCode =
  | 'invalid-email' | 'invalid-name' | 'invalid-grade' | 'too-many-emails' | 'duplicate-email' | 'unknown-tutor' | 'unknown-student';

/** A refusal callers can act on. The message is the code, never an SQLite message. */
export class AccountError extends Error {
  code: AccountErrorCode;
  constructor(code: AccountErrorCode) {
    super(code);
    this.name = 'AccountError';
    this.code = code;
  }
}

export interface Tutor { id: number; email: string; name: string; role: 'owner' | 'tutor' }
export interface StudentEmail { email: string; isPayer: boolean }
export interface Student { id: number; firstName: string; lastName: string; grade: number; levels: Level[]; tutorId: number; emails: StudentEmail[] }
export interface NewStudent { firstName: string; lastName: string; grade: number; levels: Level[]; tutorId: number; payerEmail: string; studentEmail?: string | null }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trimmed and lowercased, or null when it is not an email address. */
export function normalizeEmail(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

function emailOrThrow(raw: string): string {
  const email = normalizeEmail(raw);
  if (!email) throw new AccountError('invalid-email');
  return email;
}

function nameOrThrow(raw: string): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length < 1 || name.length > 60) throw new AccountError('invalid-name');
  return name;
}

/** Grades 1–9 have no levels; 10–12 have a non-empty subset of 3, 4, 5, returned sorted and unique. */
function scopeOrThrow(grade: number, levels: Level[]): Level[] {
  if (!Number.isInteger(grade) || grade < 1 || grade > 12 || !Array.isArray(levels)) throw new AccountError('invalid-grade');
  if (grade <= 9) {
    if (levels.length) throw new AccountError('invalid-grade');
    return [];
  }
  const unique = [...new Set(levels)].sort((a, b) => a - b);
  if (!unique.length || unique.some(l => l !== 3 && l !== 4 && l !== 5)) throw new AccountError('invalid-grade');
  return unique;
}

/** Turns the database's own refusals into account codes. */
function mapped<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof AccountError) throw err;
    const msg = err instanceof Error ? err.message : '';
    if (/at most two emails/.test(msg)) throw new AccountError('too-many-emails');
    if (/UNIQUE/.test(msg)) throw new AccountError('duplicate-email');
    throw err;
  }
}

type TutorRow = { id: number; email: string; name: string; role: 'owner' | 'tutor' };
const tutorOf = (r: TutorRow | undefined): Tutor | null => (r ? { id: Number(r.id), email: r.email, name: r.name, role: r.role } : null);

export function addTutor(db: DatabaseSync, t: { email: string; name: string; role: 'owner' | 'tutor' }, at: string): number {
  const email = emailOrThrow(t.email);
  const name = nameOrThrow(t.name);
  if (t.role !== 'owner' && t.role !== 'tutor') throw new Error(`unknown role ${String(t.role)}`);
  return mapped(() => Number(db.prepare('INSERT INTO tutors (email, name, role, created_at) VALUES (?, ?, ?, ?)').run(email, name, t.role, at).lastInsertRowid));
}

export function activeTutorByEmail(db: DatabaseSync, email: string): Tutor | null {
  const normal = normalizeEmail(email);
  if (!normal) return null;
  return tutorOf(db.prepare('SELECT id, email, name, role FROM tutors WHERE email = ? AND active = 1').get(normal) as TutorRow | undefined);
}

export function activeTutorById(db: DatabaseSync, id: number): Tutor | null {
  return tutorOf(db.prepare('SELECT id, email, name, role FROM tutors WHERE id = ? AND active = 1').get(id) as TutorRow | undefined);
}

/** The student, their payer email, an optional student email and their tree: all written or none. */
export function createStudent(db: DatabaseSync, s: NewStudent, master: MasterTree, at: string): number {
  const firstName = nameOrThrow(s.firstName);
  const lastName = nameOrThrow(s.lastName);
  const levels = scopeOrThrow(s.grade, s.levels);
  const payer = emailOrThrow(s.payerEmail);
  const kid = s.studentEmail == null || s.studentEmail.trim() === '' ? null : emailOrThrow(s.studentEmail);
  if (kid === payer) throw new AccountError('duplicate-email');
  if (!activeTutorById(db, s.tutorId)) throw new AccountError('unknown-tutor');
  return mapped(() => inTransaction(db, () => {
    const id = Number(db.prepare('INSERT INTO students (first_name, last_name, grade, levels, tutor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(firstName, lastName, s.grade, JSON.stringify(levels), s.tutorId, at).lastInsertRowid);
    const addEmail = db.prepare('INSERT INTO student_emails (student_id, email, is_payer, added_at) VALUES (?, ?, ?, ?)');
    addEmail.run(id, payer, 1, at);
    if (kid) addEmail.run(id, kid, 0, at);
    createStudentTree(db, id, master, at);
    return id;
  }));
}

/** Adds a second, non-paying email to a student. */
export function addStudentEmail(db: DatabaseSync, studentId: number, email: string, at: string): void {
  const normal = emailOrThrow(email);
  if (!db.prepare('SELECT 1 FROM students WHERE id = ?').get(studentId)) throw new AccountError('unknown-student');
  if (db.prepare('SELECT 1 FROM student_emails WHERE student_id = ? AND email = ?').get(studentId, normal)) throw new AccountError('duplicate-email');
  mapped(() => db.prepare('INSERT INTO student_emails (student_id, email, is_payer, added_at) VALUES (?, ?, 0, ?)').run(studentId, normal, at));
}

export function getStudent(db: DatabaseSync, id: number): Student | null {
  const r = db.prepare('SELECT id, first_name, last_name, grade, levels, tutor_id FROM students WHERE id = ?').get(id) as
    { id: number; first_name: string; last_name: string; grade: number; levels: string; tutor_id: number } | undefined;
  if (!r) return null;
  const emails = (db.prepare('SELECT email, is_payer FROM student_emails WHERE student_id = ? ORDER BY is_payer DESC, id').all(id) as { email: string; is_payer: number }[])
    .map(e => ({ email: e.email, isPayer: e.is_payer === 1 }));
  return {
    id: Number(r.id), firstName: r.first_name, lastName: r.last_name, grade: Number(r.grade),
    levels: JSON.parse(r.levels) as Level[], tutorId: Number(r.tutor_id), emails,
  };
}

/** Every student this email is on, by id. */
export function studentsForEmail(db: DatabaseSync, email: string): { id: number; firstName: string; lastName: string }[] {
  const normal = normalizeEmail(email);
  if (!normal) return [];
  return (db.prepare('SELECT s.id, s.first_name, s.last_name FROM students s JOIN student_emails e ON e.student_id = s.id WHERE e.email = ? ORDER BY s.id').all(normal) as
    { id: number; first_name: string; last_name: string }[]).map(r => ({ id: Number(r.id), firstName: r.first_name, lastName: r.last_name }));
}

export function isPayer(db: DatabaseSync, studentId: number, email: string): boolean {
  const normal = normalizeEmail(email);
  if (!normal) return false;
  return !!db.prepare('SELECT 1 FROM student_emails WHERE student_id = ? AND email = ? AND is_payer = 1').get(studentId, normal);
}

/** Changes the student's grade and levels. Colors set by evidence stay: the tree is recomputed from its events. */
export function setStudentGrade(db: DatabaseSync, studentId: number, grade: number, levels: Level[]): void {
  const clean = scopeOrThrow(grade, levels);
  const r = db.prepare('UPDATE students SET grade = ?, levels = ? WHERE id = ?').run(grade, JSON.stringify(clean), studentId);
  if (Number(r.changes) !== 1) throw new AccountError('unknown-student');
}
