'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { rememberConfirmation, confirmationCredentials, confirmationRequest } from '@/lib/purchaseConfirmation';
import { trackPurchase } from '@/lib/analytics';
import { useCookieConsent } from '@/context/CookieConsentContext';
import { marketingAllowed, metaEvent, pixelConfigured } from '@/lib/metaPixel';
import { allowsAnalytics } from '@/lib/analyticsConsent';

const API = process.env.NEXT_PUBLIC_API_URL;

/**
 * Fires the purchase conversion on the success page — completing the first-party
 * funnel's `purchase` stage and the GA4 `purchase` + Pinterest `checkout` events
 * and the independently consented Meta Purchase event.
 *
 * Reads the Stripe payment_intent + client_secret from the redirect URL, fetches
 * the buyer's own order value (gated by that secret), and fires once per order
 * (sessionStorage dedup so a refresh doesn't double-count). Renders nothing.
 */
export default function PurchaseTracking() {
  const params = useSearchParams();
  const { consent, preferences } = useCookieConsent();
  const marketing = pixelConfigured && marketingAllowed(consent, preferences);
  const allowed = allowsAnalytics(consent, preferences);

  useEffect(() => {
    if (!allowed && !marketing) return;
    const credentials = confirmationCredentials(params);
    if (!API || !credentials) return;
    const { paymentIntent } = credentials;
    const dedupKey = `silkilinen:purchaseTracked:${paymentIntent}`;
    const metaKey = 'silkilinen:metaPurchase:' + paymentIntent;
    const seen = (dedupKey: string) => {
      try { return !!sessionStorage.getItem(dedupKey); } catch { return false; }
    };
    if ((!marketing || seen(metaKey)) && (!allowed || seen(dedupKey))) return;
    // Keep redirect credentials out of the page URL before loading the pixel.
    if (marketing && params.has('payment_intent_client_secret')) {
      rememberConfirmation(paymentIntent, credentials.clientSecret);
      if (confirmationCredentials(new URLSearchParams())?.paymentIntent === paymentIntent) {
        window.history.replaceState(window.history.state, '', window.location.pathname);
      }
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await confirmationRequest(API, credentials);
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled || typeof json?.value !== 'number' || !Number.isFinite(json.value) || json.value < 0) return;
        if (allowed && !seen(dedupKey) && trackPurchase(json.orderId || paymentIntent, json.value, json.currency)) {
          try { sessionStorage.setItem(dedupKey, '1'); } catch { /* storage blocked */ }
        }
        if (marketing && !seen(metaKey)) {
          // A stable event key without passing Stripe identifiers to Meta.
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(paymentIntent));
          const eventId = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
          if (cancelled) return;
          if (!seen(metaKey) && metaEvent('Purchase', {
            value: json.value, currency: json.currency || 'EUR',
          }, eventId)) {
            try { sessionStorage.setItem(metaKey, '1'); } catch { /* storage blocked */ }
          }
        }
      } catch {
        /* conversion tracking is non-critical — never block the page */
      }
    })();
    return () => { cancelled = true; };
  }, [params, allowed, marketing]);

  return null;
}
