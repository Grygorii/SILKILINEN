import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCheckoutAttribution } from '../lib/checkoutAttribution';
import { classifyAcquisition, captureAcquisition } from '../lib/acquisition';
import { captureChatgptLanding, readChatgptLandingId } from '../lib/chatgptLanding';
import { rememberConfirmation, confirmationCredentials } from '../lib/purchaseConfirmation';
const source = (file: string) => readFileSync(file, 'utf8');
const memory = () => { const values = new Map<string, string>(); return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k,v); }, removeItem: (k: string) => { values.delete(k); } }; };

describe('checkout reporting without changing payment inputs', () => {
  it('reads the same storage keys written by UTMCapture', () => {
    const store = memory(); store.setItem('attr_source','google'); store.setItem('attr_medium','organic'); store.setItem('attr_landing','/journal/packing');
    expect(readCheckoutAttribution(store)).toEqual({ source:'google', medium:'organic', landingPage:'/journal/packing' });
  });
  it('classifies regional search and named referrals consistently for visits and checkout', () => {
    const entry = { search: '', pathname: '/shop', hostname: 'www.silkilinen.com', referrer: 'https://www.google.co.uk/search?q=example' };
    const storage = memory();
    captureAcquisition(storage, entry);
    expect(classifyAcquisition(entry)).toMatchObject({ source: 'google', medium: 'organic', referrer: 'https://www.google.co.uk' });
    expect(readCheckoutAttribution(storage).source).toBe(classifyAcquisition(entry).source);
    expect(classifyAcquisition({ ...entry, referrer: 'https://chatgpt.com/' }).source).toBe('chatgpt.com');
    expect(classifyAcquisition({ ...entry, referrer: 'https://examplex.com/' }).source).toBe('examplex.com');
    expect(classifyAcquisition({ ...entry, search: '?utm_source=PINTEREST' }).source).toBe('pinterest');
    expect(source('lib/track.ts')).toContain('classifyAcquisition');
  });
  it('survives blocked attribution storage', () => {
    expect(readCheckoutAttribution({ getItem: () => { throw Error('blocked'); } })).toEqual({});
  });
  it('bounds attribution values below Stripe metadata limits', () => {
    expect(readCheckoutAttribution({getItem:()=> 'x'.repeat(900)}).source).toHaveLength(400);
  });
  it('separates browsing identity from the server cart selector', () => {
    const checkout = source('app/(shop)/checkout/page.tsx');
    expect(checkout).toContain('browserSessionId,');
    expect(checkout).not.toMatch(/sessionId:\s*getSessionId/);
    expect(checkout).toContain('rememberConfirmation(paymentIntentIdRef.current, clientSecretRef.current)');
  });
});

describe('ChatGPT landing evidence', () => {
  const landing = {
    url: new URL('https://www.silkilinen.com/shop'),
    referrer: 'https://chatgpt.com/c/private-chat',
    type: 'navigate' as const,
    documentStartedAt: 1000,
  };
  const newId = () => 'landing-fixture';
  it('records the browser referrer once and retains only the host', () => {
    const store = memory();
    expect(captureChatgptLanding(store, landing, newId, 1000)).toEqual({
      landingId: 'landing-fixture', referrerHost: 'chatgpt.com', utmSource: undefined,
    });
    expect(captureChatgptLanding(store, landing, () => 'duplicate', 1100)).toBeUndefined();
    expect(readChatgptLandingId(store, 1100)).toBe('landing-fixture');
    expect(readChatgptLandingId(store, 1100, 999)).toBeUndefined();
    expect(readChatgptLandingId(store, 86401000)).toBeUndefined();
  });
  it('records the tag separately when the referrer is hidden or unrelated', () => {
    const url = new URL('https://www.silkilinen.com/shop?utm_source=chatgpt.com');
    for (const referrer of ['', 'https://chatgpt.com.example.test/']) {
      expect(captureChatgptLanding(memory(), { ...landing, url, referrer }, newId, 1000)).toEqual({
        landingId: 'landing-fixture', utmSource: 'chatgpt.com', referrerHost: undefined,
      });
    }
    expect(captureChatgptLanding(memory(), { ...landing, referrer: 'https://chatgpt.com.example.test/' }, newId, 1000)).toBeUndefined();
  });
  it('keeps the evidence on internal navigation and reload, then clears it on a fresh direct arrival', () => {
    const store = memory();
    captureChatgptLanding(store, landing, newId, 1000);
    captureChatgptLanding(store, { ...landing, type: 'reload', documentStartedAt: 2000 }, newId, 2000);
    captureChatgptLanding(store, { ...landing, referrer: landing.url.origin, documentStartedAt: 3000 }, newId, 3000);
    expect(readChatgptLandingId(store, 3000)).toBe('landing-fixture');

    captureChatgptLanding(store, { ...landing, referrer: '', documentStartedAt: 4000 }, newId, 4000);
    expect(readChatgptLandingId(store, 4000)).toBeUndefined();
  });
});

describe('non-redirect payment confirmation handoff', () => {
  it('recovers confirmation credentials without putting them in a URL', () => {
    const s=memory();rememberConfirmation('pi_demo','pi_demo_secret_demo',s,1000);
    expect(confirmationCredentials(new URLSearchParams(),s,1001)).toEqual({paymentIntent:'pi_demo',clientSecret:'pi_demo_secret_demo'});
  });
  it('expires stale credentials and rejects clock anomalies', () => {
    const s=memory();rememberConfirmation('pi_demo','pi_demo_secret_demo',s,1000);
    expect(confirmationCredentials(new URLSearchParams(),s,1801000)).toBeNull();
    expect(confirmationCredentials(new URLSearchParams(),s,999)).toBeNull();
  });
  it('gives Stripe redirect parameters precedence and rejects mismatches', () => {
    const s=memory();rememberConfirmation('pi_old','pi_old_secret_old',s,1000);
    expect(confirmationCredentials(new URLSearchParams('payment_intent=pi_new&payment_intent_client_secret=pi_new_secret_new'),s,1001)?.paymentIntent).toBe('pi_new');
    expect(confirmationCredentials(new URLSearchParams('payment_intent=pi_new&payment_intent_client_secret=pi_old_secret_old'),s,1001)).toBeNull();
  });
  it('survives unavailable browser storage', () => {
    const s={getItem:()=>{throw Error('blocked')},setItem:()=>{throw Error('blocked')}};
    expect(()=>rememberConfirmation('pi_demo','pi_demo_secret_demo',s)).not.toThrow();
    expect(confirmationCredentials(new URLSearchParams(),s)).toBeNull();
  });
  it('tracks the currency actually charged', () => {
    expect(source('components/PurchaseTracking.tsx')).toContain('json.value, json.currency');
    expect(source('lib/analytics.ts')).toContain("currency: p.currency || 'EUR'");
  });
  it('promotes the product identifier used by product cards', () => {
    expect(source('components/ProductCard.tsx')).toContain('data-track-product=');
    expect(source('components/EventTracker.tsx')).toContain('props.product || props.productId');
  });
  it('mounts visit tracking on journal as well as shop routes', () => {
    expect(source('app/journal/(public)/layout.tsx')).toContain('<RouteTracker />');
    expect(source('app/(shop)/layout.tsx')).toContain('<RouteTracker />');
  });
});
