import { DatabaseSync } from 'node:sqlite';
import { startServer } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

// Hours POST /api/book accepts: after now and inside the 7-day slot window.
const first = bookableSlot({ day: 1, hour: 10, minutes: 90 });
export const second = bookableSlot({ day: 2, hour: 10, minutes: 90 });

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
