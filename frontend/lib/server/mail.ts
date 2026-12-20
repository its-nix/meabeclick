import nodemailer from 'nodemailer';

export interface MailMessage { to: string; subject: string; text: string; html: string }
export interface Mailer { send(m: MailMessage): Promise<void> }

/**
 * Gmail SMTP (465, TLS) with an app password, under the old backend's setting names.
 * Null when either setting is missing. SMTP_PROXY, when set, names an HTTP proxy for hosts with no direct route out.
 */
export function gmailMailer(env: Record<string, string | undefined> = process.env): Mailer | null {
  const user = env.GMAIL_USER?.trim();
  const pass = env.GMAIL_APP_PASSWORD?.trim();
  if (!user || !pass) return null;
  const proxy = env.SMTP_PROXY?.trim();
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass }, ...(proxy ? { proxy } : {}),
  });
  return {
    async send(m) {
      await transport.sendMail({ from: { name: 'מאה בקליק', address: user }, to: m.to, subject: m.subject, text: m.text, html: m.html });
    },
  };
}

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** The email that carries a sign-in link someone asked for. */
export function signInEmail(to: string, link: string): MailMessage {
  const subject = 'קישור הכניסה שלכם למאה בקליק';
  const text = `שלום,\n\nזה קישור הכניסה לדף האישי שלכם במאה בקליק:\n${link}\n\nהקישור תקף ל־20 דקות ולכניסה אחת. אם לא ביקשתם אותו, אפשר להתעלם מהמייל.\n\nמאה בקליק`;
  const html = [
    '<p dir="rtl">שלום,</p>',
    `<p dir="rtl">זה קישור הכניסה לדף האישי שלכם במאה בקליק:<br><a href="${esc(link)}">${esc(link)}</a></p>`,
    '<p dir="rtl">הקישור תקף ל־20 דקות ולכניסה אחת. אם לא ביקשתם אותו, אפשר להתעלם מהמייל.</p>',
    '<p dir="rtl">מאה בקליק</p>',
  ].join('\n');
  return { to, subject, text, html };
}
