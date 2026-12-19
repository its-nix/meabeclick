/** Business-wide payment totals for the owner. */
import { json } from '$server/runtime-responses.ts';
import { ownerDenied } from '$server/auth.ts';
import { balanceAllAccounts, financeDefaultFrom, financeSummary, todayInIsrael } from '$server/payments.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = (event) => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  const today = todayInIsrael();
  const to = event.url.searchParams.get('to') ?? today;
  if (!isDate(to)) return json({ error: 'תאריך הסיום לא תקין. בחרו תאריך מהלוח.' }, { status: 400 });
  const from = event.url.searchParams.get('from') ?? financeDefaultFrom(to);
  if (!isDate(from) || from > to) return json({ error: 'תאריך ההתחלה צריך להיות לפני תאריך הסיום או באותו יום.' }, { status: 400 });
  return json({
    balance: balanceAllAccounts(today),
    finance: financeSummary({ from, to }),
  }, { headers: { 'Cache-Control': 'no-store' } });
};

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === `${value}T00:00:00.000Z`;
}
