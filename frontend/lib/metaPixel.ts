import { isExcludedFromAnalytics } from './analyticsExclude';
import { COOKIE_CONSENT_STORAGE_KEY, COOKIE_PREFERENCES_STORAGE_KEY } from './analyticsConsent';

export function marketingAllowed(consent: string | null, prefs?: { marketing?: boolean } | null) {
  return consent === 'accepted' || (consent === 'customised' && prefs?.marketing === true);
}

function permitted() {
  try {
    const consent = window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY);
    return marketingAllowed(consent, consent === 'customised'
      ? JSON.parse(window.localStorage.getItem(COOKIE_PREFERENCES_STORAGE_KEY) || '{}') : null);
  } catch { return false; }
}

type Pixel = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[][];
};
declare global { interface Window { fbq?: Pixel; _fbq?: Pixel } }

const id = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() || '';
export const pixelConfigured = /^\d{5,24}$/.test(id);
let started = false;
let revoked = false;
let lastPage = '';

export function revokeMeta() {
  lastPage = '';
  if (!started || revoked) return;
  revoked = true;
  try {
    const fbq = window.fbq;
    if (fbq?.queue && !fbq.callMethod) {
      const keep = fbq.queue.filter(args => args[0] !== 'trackSingle');
      fbq.queue.splice(0, fbq.queue.length, ...keep);
    }
    fbq?.('consent', 'revoke');
  } catch { /* Optional tracker */ }
}

function safeLocation() {
  const { pathname, search, hash } = window.location;
  if (isExcludedFromAnalytics(pathname, search)) return false;
  if (/\/(account|admin|preview|restore-basket)(\/|$)/i.test(pathname) || hash) return false;
  return Array.from(new URLSearchParams(search).keys()).every(key =>
    /^(utm_\w+|fbclid|gclid|variant|size|colour|color|category|page|sort|lang)$/i.test(key));
}

export function metaEvent(event: 'PageView' | 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase',
  data: Record<string, unknown> = {}, eventId?: string) {
  if (typeof window === 'undefined' || !pixelConfigured) return false;
  try {
    if (!permitted() || !safeLocation()) { revokeMeta(); return false; }
    if (!started) {
      if (!window.fbq) {
        const queue: unknown[][] = [];
        const fbq: Pixel = function (...args) {
          if (fbq.callMethod) fbq.callMethod(...args);
          else queue.push(args);
        };
        Object.assign(fbq, { queue, push: fbq, loaded: true, version: '2.0' });
        window.fbq = window._fbq = fbq;
        const script = document.createElement('script');
        script.async = true;
        script.src = 'https://connect.facebook.net/en_US/fbevents.js';
        document.head.appendChild(script);
      }
      window.fbq('set', 'autoConfig', false, id);
      window.fbq('init', id);
      started = true;
    }
    if (!window.fbq) return false;
    if (revoked) { window.fbq('consent', 'grant'); revoked = false; }
    const path = window.location.pathname;
    if (path !== lastPage) {
      window.fbq('trackSingle', id, 'PageView');
      lastPage = path;
    }
    if (event !== 'PageView') {
      window.fbq('trackSingle', id, event, data, ...(eventId ? [{ eventID: eventId }] : []));
    }
    return true;
  } catch { return false; }
}
