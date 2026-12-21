import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { trackAddToCart, trackEvent, trackPurchase } from '@/lib/analytics';
import { clearAnalyticsPersistence, COOKIE_CONSENT_STORAGE_KEY } from '@/lib/analyticsConsent';

const read = (path: string) => readFileSync(path, 'utf8');

afterEach(() => vi.unstubAllGlobals());

function browser(consent: string, search = '') {
  const values = new Map([[COOKIE_CONSENT_STORAGE_KEY, consent]]);
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const gtag = vi.fn();
  const clarity = vi.fn();
  vi.stubGlobal('window', { localStorage, location: { pathname: '/product/test', search }, gtag, clarity });
  return { gtag, clarity };
}

describe('shopping audit regressions', () => {
  it('tracks the actual added quantity and ignores zero-unit additions', () => {
    const { gtag, clarity } = browser('accepted');
    expect(trackAddToCart({ name: 'Silk robe', price: 100, quantity: 3 })).toBe(true);
    expect(gtag).toHaveBeenCalledWith('event', 'add_to_cart', expect.objectContaining({
      value: 300, num_items: 3, items: [expect.objectContaining({ quantity: 3 })],
    }));
    expect(clarity).toHaveBeenCalledWith('event', 'add_to_cart');
    expect(trackAddToCart({ name: 'Silk robe', price: 100, quantity: 0 })).toBe(false);
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it('sends the canonical transaction ID for GA4 purchase deduplication', () => {
    const { gtag } = browser('accepted');
    expect(trackPurchase('pi_test123', 168, 'EUR')).toBe(true);
    expect(gtag).toHaveBeenCalledWith('event', 'purchase', expect.objectContaining({ transaction_id: 'pi_test123', value: 168, currency: 'EUR' }));
    expect(read('components/PurchaseTracking.tsx')).toContain('sessionStorage.getItem(dedupKey)');
  });

  it('keeps an early consented purchase for GA initialization and clears it on withdrawal', () => {
    browser('accepted');
    delete window.gtag;
    expect(trackPurchase('pi_test123', 168, 'EUR')).toBe(true);
    expect(window.silkilinenPendingGaEvents).toEqual([['purchase', { transaction_id: 'pi_test123', value: 168, currency: 'EUR' }]]);
    const init = read('components/AnalyticsLoader.tsx');
    expect(init.indexOf("gtag('config'")).toBeLessThan(init.indexOf('silkilinenPendingGaEvents'));
    clearAnalyticsPersistence();
    expect(window.silkilinenPendingGaEvents).toEqual([]);
  });

  it('does not send conversion events without consent or from inline edit', () => {
    for (const [consent, search] of [['rejected', ''], ['accepted', '?edit=1']]) {
      const { gtag, clarity } = browser(consent, search);
      expect(trackEvent('purchase')).toBe(false);
      expect(gtag).not.toHaveBeenCalled();
      expect(clarity).not.toHaveBeenCalled();
    }
  });

  it('queues an opted-in early Clarity event and drops the pending queue on consent withdrawal', () => {
    browser('accepted');
    delete window.clarity;
    expect(trackEvent('view_item')).toBe(true);
    const pending = window.clarity as unknown as { q: unknown[][] };
    expect(pending.q).toEqual([['event', 'view_item']]);
    clearAnalyticsPersistence();
    expect(pending.q).toEqual([]);
  });

  it('uses the shared stock limit and quantity in the sticky CTA', () => {
    const sticky = read('components/StickyBuyBar.tsx');
    expect(sticky).toContain('maxOrderable(bySize, selectedSize, stock)');
    expect(sticky).toContain('quantity: Math.min(qty, maxQty)');
    expect(sticky).toContain('entry.intersectionRatio >= 0.35');
  });

  it('passes the canonical product ID and current locale to discovery components', () => {
    const page = read('app/(shop)/product/[id]/page.tsx');
    expect(page).toContain('<CrossSell productId={product._id} locale={locale} />');
    expect(page).toContain('<RecentlyViewed excludeId={product._id} locale={locale} />');
    expect(page.indexOf('<CrossSell productId=')).toBeLessThan(page.indexOf('<ProductReviews productId='));
    expect(read('components/RecentlyViewed.tsx')).toContain('products.filter(p => p._id !== excludeId)');
  });
});
