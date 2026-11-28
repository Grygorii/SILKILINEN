import { ANALYTICS_CHATGPT_LANDING_KEY, hasAnalyticsConsent } from './analyticsConsent';
import { isExcludedFromAnalytics } from './analyticsExclude';
import { trackClientEvent } from './track';

type Reader = Pick<Storage, 'getItem'>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Navigation = {
  url: URL;
  referrer: string;
  type: PerformanceNavigationTiming['type'] | undefined;
  documentStartedAt: number;
};
type SavedLanding = { id: string; documentStartedAt: number; expiresAt: number };
type LandingSignal = { landingId: string; referrerHost?: string; utmSource?: string };

const DAY_MS = 86400000;
const CHATGPT_HOSTS = ['chatgpt.com', 'www.chatgpt.com', 'chat.openai.com'];
const CHATGPT_TAGS = ['chatgpt', ...CHATGPT_HOSTS];

function activeLanding(storage: Reader, now: number): SavedLanding | undefined {
  try {
    const raw = storage.getItem(ANALYTICS_CHATGPT_LANDING_KEY);
    if (!raw) return;
    const landing = JSON.parse(raw) as SavedLanding;
    if (typeof landing?.id === 'string' && landing.expiresAt > now) return landing;
  } catch { /* Optional attribution can be unavailable. */ }
}

export function readChatgptLandingId(storage: Reader, now = Date.now(), documentStartedAt = Infinity) {
  const landing = activeLanding(storage, now);
  if (landing && landing.documentStartedAt <= documentStartedAt) return landing.id;
}

// Called only after analytics consent. The original document URL survives
// client-side route changes and lets a visitor opt in after the page loads.
export function captureChatgptLanding(
  storage: Store,
  navigation: Navigation,
  newId: () => string,
  now = Date.now(),
): LandingSignal | undefined {
  if (navigation.type === 'reload' || navigation.type === 'back_forward'
    || activeLanding(storage, now)?.documentStartedAt === navigation.documentStartedAt) return;

  let referrer: URL | undefined;
  try { referrer = new URL(navigation.referrer); } catch { /* Direct or hidden referrer. */ }
  if (referrer?.origin === navigation.url.origin) return;

  // A fresh entry supersedes an earlier one in this tab, even if it is direct.
  storage.removeItem(ANALYTICS_CHATGPT_LANDING_KEY);
  const referrerHost = referrer?.protocol === 'https:' && CHATGPT_HOSTS.includes(referrer.hostname)
    ? referrer.hostname : undefined;
  const tag = navigation.url.searchParams.get('utm_source')?.trim().toLowerCase();
  const utmSource = tag && CHATGPT_TAGS.includes(tag) ? tag : undefined;
  if (!referrerHost && !utmSource) return;

  const landingId = newId();
  storage.setItem(ANALYTICS_CHATGPT_LANDING_KEY, JSON.stringify({
    id: landingId, documentStartedAt: navigation.documentStartedAt, expiresAt: now + DAY_MS,
  }));
  return { landingId, referrerHost, utmSource };
}

export function trackChatgptLanding() {
  if (!hasAnalyticsConsent() || window.top !== window || !window.crypto?.randomUUID) return;
  const entry = window.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  const url = new URL(entry?.name || window.location.href);
  if (isExcludedFromAnalytics(url.pathname, url.search)
    || isExcludedFromAnalytics(window.location.pathname, window.location.search)) return;

  const signal = captureChatgptLanding(window.sessionStorage, {
    url, referrer: document.referrer, type: entry?.type, documentStartedAt: window.performance.timeOrigin,
  }, () => window.crypto.randomUUID());
  if (signal) trackClientEvent('chatgpt_landing', signal);
}
