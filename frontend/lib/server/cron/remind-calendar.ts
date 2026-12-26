/**
 * The weekly nudge to tutors to open teaching times for the coming week. Sent by WhatsApp (CallMeBot) when
 * that is configured, as the old timer did; otherwise, or when WhatsApp fails, by email to every active tutor.
 */
import type { DatabaseSync } from 'node:sqlite';
import { esc, type Mailer } from '../mail.ts';

export const CALENDAR_REMINDER_TEXT = 'תזכורת: הוסיפו ליומן אירועים בשם ״זמין להוראה״ או ״זמינה להוראה״ לשבוע הקרוב. משפחות יכולות לקבוע שיעור רק בזמנים האלה.';
const SUBJECT = 'תזכורת: שעות להוראה לשבוע הקרוב';

export type WhatsAppSend = (text: string) => Promise<boolean>;

/** A CallMeBot sender, or null unless both CALLMEBOT_PHONE and CALLMEBOT_API_KEY are set. A 2xx answer is sent. */
export function callMeBot(env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): WhatsAppSend | null {
  const phone = env.CALLMEBOT_PHONE?.trim(), key = env.CALLMEBOT_API_KEY?.trim();
  if (!phone || !key) return null;
  return async (text) => {
    const url = new URL('https://api.callmebot.com/whatsapp.php');
    url.searchParams.set('phone', phone);
    url.searchParams.set('text', text);
    url.searchParams.set('apikey', key);
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
      return res.ok;
    } catch {
      return false;
    }
  };
}

export async function sendCalendarReminders(deps: { db: DatabaseSync; mailer: Mailer | null; whatsapp: WhatsAppSend | null }): Promise<{ channel: 'whatsapp' | 'email' | 'none'; sent: number }> {
  if (deps.whatsapp && await deps.whatsapp(CALENDAR_REMINDER_TEXT)) return { channel: 'whatsapp', sent: 1 };
  if (!deps.mailer) return { channel: 'none', sent: 0 };
  const tutors = deps.db.prepare("SELECT email FROM tutors WHERE active = 1 ORDER BY id").all() as { email: string }[];
  let sent = 0;
  for (const t of tutors) {
    try {
      await deps.mailer.send({ to: t.email, subject: SUBJECT, text: CALENDAR_REMINDER_TEXT, html: `<p dir="rtl">${esc(CALENDAR_REMINDER_TEXT)}</p>` });
      sent++;
    } catch (e) {
      console.error('[remind-calendar] email not sent:', e instanceof Error ? e.message.replace(/\S*@\S*/g, '[address]').slice(0, 200) : 'error');
    }
  }
  return { channel: sent > 0 ? 'email' : 'none', sent };
}
