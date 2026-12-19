import { cookies } from 'next/headers';
import { database } from './db.ts';
import { readSession, type Session } from './auth/sessions.ts';
import { SESSION_COOKIE } from './auth/cookies.ts';

/** The signed-in person for this request, for server components. */
export async function currentSession(): Promise<Session | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return readSession(database(), token, new Date());
}
