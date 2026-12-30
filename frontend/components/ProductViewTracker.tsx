'use client';

import { useEffect, useRef } from 'react';
import { trackProductView } from './RecentlyViewed';
import { trackViewItem } from '@/lib/analytics';
import { useCookieConsent } from '@/context/CookieConsentContext';
import { marketingAllowed, metaEvent } from '@/lib/metaPixel';
import { allowsAnalytics } from '@/lib/analyticsConsent';

export default function ProductViewTracker({ id, name, price, image, category }: { id: string; name: string; price: number; image?: string; category?: string }) {
  const { consent, preferences } = useCookieConsent();
  const allowed = allowsAnalytics(consent, preferences);
  const marketing = marketingAllowed(consent, preferences);
  const lastMeta = useRef<string | null>(null);
  useEffect(() => {
    if (!marketing || lastMeta.current === id) return;
    if (metaEvent('ViewContent', { content_ids: [id], content_type: 'product', value: price, currency: 'EUR' })) lastMeta.current = id;
  }, [id, marketing, price]);
  const lastTracked = useRef<string | null>(null);
  useEffect(() => {
    trackProductView(id, name, price, image);     // Recently-viewed (localStorage)
  }, [id, name, price, image]);

  useEffect(() => {
    if (!allowed || lastTracked.current === id) return;
    if (trackViewItem({ name, price, category, productId: id })) lastTracked.current = id;
  }, [allowed, id, name, price, category]);

  return null;
}
