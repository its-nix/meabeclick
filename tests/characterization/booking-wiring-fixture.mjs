import { DatabaseSync } from 'node:sqlite';
import { startServer } from './harness.mjs';

const first = { start: '2099-03-22T10:00:00+02:00', end: '2099-03-22T11:30:00+02:00' };
export const second = { start: '2099-03-29T10:00:00+03:00', end: '2099-03-29T11:30:00+03:00' };

export async function fixture(t, fakeGoogle = false, env = {}) {
  const server = await startServer({ fakeGoogle, fakeMail: fakeGoogle, env });
  const db = new DatabaseSync(server.dbPath);
  t.after(async () => { db.close(); await server.stop(); });
  const post = (path, body, cookie) => fetch(`${server.baseUrl}/api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  const book = (over, cookie) => post('book', {
    name: 'תלמידה לדוגמה', level: 'כיתה י', phone: '0501234567', email: 'learner@example.test',
    durationMin: 90, mode: 'online', ...first, ...over,
  }, cookie);
  const calendar = () => server.googleRequests().filter(r => r.url.includes('/calendar/v3/calendars/'));
  return { ...server, db, book, post, calendar };
}

export const session = response => response.headers.getSetCookie().find(c => c.startsWith('maab_family=')).split(';')[0];
