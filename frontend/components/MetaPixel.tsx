'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useCookieConsent } from '@/context/CookieConsentContext';
import { marketingAllowed, metaEvent, revokeMeta } from '@/lib/metaPixel';

export default function MetaPixel() {
  const { consent, preferences } = useCookieConsent();
  const allowed = marketingAllowed(consent, preferences);
  const path = usePathname();
  useEffect(() => {
    if (allowed) metaEvent('PageView');
    else revokeMeta();
  }, [path, allowed]);
  return null;
}
