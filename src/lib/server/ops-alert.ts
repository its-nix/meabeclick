/**
 * The ops alert channel: where a daily health check's ONE message goes, and
 * the never-silent rules for sending it.
 *
 * Used by the daily ops health check (ops-health.ts,
 * Todoist 6hmX5rXVh6J636HH). The channel lives here so there
 * is exactly one place that decides who gets told and what a failed send
 * means.
 */
import type { WhatsAppChannel } from './whatsapp.ts';
import { sendWhatsAppChecked } from './whatsapp.ts';
import { esc, sendMessage } from './email.ts';
import { isValidEmailAddress } from './email-address.ts';

/* ── Where the alert goes ─────────────────────────────────────────────
 *
 * OPS_DISCORD_WEBHOOK_URL targets the private Nix alerts channel. Existing
 * Slack/WhatsApp configurations still work; new setups use Discord.
 * OPS_ALERT_EMAIL uses the app's existing Gmail SMTP transport.
 *
 * WhatsApp is optional: OPS_CALLMEBOT_PHONE + OPS_CALLMEBOT_API_KEY. CallMeBot
 * is an unofficial, free, personal-use bot (see the PR for the ban-risk
 * notes); set it only as a second channel, on a personal (not WhatsApp
 * Business) number.
 *
 * Every configured ops channel gets the one summary. Only when NO ops
 * channel is set does it fall back to the tutor's existing CallMeBot
 * channel (CALLMEBOT_API_KEY), and says so. Nothing configured, or a
 * half-configured channel, is a 503: never guessed, never silent.
 */
export type AlertChannel =
  | { kind: 'email'; to: string }
  | { kind: 'discord'; webhookUrl: string }
  | { kind: 'slack'; webhookUrl: string }
  | { kind: 'whatsapp-ops'; to: WhatsAppChannel }
  | { kind: 'whatsapp-tutor'; to: null };

export type AlertChannels =
  | { ok: true; channels: AlertChannel[] }
  | { ok: false; reason: string };

/** Slack's own Incoming Webhook host. Anything else is a typo or a paste of
 *  the wrong thing, and posting the report there would leak it. */
const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]+$/;
const DISCORD_WEBHOOK = /^https:\/\/discord\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9._-]+$/;

export function alertChannels(env: NodeJS.ProcessEnv = process.env): AlertChannels {
  const channels: AlertChannel[] = [];
  if (env.OPS_ALERT_EMAIL) {
    const email = env.OPS_ALERT_EMAIL.trim();
    if (!isValidEmailAddress(email)) {
      return { ok: false, reason: 'OPS_ALERT_EMAIL must be a single email address' };
    }
    if (!env.GMAIL_USER?.trim() || !env.GMAIL_APP_PASSWORD?.trim()) {
      return { ok: false, reason: 'OPS_ALERT_EMAIL requires GMAIL_USER / GMAIL_APP_PASSWORD' };
    }
    channels.push({ kind: 'email', to: email });
  }
  const discord = env.OPS_DISCORD_WEBHOOK_URL?.trim();
  if (discord) {
    if (!DISCORD_WEBHOOK.test(discord)) {
      return { ok: false, reason: 'OPS_DISCORD_WEBHOOK_URL is not a https://discord.com/api/webhooks/… URL' };
    }
    channels.push({ kind: 'discord', webhookUrl: discord });
  }
  const slack = env.OPS_SLACK_WEBHOOK_URL?.trim();
  if (slack) {
    if (!SLACK_WEBHOOK.test(slack)) {
      return { ok: false, reason: 'OPS_SLACK_WEBHOOK_URL is not a https://hooks.slack.com/services/… URL' };
    }
    channels.push({ kind: 'slack', webhookUrl: slack });
  }
  const phone = env.OPS_CALLMEBOT_PHONE?.trim();
  const apiKey = env.OPS_CALLMEBOT_API_KEY?.trim();
  if (phone || apiKey) {
    if (!(phone && apiKey)) {
      return { ok: false, reason: 'only one of OPS_CALLMEBOT_PHONE / OPS_CALLMEBOT_API_KEY is set; set both or neither' };
    }
    channels.push({ kind: 'whatsapp-ops', to: { phone, apiKey } });
  }
  if (!channels.length && env.CALLMEBOT_API_KEY?.trim()) channels.push({ kind: 'whatsapp-tutor', to: null });
  if (!channels.length) {
    return { ok: false, reason: 'no alert channel: set OPS_ALERT_EMAIL, OPS_DISCORD_WEBHOOK_URL, or an existing Slack/WhatsApp channel' };
  }
  return { ok: true, channels };
}

/** How a channel is named in logs and responses — never the URL or a key. */
export const channelLabel = (c: AlertChannel): string =>
  c.kind === 'email' ? 'email (OPS_ALERT_EMAIL)'
    : c.kind === 'discord' ? 'discord (OPS_DISCORD_WEBHOOK_URL)'
    : c.kind === 'slack' ? 'slack (OPS_SLACK_WEBHOOK_URL)'
    : c.kind === 'whatsapp-ops' ? 'whatsapp (OPS_CALLMEBOT_PHONE)'
    : 'whatsapp (tutor CALLMEBOT_PHONE fallback)';

export type SendResult = { ok: true } | { ok: false; error: string };

/** Posts to a Slack Incoming Webhook. Never throws, and never puts the URL
 *  (which IS the credential) into what it returns: Slack's answer is a short
 *  code like `invalid_token` or `channel_not_found`, kept; anything that
 *  might echo the URL is replaced. */
export async function sendSlack(text: string, webhookUrl: string, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  const scrub = (m: string) => m.split(webhookUrl).join('<webhook>').replace(/https:\/\/hooks\.slack\.com\/\S*/g, '<webhook>');
  try {
    const r = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      /* Slack reads <…> as links/mentions and & as an entity: escaped, so a
         problem text can never ping a channel or turn into a link. */
      body: JSON.stringify({ text: text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await r.text()).trim();
    if (!r.ok || body !== 'ok') return { ok: false, error: scrub(`Slack answered ${r.status} ${body.slice(0, 60)}`) };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: scrub(`Slack request failed: ${(err as Error)?.message ?? 'unknown'}`) };
  }
}


/** wait=true asks Discord to confirm persistence. Never expose response
 * bodies or exception messages: either could contain the webhook token.
 * https://docs.discord.com/developers/resources/webhook#execute-webhook */
export async function sendDiscord(text: string, webhookUrl: string, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  if (!DISCORD_WEBHOOK.test(webhookUrl)) return { ok: false, error: 'Invalid Discord webhook URL' };
  // Bound UTF-16 length too; never cut an emoji between its surrogate pair.
  const content = text.length > 2000
    ? text.slice(0, 1998).replace(/[\uD800-\uDBFF]$/, '') + '…'
    : text;
  try {
    const r = await fetchImpl(webhookUrl + '?wait=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (r.status !== 200) return { ok: false, error: 'Discord answered ' + r.status };
    const body = await r.json();
    if (!body || typeof body.id !== 'string' || !/^[0-9]+$/.test(body.id)) {
      return { ok: false, error: 'Discord did not confirm a saved message' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Discord request failed' };
  }
}

/** SMTP failures may quote recipients, credentials or private provider bodies. */
export async function sendOpsEmail(text: string, to: string, send = sendMessage): Promise<SendResult> {
  try {
    const sent = await send({ to, subject: 'MeaBeclick — ops alert', text, html: `<pre>${esc(text)}</pre>` });
    return sent ? { ok: true } : { ok: false, error: 'Email send failed' };
  } catch {
    return { ok: false, error: 'Email send failed' };
  }
}

/** The real sender: existing Gmail SMTP, webhooks, or CallMeBot. */
export const sendAlert = (text: string, c: AlertChannel): Promise<SendResult> =>
  c.kind === 'email' ? sendOpsEmail(text, c.to)
    : c.kind === 'discord' ? sendDiscord(text, c.webhookUrl)
    : c.kind === 'slack' ? sendSlack(text, c.webhookUrl) : sendWhatsAppChecked(text, c.to);

/**
 * One check's daily run, minus HTTP: what its POST answers. `message` is
 * the ONE summary (null on a healthy day); `report` is spread into the body.
 *
 *  503  no channel (or a half/mis-configured one), every run, healthy or not
 *  200  healthy, nothing sent
 *  200  failures found, every configured channel got the one summary
 *  502  any configured channel could not be reached, even if another was
 */
export async function deliverAlert({ tag, ok, message, report, channels, send, log = console }: {
  /** Log prefix, e.g. `ops-health`. */
  tag: string;
  ok: boolean;
  message: string | null;
  report: object;
  channels: AlertChannels;
  send: (text: string, c: AlertChannel) => Promise<SendResult>;
  log?: Pick<Console, 'error' | 'warn'>;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!channels.ok) {
    log.error(`[${tag}] ALERT CHANNEL NOT CONFIGURED — ${channels.reason}. `
      + `Status is ${ok ? 'healthy' : 'FAILING'} and nobody can be told.`
      + (message ? ` Would have sent: ${message.replace(/\n/g, ' | ')}` : ''));
    return { status: 503, body: { error: 'alert channel not configured', reason: channels.reason, sent: [], ...report } };
  }
  const labels = channels.channels.map(channelLabel);
  if (channels.channels[0].kind === 'whatsapp-tutor') {
    log.warn(`[${tag}] no OPS_ channel set; alerts go to the tutor channel (CALLMEBOT_PHONE).`);
  }
  if (!message) return { status: 200, body: { sent: [], alertChannels: labels, ...report } };

  log.error(`[${tag}] ${message.replace(/\n/g, ' | ')}`);
  const sent: string[] = [];
  const sendFailures: { channel: string; error: string }[] = [];
  const results = await Promise.all(channels.channels.map(async c => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<SendResult>(resolve => {
        timer = setTimeout(() => resolve({ ok: false, error: 'delivery timed out' }), 15_000);
      });
      return await Promise.race([send(message, c), deadline]);
    } catch {
      return { ok: false as const, error: 'delivery failed' };
    } finally {
      clearTimeout(timer);
    }
  }));
  for (const [index, c] of channels.channels.entries()) {
    const r = results[index];
    if (r.ok) sent.push(channelLabel(c));
    else sendFailures.push({ channel: channelLabel(c), error: r.error });
  }
  /* A dead channel found today is one that cannot fail silently on the day
     it is the only one left: any failure fails the run. */
  if (sendFailures.length) {
    for (const f of sendFailures) log.error(`[${tag}] COULD NOT SEND the alert via ${f.channel}: ${f.error}`);
    return { status: 502, body: { error: 'alert not sent', sendFailures, sent, alertChannels: labels, ...report } };
  }
  return { status: 200, body: { sent, alertChannels: labels, ...report } };
}
