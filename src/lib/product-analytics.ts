// The browser integration uses Umami's standalone scripts and DOM APIs.
export const analyticsPreferenceCookie = 'maab_analytics_v1';
const preferenceKey = 'meabeclick.analytics.v1';
const consentLifetime = 90 * 24 * 60 * 60 * 1000;
const collector = '/product-analytics';
const paths = new Set(['/', '/booking', '/confirm-booking', '/onboarding', '/app/parent', '/privacy']);
const events = new Set([
  'registration_started', 'registration_submitted', 'registration_completed',
  'booking_started', 'booking_slot_selected', 'booking_form_back', 'booking_submitted',
  'booking_awaiting_confirmation', 'booking_completed', 'booking_time_unavailable',
  'booking_failed', 'repeat_booking_completed', 'payment_viewed', 'payment_claim_started',
  'payment_claim_submitted', 'payment_claim_failed', 'payment_receipt_opened', 'feedback_booking_easy',
  'feedback_booking_difficult', 'rage_click',
]);

export type AnalyticsPreference = 'off' | 'events' | 'replay';

type Payload = { name?: string; website?: string; language?: string; screen?: string; handled?: boolean };
type Tracker = { track: (payload?: string) => Promise<unknown> };
const browser = () => window as Window & {
  umami?: Tracker;
  umamiConfig?: { beforeSend: (type: string, payload: Payload) => object | false };
};

export function preference(): AnalyticsPreference {
  try {
    const item = localStorage.getItem(preferenceKey);
    const [value, expiry] = item?.split(':') ?? [];
    if ((value === 'events' || value === 'replay') && Number(expiry) > Date.now()) return value;
  } catch { /* Fail closed if storage is unavailable. */ }
  return 'off';
}

export function setPreference(value: AnalyticsPreference) {
  try {
    if (value === 'off') localStorage.removeItem(preferenceKey);
    else localStorage.setItem(preferenceKey, `${value}:${Date.now() + consentLifetime}`);
    document.cookie = `${analyticsPreferenceCookie}=${value}; Path=/; Max-Age=${value === 'off' ? 0 : consentLifetime / 1000}; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}`;
    return true;
  } catch { return false; }
}

export function analyticsPath(path: string): string | undefined {
  return paths.has(path) ? path : undefined;
}

export function analyticsWebsiteId(id: string | undefined, familyKind?: string) {
  return familyKind !== 'student' && id && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ? id : undefined;
}

export function permitsCollection() {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return preference() !== 'off' && nav.doNotTrack !== '1' && !nav.globalPrivacyControl;
}

const errorTypes = new Set(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError']);
export function validErrorOccurrence(eventId: unknown): eventId is string {
  return typeof eventId === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(eventId);
}

export function sanitizedPayload(path: string, type: string, payload: Payload, hostname = location.hostname) {
  const url = analyticsPath(path);
  if (!url || (type !== 'event' && type !== 'error')) return false;
  const base = {
    website: payload.website, url, hostname, title: url, referrer: '',
    language: /^[a-z]{2,8}(?:-[a-z0-9]{1,8}){0,3}$/i.test(payload.language ?? '') ? payload.language : undefined,
    screen: /^\d{1,5}x\d{1,5}$/.test(payload.screen ?? '') ? payload.screen : undefined,
  };
  if (type === 'error') {
    const name = errorTypes.has(payload.name ?? '') ? payload.name! : 'Error';
    return { ...base, name, message: name, handled: payload.handled, stack: '', fingerprint: ['frontend', url, name], environment: hostname === 'meabeclick.com' ? 'production' : 'test' };
  }
  if (payload.name && !events.has(payload.name)) return false;
  return { ...base, ...(payload.name ? { name: payload.name } : {}) };
}

let collectionEnabled = false;
let transportGuarded = false;
let loaded: Promise<boolean> | undefined;
let lastPath: string | undefined;
export let recordingDocument = false;

function loadScript(source: string, websiteId: string) {
  return new Promise<boolean>(resolve => {
    const script = document.createElement('script');
    script.src = `${collector}/${source}`;
    script.dataset.websiteId = websiteId;
    script.dataset.hostUrl = collector;
    script.dataset.autoTrack = 'false';
    script.dataset.doNotTrack = 'true';
    script.dataset.errors = 'true';
    script.dataset.fetchCredentials = 'same-origin';
    script.referrerPolicy = 'no-referrer';
    script.onload = () => resolve(true);
    script.onerror = () => { script.remove(); resolve(false); };
    document.head.appendChild(script);
  });
}

export async function analyticsPage(websiteId: string | undefined, path: string, initialDocument: boolean) {
  collectionEnabled = !!websiteId;
  if (!allows(path)) {
    lastPath = undefined;
    return;
  }
  browser().umamiConfig = {
    beforeSend: (type, payload) => allows(location.pathname) && sanitizedPayload(location.pathname, type, payload),
  };
  if (!websiteId) return;
  const startRecorder = initialDocument && path === '/' && allowsReplay() && !recordingDocument;
  if (startRecorder) recordingDocument = true;
  if (!transportGuarded) {
    guardCollector();
    transportGuarded = true;
  }
  loaded ??= loadScript('script.js', websiteId);
  if (!(await loaded)) {
    loaded = undefined;
    return;
  }
  if (location.pathname !== path || lastPath === path) return;
  lastPath = path;
  await browser().umami?.track().catch(() => {});
  if (path === '/onboarding') trackProduct('registration_started');
  if (path === '/app/parent' && new URLSearchParams(location.search).get('v') === 'payments') {
    trackProduct('payment_viewed');
  }
  if (startRecorder && allowsReplay()) void loadScript('recorder.js', websiteId);
}

function guardCollector() {
  // Native error and recorder transports ignore the tracker credentials option.
  // Scope this shim to the two first-party collector endpoints.
  const fetchDocument = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = target.startsWith(location.origin) ? target.slice(location.origin.length) : target;
    if (path !== `${collector}/api/send` && path !== `${collector}/api/record`) return fetchDocument(input, init);
    const allowed = path.endsWith('/record')
      ? allowsReplay() && allowsRecordingBatch(init?.body)
      : allows(location.pathname);
    if (!allowed) return Promise.resolve(new Response(null, { status: 204 }));
    return fetchDocument(input, { ...init, credentials: 'same-origin' });
  };
}

function allowsRecordingBatch(body: BodyInit | null | undefined) {
  // The recorder queues heatmap samples across URL changes. A queued sample
  // may outlive a fragment or query even after the current URL is public again.
  if (typeof body !== 'string') return false;
  try {
    const { type, payload } = JSON.parse(body);
    return replayEventsStayOnHomepage(type, payload?.events, location.origin);
  } catch {
    return false;
  }
}

export function replayEventsStayOnHomepage(type: string, events: unknown, origin: string) {
  if (!Array.isArray(events) || events.length === 0) return false;
  const home = (url: unknown) => url === '/' || url === `${origin}/`;
  if (type === 'heatmap') return events.every(event => home(event?.url));
  if (type !== 'record') return false;
  return events.every(event => {
    if (!event || typeof event !== 'object') return false;
    // rrweb metadata and Umami URL-change events may be queued while the
    // document URL is private and flushed once the public URL is restored.
    if (event.type === 4) return home(event.data?.href);
    const nextUrl = event.data?.payload?.url;
    return nextUrl === undefined || home(nextUrl);
  });
}

function allows(path: string) {
  return collectionEnabled && !!analyticsPath(path) && permitsCollection();
}

export function canTrackProduct() {
  return allows(location.pathname);
}

function allowsReplay() {
  return location.pathname === '/' && !location.search && !location.hash &&
    allows('/') && preference() === 'replay';
}

export function trackProduct(event: string) {
  if (!events.has(event) || !loaded || !allows(location.pathname)) return;
  return loaded.then(ready => {
    if (ready && allows(location.pathname)) return browser().umami?.track(event);
  }).catch(() => {});
}

export function trackRageClicks() {
  let last: Element | null = null;
  let start = 0;
  let clicks = 0;
  function click(event: MouseEvent) {
    if (!event.isTrusted || event.detail === 0 || !allows(location.pathname)) return;
    const target = event.target instanceof Element ? event.target.closest('[data-ux-rage]') : null;
    if (!target) return;
    if (target !== last || event.timeStamp - start > 900) {
      last = target;
      start = event.timeStamp;
      clicks = 0;
    }
    if (++clicks === 3) trackProduct('rage_click');
  }
  document.addEventListener('click', click, true);
  return () => document.removeEventListener('click', click, true);
}

export function watchAnalyticsPreference() {
  function changed(event: StorageEvent) {
    if ((event.key === preferenceKey || event.key === null) && recordingDocument && preference() !== 'replay') {
      location.reload();
    }
  }
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}
