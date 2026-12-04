/** Business-wide payment totals for the owner. */
import { json } from '@sveltejs/kit';
import { ownerDenied } from '$server/auth.ts';
import { israelDay } from '$lib/dates.ts';
import { balanceAllAccounts, financeSummary, todayInIsrael } from '$server/payments.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  const today = todayInIsrael();
  const to = event.url.searchParams.get('to') ?? today;
  if (!isDate(to)) return json({ error: 'Use YYYY-MM-DD for the end date' }, { status: 400 });
  const firstMonth = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  firstMonth.setUTCMonth(firstMonth.getUTCMonth() - 5);
  const from = event.url.searchParams.get('from') ?? israelDay(firstMonth.toISOString());
  if (!isDate(from) || from > to) return json({ error: 'Use a start date on or before the end date' }, { status: 400 });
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
